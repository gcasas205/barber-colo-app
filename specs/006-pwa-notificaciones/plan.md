# Plan — Spec 006: App instalable y avisos (PWA y notificaciones)

Estado: borrador (2026-12-14), pendiente de aprobar la spec · Spec: [`spec.md`](spec.md)

> El pedido fue escribir spec, plan y tareas juntos. Según la skill `sdd`, el plan vale recién con la spec
> aprobada: si Gonzalo cambia alguna decisión asumida (DA-x), se ajusta este plan antes de implementar.

## 0. Resumen

Módulo nuevo **`notifications`** (dominio §2, módulo 6). Cada aviso es una fila en la bandeja (`app.notifications`)
que se escribe **en la misma transacción** que el cambio que lo origina; el push se manda **después** de
responder (`after()` de Next) y, si falla o queda pendiente, lo reintenta un **tic cada minuto** que dispara
Supabase Cron. Así la tabla de avisos hace de *outbox* (ADR-05): si el cambio se guarda, el aviso también; si
el push falla, nada se deshace (RNF-10).

Turnos no conoce a Notificaciones (dominio §1): la composición (`src/server/`) traduce cada evento de turno
(`appointment_events`) en avisos con una función pura del módulo de avisos. Para lo que no es un evento de
turno (recordatorios, resumen diario, faltas), las specs 007 y 008 usan el puerto **`Notifier`** (§4).

**Depende de la 005 en `main`** (toca `changes.ts`, `link.ts` y `linking.ts`). Rama `spec/006-pwa-notificaciones`
desde `main` después del merge de la 005.

## 1. Esquema (migración `20261215100000_notifications.sql`)

| Cambio | Por qué | RF |
|---|---|---|
| Enum `app.notice_audience` (`customer`, `barber`) | Colo recibe como rol, no como usuario (DA-10) | RF-25 a RF-31 |
| Tabla `app.push_subscriptions`: `id bigint identity`, `auth_user_id uuid not null references auth.users on delete cascade`, `audience`, `endpoint text not null unique` (`check (endpoint like 'https://%' and char_length(endpoint) <= 1000)`), `p256dh text not null`, `auth_secret text not null`, `created_at`, `last_success_at`, `failure_count smallint not null default 0`. Índices: `auth_user_id`; parcial `(audience) where audience = 'barber'` | Una fila por navegador; `endpoint` único resuelve RF-12 con `on conflict (endpoint) do update` | RF-6, RF-10 a RF-12, RF-20 |
| Enum `app.push_status` (`pending`, `sent`, `failed`, `skipped`, `expired`) | `skipped`: sin suscripciones al crearse; `failed`: agotó reintentos | RF-17, RF-19, RF-21 |
| Tabla `app.notifications`: `id bigint identity`, `audience`, `recipient_user_id uuid references auth.users on delete cascade` (null si es para Colo), `customer_id uuid references app.customers` (de quién habla el aviso, para RF-44), `appointment_id uuid references app.appointments on delete cascade`, `kind text check (kind ~ '^[a-z_]{3,40}$')`, `title text check (char_length between 1 and 80)`, `body text check (char_length between 1 and 240)`, `url text check (url like '/%')`, `actions text[] not null default '{}' check (cardinality(actions) <= 2)`, `dedupe_key text not null unique`, `urgent boolean not null default false`, `created_at timestamptz not null`, `expires_at timestamptz`, `push_status`, `attempts smallint not null default 0 check (attempts between 0 and 5)`, `next_attempt_at timestamptz`, `sent_at`, `last_error text check (char_length(last_error) <= 40)` (solo un código: `HTTP_429`, `NETWORK`…), `read_at`, `action_used_at` | Bandeja + estado del push + uso único de la acción (RF-40) | RF-13 a RF-24, RF-40 |
| `check ((audience = 'barber' and recipient_user_id is null) or (audience = 'customer' and recipient_user_id is not null))` (con `is not null` explícito, ver MEMORY) | Un aviso de cliente siempre tiene destinatario | RF-42 |
| Índices: parcial `(next_attempt_at) where push_status = 'pending'`; `(recipient_user_id, created_at desc)`; parcial `(created_at desc) where audience = 'barber'`; `customer_id`; `appointment_id` | Cola de envío, bandeja, claves foráneas (advisors) | RF-14, RF-24 |
| RLS + política `app_server_all` en las dos tablas; grants a `app_server`: `select, insert, update, delete` en las dos | `delete`: suscripciones vencidas o al cerrar sesión (RF-11, RF-20) y avisos al anonimizar (RF-44). Mínimo necesario | RNF-4 |
| `create extension if not exists pg_net` + `cron.schedule('avisos-tic', '* * * * *', …)`: `net.http_post` a `<app_url>/api/cron/tick` con cabecera `x-cron-secret`, leyendo `app_url` y `cron_secret` de `vault.decrypted_secrets`; `timeout_milliseconds := 10000`. Si los secretos no existen, la URL es null y no se llama | Tic cada minuto (MEMORY: el cron gratis de Vercel no alcanza) | RF-19, RF-24 |
| `cron.schedule('avisos-retencion', '41 7 * * *', $$ delete from app.notifications where created_at < now() - interval '90 days' $$)` (04:41 de Buenos Aires) | Datos mínimos | RF-45 |

Los secretos de Vault los carga una persona (T10): la migración no los contiene.

## 2. Dominio puro (`src/modules/notifications/domain/`)

```ts
// notice.ts — tipos públicos
type NoticeAudience = "customer" | "barber";
type NoticeAction = "cancel" | "confirm" | "keep" | "release";   // 006 implementa "cancel"
type NoticeKind =
  | "appointment_booked"          // a Colo (RF-25)
  | "appointment_cancelled"       // a la otra parte (RF-26, RF-28)
  | "appointment_rescheduled"     // a la otra parte (RF-27, RF-29)
  | "appointment_booked_by_barber"// al titular (RF-30)
  | "customer_linked"             // a Colo (RF-31)
  | "action_result"               // resultado de una acción (RF-38)
  | "test";                       // "Probar aviso" (RF-9)
  // 007 y 008 agregan los suyos acá (unión cerrada: TypeScript obliga a escribir su texto).
type NoticeData = {
  personName?: string;            // nombre de pila de la persona del turno
  forName?: string | null;        // P-16: lo completa la resolución del destinatario, no el que llama
  serviceName?: string; start?: Date; fromStart?: Date; toStart?: Date;
  priceCents?: number; reason?: string | null; late?: boolean; count?: number;
};

// render.ts — RF-32, RNF-6, casos 16 y 17
renderNotice(kind: NoticeKind, audience: NoticeAudience, data: NoticeData, now: Date): { title: string; body: string }
relativeDay(start: Date, now: Date): string   // "hoy", "mañana", "el jueves 18" (LocalDate del kernel, nunca toISOString)

// from-appointment-event.ts — RF-25 a RF-29, RF-33 a RF-35
type AppointmentFact = {
  eventId: string; appointmentId: string; customerId: string; personName: string; serviceName: string;
  priceCents: number; kind: "booked" | "cancelled" | "rescheduled"; actor: "customer" | "barber";
  from: { start: Date } | null; to: { start: Date } | null; late: boolean; reason: string | null;
};
noticesForAppointmentEvent(f: AppointmentFact): NotifyInput[]   // 0 o 1; nunca al que hizo el cambio (RF-35)

// delivery.ts — RF-19, RF-21
RETRY_MINUTES = [1, 2, 5, 15, 60] as const
nextAttempt(attempts: number, now: Date): Date | null     // null = sin más reintentos → "failed"
pushOutcome(status: number | "network"): "sent" | "gone" | "retry" | "drop"  // 201 sent; 404/410 gone; 429/5xx/network retry; resto drop
isExpired(expiresAt: Date | null, now: Date): boolean      // borde: a la hora exacta ya venció
pushTtlSeconds(expiresAt: Date | null, now: Date): number  // hasta el vencimiento; sin vencimiento 24 h

// action-token.ts — RF-40 (funciones puras salvo HMAC de node:crypto, como link-token)
signActionToken(secret: string, p: { n: string; a: NoticeAction; u: string; e: number }): string
verifyActionToken(secret: string, token: string, now: Date): ActionClaims | null  // firma + vencimiento, comparación en tiempo constante
actionDeadline(expiresAt: Date | null, appointmentStart: Date | null): Date | null // el menor (RF-40)

// setup-state.ts — RF-2 a RF-8 (lo usa la tarjeta, pero es lógica: va con tests)
pushSetupState(e: { hasServiceWorker: boolean; hasPushManager: boolean; isIos: boolean; standalone: boolean;
  permission: "default" | "granted" | "denied"; subscribed: boolean; keysConfigured: boolean }):
  "install_ios" | "can_activate" | "active" | "denied" | "unsupported" | "off"
```

Textos propuestos (los revisa Gonzalo en la validación; mayúscula solo al inicio):

| Tipo | A quién | Título | Texto |
|---|---|---|---|
| `appointment_booked` | Colo | Nuevo turno | Juan reservó Corte para mañana a las 16:00. (Persona a cargo: "Juan reservó para Tomi…") |
| `appointment_cancelled` (cliente) | Colo | Turno cancelado | Juan canceló su turno de mañana a las 16:00. / "…(cancelación tarde)." |
| `appointment_rescheduled` (cliente) | Colo | Turno cambiado | Juan pasó su turno del jueves 18 a las 16:00 al viernes 19 a las 11:00. |
| `appointment_cancelled` (Colo) | cliente | Colo canceló tu turno | Tu turno de mañana a las 16:00: me surgió un imprevisto. Tocá para elegir otro horario. |
| `appointment_rescheduled` (Colo) | cliente | Colo cambió tu turno | Ahora es el viernes 19 a las 11:00: <motivo>. Acción: Cancelar turno |
| `appointment_booked_by_barber` | titular | Colo te anotó un turno | Corte, el jueves 18 a las 16:00. Precio: $18.000. Acción: Cancelar turno |
| `customer_linked` | Colo | Cliente vinculado | Juan creó su cuenta y quedó vinculado. |
| `action_result` | quien tocó | Listo | Cancelamos tu turno del jueves 18 a las 16:00. Tocá para reservar otro. |
| `test` | quien tocó | Avisos activados | Así te vamos a avisar de tus turnos. |

Con persona a cargo: "tu turno" → "el turno de Tomi".

## 3. Casos de uso (`src/modules/notifications/application/`)

Puertos propios (`ports.ts`):

```ts
interface RecipientDirectory {      // lo implementa el servidor con SQL de Clientes e Identidad
  resolve(r: Recipient): Promise<{ audience: "barber" } | { audience: "customer"; userIds: string[]; customerId: string; forName: string | null } | null>;
}
interface NotificationsTx {         // SQL en infrastructure/notifications-store.ts
  insert(n: NewNotification): Promise<"inserted" | "duplicate">;          // on conflict (dedupe_key) do nothing
  hasSubscriptions(audience: NoticeAudience, userId: string | null): Promise<boolean>;
  takeDue(now: Date, limit: number): Promise<PendingNotification[]>;      // for update skip locked
  subscriptionsFor(audience, userId): Promise<StoredSubscription[]>;
  markSent / markRetry / markFailed / markExpired (...);
  deleteSubscription(endpoint: string): Promise<void>;
  upsertSubscription(s): Promise<void>; removeSubscription(userId, endpoint): Promise<void>;
  inbox(audience, userId, since: Date, limit: number): Promise<InboxItem[]>;
  unreadCount(audience, userId): Promise<number>; markRead(ids: string[], at: Date): Promise<void>;
  useAction(notificationId: string, at: Date): Promise<ActionTarget | null>;  // set action_used_at where null; devuelve turno y destinatario
  reachableCustomers(customerIds: string[]): Promise<Set<string>>;       // RF-36
}
interface PushSender { send(sub: StoredSubscription, payload: string, opts: { ttl: number; urgency: "normal" | "high"; topic?: string }): Promise<number | "network"> }
```

| Caso de uso | Qué hace | RF |
|---|---|---|
| `notify(tx, recipients, input, now)` | Resuelve destinatario (null → `no_recipient`), arma texto con `renderNotice`, inserta una fila por usuario con `dedupe_key` = `input.dedupeKey + ':' + userId` (o `:barber`), `push_status` = `pending` si hay suscripciones, `skipped` si no, `expired` si ya venció | RF-13, RF-23, RF-32 a RF-34, RF-42 |
| `deliverPending(deps, now, budgetMs)` | Toma hasta 50 pendientes con `skip locked`; por cada uno: vencido → `expired`; si no, manda a todas las suscripciones del destinatario; alguna 201 → `sent`; 404/410 → borra esa suscripción; reintentable → `nextAttempt`; sin más → `failed`. Un `try` por aviso: un error no frena a los demás | RF-18 a RF-21, RF-24 |
| `subscribe(actor, sub)` / `unsubscribe(actor, endpoint)` | Solo `customer`, `guest` o `barber` (demo incluida); `audience` sale del actor verificado, nunca del navegador | RF-6, RF-10 a RF-12 |
| `sendTest(actor, now)` | Aviso `test` con `dedupe_key` por minuto (evita martilleo) | RF-9 |
| `getInbox(actor, now)` / `unreadCount(actor)` / `markInboxRead(actor, ids, now)` | Bandeja de los últimos 90 días; solo los propios (o los de Colo si es barbero) | RF-14 a RF-17 |
| `useNoticeAction(token, endpoint, now)` | Verifica token, que el `endpoint` sea de ese usuario, y marca la acción usada (una vez). Devuelve `{ action, appointmentId, userId, audience }` o `INVALID` | RF-40 |
| `forgetCustomer(tx, customerId)` / `forgetUser(tx, userId)` | Borra avisos (y suscripciones del usuario) | RF-44 |

## 4. Interfaz para las specs 007 y 008

**Exportado por `@/modules/notifications` (`index.ts`):** `Recipient`, `NoticeKind`, `NoticeAction`, `NoticeData`,
`NotifyInput`, `NotifyResult`, `Notifier`.

```ts
export type Recipient =
  | { to: "barber" }
  | { to: "customer"; customerId: string; appointmentId: string | null }; // appointmentId: para un invitado, el celular que sacó ese turno (RF-33)

export type NotifyInput = {
  recipient: Recipient;
  kind: NoticeKind;
  data: NoticeData;
  appointmentId: string | null;
  actions?: NoticeAction[];      // hasta 2, en el orden en que se muestran
  url?: string;                  // ruta interna ("/turnos", "/colo?dia=2026-12-18"); por defecto según tipo y audiencia
  dedupeKey: string;             // estable por hecho: "<kind>:<appointmentId>:<marca>" (p. ej. "confirmation_request:<id>")
  expiresAt?: Date | null;       // vence push y acciones (RF-21, RF-40)
  urgent?: boolean;              // urgencia alta del push (pedido de confirmación, vencimientos)
};
export type NotifyResult = "queued" | "duplicate" | "no_recipient";

export interface Notifier {
  /** Escribe en la bandeja dentro de la transacción del que llama; nunca manda el push ni lanza por él. */
  notify(input: NotifyInput, now: Date): Promise<NotifyResult>;
}
```

**Cómo lo obtiene otra spec:** el módulo que avisa declara el puerto en sus `ports.ts` (por ejemplo, `notify:
Notifier["notify"]` dentro de su transacción) y `src/server/` lo conecta con
`notifierFor(tx: Transaction<DB>): Notifier` (de `src/server/notifications.ts`), que usa **la misma
transacción**. Después del commit, `deliverSoon()` (mismo archivo) programa el envío con `after()`; si no hay
pedido HTTP (tests, scripts), no hace nada y lo levanta el tic.

**Acciones nuevas** (`src/server/notice-actions.ts`):

```ts
export type ActionContext = { action: NoticeAction; userId: string; audience: NoticeAudience; appointmentId: string; now: Date };
export type ActionOutcome =
  | { done: true; title: string; body: string; url: string }   // se muestra como notificación de resultado
  | { done: false; url: string };                              // no cambió nada: se abre la app ahí
export type ActionHandler = (ctx: ActionContext) => Promise<ActionOutcome>;
export const NOTICE_ACTIONS: Partial<Record<NoticeAction, ActionHandler>> = { cancel: cancelFromNotice };
// 007 agrega: confirm (cliente) y keep (Colo). release abre la app (DA-3). Sin handler → { done: false }.
```

**Tic** (`POST /api/cron/tick`, §6): la 006 lo crea con un paso (`deliverPending`). La 007 agrega
`processDueActions(now)` **antes** de `deliverPending`, en el mismo archivo: así un pedido de confirmación sale en
el mismo minuto (RNF-03). No hace falta otra tarea de cron.

**Convenciones para 007/008:** un `NoticeKind` nuevo exige su texto en `renderNotice` (la unión es cerrada) y su
test; `dedupeKey` siempre derivada del hecho (nunca de `now`), para que correr dos veces no duplique (RF-23).

## 5. Composición (`src/server/`)

- `notifications.ts`: `notificationsDeps(db)`, `notifierFor(tx)`, `recipientDirectory(tx)` y `deliverSoon()`.
  `RecipientDirectory.resolve` (SQL):
  - `barber` → `{ audience: "barber" }`.
  - cliente `holder` o `dependent` no anonimizado → `account_user_id`; `forName` = nombre de pila si es `dependent`.
  - cliente `guest` → solo si `appointmentId` y el evento `booked` de ese turno tiene `actor_user_id` en
    `guest_devices` de ese cliente (RF-33); si no (lo cargó Colo), `null` (RF-34).
- `appointments.ts`: dentro de `transaction`, `addEvent` pasa a devolver el id del evento y, después de guardarlo,
  arma el `AppointmentFact` (turno, servicio, persona) y llama `notifier.notify` por cada resultado de
  `noticesForAppointmentEvent` (RF-25 a RF-30). Si se creó alguno, `deliverSoon()` después del commit. Si `notify`
  lanza un error inesperado, se registra con código y **no** aborta el cambio del turno (se envuelve en
  `guarded()`: savepoint, MEMORY) → RF-22.
- `customers.ts`: `linkInTx` del sistema (005 RF-18) avisa a Colo con `customer_linked` (RF-31); anonimizar o quitar
  una persona a cargo llama `forgetCustomer` en la misma transacción (RF-44); `demo:purge` borra avisos y
  suscripciones de los datos de prueba (caso 21).
- `notice-actions.ts`: registro de §4. `cancelFromNotice` llama a un caso de uso nuevo de Turnos,
  `cancelOnBehalf(deps, { userId, appointmentId }, now)`: comprueba que el turno sea de la cuenta de `userId` (o
  lo haya sacado ese invitado), usa `cancelCore(tx, a, userId, confirmLate = false, now)`; `CONFIRM_LATE`,
  `STARTED` o `NOT_FOUND` → `{ done: false, url: "/turnos" }` (RF-38, RF-39, casos 7 a 10).
- `src/shared/config/env.ts`: `pushEnv()` aparte (como `linkEnv`): `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
  `VAPID_SUBJECT` (`mailto:` o `https:`), `ACTION_TOKEN_SECRET` (32+), `CRON_SECRET` (32+). Si faltan: sin push ni
  "Activar avisos", bandeja andando (caso 18). La clave pública **no** es `NEXT_PUBLIC_`: la pasa el servidor a la
  tarjeta como prop (no hace falta recompilar al cargarla).

## 6. Tic, service worker, manifest y seguridad

**`src/app/api/cron/tick/route.ts`** (`POST`, Node): compara `x-cron-secret` con `CRON_SECRET` en tiempo
constante (401 si no); corre `deliverPending(now, 8000 ms)`; responde 200 con números (enviados, reintentos,
vencidos), sin datos personales. Lo que no entra en el presupuesto queda para el minuto siguiente.

**`src/app/api/notifications/action/route.ts`** (`POST`): cuerpo `{ token, endpoint }` (Zod); `useNoticeAction` →
handler del registro → JSON `ActionOutcome`. Responde igual (`{ done: false, url }`) para token inválido, usado o
vencido (no revela cuál).

**`public/sw.js`** (JavaScript simple, sin dependencias):
- `push`: lee `{ id, title, body, url, tag, actions: [{ action, title, token }] }`; `showNotification` con `tag` =
  id del aviso (si llega dos veces por un reintento, reemplaza en lugar de duplicar), ícono y `data`; avisa a las
  pestañas abiertas con `postMessage({ type: "notice" })` (RF-16).
- `notificationclick` sin acción → enfoca una ventana de la app o abre `url` (RF-37, RF-41).
- con acción → `fetch('/api/notifications/action', { method: 'POST', body: { token, endpoint } })`; `done` →
  notificación de resultado; si no, abre `url` (RF-38, RF-39).
- `pushsubscriptionchange` → vuelve a suscribirse y lo informa (si el navegador lo soporta; si no, la tarjeta lo
  detecta al abrir la app y vuelve a guardar).

**`src/app/manifest.ts`**: `name` "El Colo · Barbería y Peluquería", `short_name` "El Colo", `start_url` "/",
`display` "standalone", colores de `DESIGN.md`, íconos 192 y 512 (y `maskable`) generados desde `icon.svg` en
`public/`. `apple-icon.png` ya existe. `metadata.appleWebApp` (`capable`, título) en el layout.

**CSP y proxy:** `sessionCsp` suma `worker-src 'self'` (con `'strict-dynamic'`, `script-src 'self'` se ignora y el
registro del service worker quedaría bloqueado; hay que probarlo en `csp.test.ts` y en e2e). `connect-src 'self'`
alcanza (el push lo recibe el navegador, no la página). El `matcher` del proxy excluye `sw.js`,
`manifest.webmanifest` y los íconos. `next.config.ts`: cabeceras de `/sw.js` (`Cache-Control: no-cache`,
`Content-Type` JS, `Service-Worker-Allowed: /`), como la guía de PWA de Next 16
(`node_modules/next/dist/docs/01-app/02-guides/progressive-web-apps.md`).

## 7. Interfaz (primero en 360 px; `DESIGN.md`)

| Dónde | Qué | RF |
|---|---|---|
| Marco (`AppFrame`) cliente y Colo | Ícono de campana en el encabezado con la cantidad de no leídos (insignia con número; "9+" desde 10); escucha el `postMessage` del service worker y pide la cantidad con una acción del servidor (no `router.refresh()`, MEMORY) | RF-14, RF-16 |
| `/avisos` (cliente y Colo, dentro del marco) | Lista: título, texto, "hace 5 min", estado con ícono y palabra si "No llegó al celular" o "Vencido"; tocar lleva a `url`. Vacío: "No tenés avisos". Cargando: esqueleto. Error: mensaje y "Reintentar". Al mostrarse marca leídos | RF-14, RF-15, RF-17 |
| Tarjeta "Avisos" (`src/app/_sesion/AvisosCard.tsx`, cliente) | Estados de `pushSetupState`: instalar en iPhone (pasos con íconos de Compartir y "Agregar a inicio"), "Activar avisos", "Avisos activados en este celular" + "Probar aviso" + "Desactivar", permiso bloqueado (cómo habilitarlo en Chrome Android / iPhone), no soportado. En Mi perfil siempre; en Inicio con turno futuro y en la agenda de Colo, con "Cerrar" (30 días, `localStorage`) | RF-2 a RF-10, DA-14 |
| Cerrar sesión (perfil, Colo y demo) | Antes de salir: `subscription.unsubscribe()` en el navegador y `unsubscribe(endpoint)` en el servidor | RF-11 |
| Tarjeta del turno en la agenda de Colo | Marca "Recibe avisos" (campana) o "Sin avisos" (campana tachada) junto al botón de WhatsApp de la 005 | RF-36 |
| Registro del service worker | Componente cliente en el layout con sesión; registra `/sw.js` con `updateViaCache: 'none'` | RF-1, RF-18 |

## 8. Decisiones técnicas

| Decisión | Alternativa descartada |
|---|---|
| Librería `web-push` (MIT, dependencia nueva aprobada por Gonzalo el 2026-12-14) para firmar VAPID y cifrar el contenido (RFC 8291) | Cifrado propio con WebCrypto: es criptografía delicada y fácil de hacer mal |
| La tabla de avisos es el *outbox*: fila en la misma transacción, push después | Mandar el push dentro de la transacción: un servicio lento traba la reserva y un fallo la abortaría (RNF-10) |
| Envío inmediato con `after()` + tic cada minuto como red de seguridad | Solo el tic: hasta 1 min de demora en todo; solo `after()`: sin reintentos si Vercel corta la función |
| Tic por Supabase Cron + `pg_net` (decisión de MEMORY) | Cron de Vercel Hobby: no permite cada minuto; además ata a Vercel (D-16) |
| Turnos no llama a Notificaciones: la composición traduce `appointment_events` a avisos con una función pura | Llamar `notify` dentro de cada caso de uso de Turnos: acopla los módulos (dominio §1) y obliga a tocar cada caso de uso |
| Puerto `Notifier` explícito para 007/008 | Que cada spec escriba en la tabla: duplicaría resolución de destinatarios, textos y dedupe |
| Acciones con token HMAC firmado (aviso, acción, usuario, vencimiento) + uso único en `action_used_at` + `endpoint` del que toca | Cookie de sesión desde el service worker: no está garantizada con la app cerrada (backend §7.3); tabla `used_action_tokens` aparte: una columna alcanza porque cada aviso admite una sola acción |
| Colo como audiencia (`barber`) y no como usuario | Un aviso por cada usuario barbero: con Colo demo y Colo real, duplicaría la bandeja |
| Clave pública VAPID entregada por el servidor | `NEXT_PUBLIC_VAPID_PUBLIC_KEY`: se fija al compilar; cargarla obligaría a recompilar |
| `tag` = id del aviso | Sin `tag`: un reintento que llega dos veces se vería duplicado |
| Sin caché offline en el service worker | Serwist u otro plugin: suma dependencias y riesgo de servir pantallas viejas (MEMORY) sin necesidad para la demo |

## 9. Costo (RNF-1) — todo aproximado, verificalo

- Tic: 1 llamada por minuto = 1.440 por día, unas 43.200 por mes, de pocos milisegundos cuando no hay pendientes.
  **Aproximado, verificalo** contra los límites vigentes de invocaciones y CPU del plan Hobby de Vercel (no tengo
  la cifra actual confirmada).
- Supabase gratis: `pg_cron`, `pg_net` y Vault están disponibles en el plan gratis según lo que sé; **verificalo**
  en el panel (Database → Extensions e Integrations → Cron). Las tareas de retención de las specs 002 a 005 ya usan
  `pg_cron`.
- **Riesgo a verificar:** los proyectos gratis de Supabase se pausan tras un período sin actividad. No sé si el
  tráfico que genera el tic cuenta como actividad. Si se pausa, no hay avisos ni app: revisarlo antes de la demo.
- Push: los servicios de push de Google, Apple y Mozilla no cobran por Web Push según lo que sé; **verificalo**.
- Tamaño de cada push: menos de 1 KB (título, texto, url y hasta 2 tokens); el límite habitual es 4 KB.

## 10. Tests (Vitest; skill `fechas-locales`)

- **Dominio:** `renderNotice` y `relativeDay` en Buenos Aires, UTC y Tokio (`TEST_TZ`): turno 23:30 y 00:00, reserva a
  las 23:50 para las 10:00 del día siguiente (caso 16), 31/12 → 1/1 (caso 17), persona a cargo, mayúsculas;
  `noticesForAppointmentEvent` (cada fila de la tabla de textos, RF-35: nadie recibe su propio cambio, invitado
  sin `booked` propio → sin aviso); `nextAttempt` (1, 2, 5, 15, 60 y null), `pushOutcome` (201, 404, 410, 413, 429,
  500, red), `isExpired` en el borde exacto; `signActionToken`/`verifyActionToken` (firma alterada, vencido en el
  borde, otro secreto); `actionDeadline`; `pushSetupState` (todas las combinaciones relevantes).
- **Casos de uso en memoria** (con `PushSender` falso que registra y puede fallar): casos 1, 2, 3, 5, 6, 11, 12, 13
  (dos `deliverPending` a la vez con el doble), 18, 19, 20; dedupe (RF-23); autorización de bandeja (un cliente no
  ve avisos de Colo ni de otro); `useNoticeAction` una sola vez y con endpoint ajeno → inválido.
- **`cancelOnBehalf`:** casos 7 a 10 (4 h exactas cancela; 3 h 50 min no; después del inicio no; segunda vez no).
- **Integración (base local):** reservar crea el aviso en la misma transacción; si la transacción falla, no queda
  aviso; un `notify` que lanza no aborta la reserva (RF-22, `guarded`); `skip locked` con dos conexiones; índice
  único de `dedupe_key` y de `endpoint`; `check` de audiencia; grants; borrar un usuario de Auth borra sus
  suscripciones y avisos (cascada); `supabase db advisors` limpio.
- **Rutas:** tic sin secreto o con secreto incorrecto → 401; acción con token inválido, usado o vencido → misma
  respuesta `{ done: false }`.
- **Service worker:** `public/sw.js` cargado en un `vm` con `self`, `registration` y `clients` falsos: `push` muestra
  con `tag`; clic con acción llama a la ruta y muestra el resultado; clic sin acción abre la url.
- **CSP:** `sessionCsp` incluye `worker-src 'self'`; e2e comprueba que el service worker queda registrado.
- **e2e** `tests/e2e/avisos.py` (local y producción): criterio de finalización de la spec; todo lo que crea queda
  cancelado. Si Chromium sin pantalla no logra suscribirse a push (depende del servicio de Google), esa parte se
  verifica a mano en T10.
- **Calidad:** `crapper`, `dryer` y `mutator` sobre `src/modules/notifications` (ub-mode).

## 11. Cobertura

RF-1 a RF-3 → §6 manifest, §7 tarjeta, `pushSetupState` · RF-4 a RF-12 → §3 `subscribe`/`unsubscribe`/`sendTest`,
§7 tarjeta y cerrar sesión · RF-13 a RF-17 → §1 `notifications`, §3 bandeja, §7 campana y `/avisos` · RF-18 a
RF-24 → §3 `deliverPending`, §2 `delivery.ts`, §6 tic, `deliverSoon` · RF-25 a RF-35 → §2
`noticesForAppointmentEvent` y `renderNotice`, §5 `RecipientDirectory` y `appointments.ts`, `customers.ts` ·
RF-36 → §3 `reachableCustomers`, §7 agenda · RF-37 a RF-41 → §2 `action-token.ts`, §5 `notice-actions.ts` y
`cancelOnBehalf`, §6 ruta de acciones y service worker · RF-42, RF-43 → §4 · RF-44, RF-45 → §1 retención, §3
`forgetCustomer`/`forgetUser`, §5 `customers.ts` · RNF-1 → §9 · RNF-2 → §6 · RNF-3, RNF-4 → §6 CSP, tokens, logs
sin datos · RNF-6 → §10.

## 12. Riesgos y cosas a verificar antes de la demo

1. Botones en iPhone: según lo que sé, Safari no los muestra (DA-13). Verificar en un iPhone real.
2. `worker-src` con `'strict-dynamic'`: verificar en Chrome, Safari y Firefox que el service worker se registra.
3. Pausa por inactividad del plan gratis de Supabase (§9).
4. Que el tic quepa en el tiempo máximo de función del plan Hobby (presupuesto propio de 8 s; **verificar** el
   límite vigente).
5. Colo demo y clientes de prueba en celulares reales: las cuentas de prueba siguen activas (D-11), así que
   Gonzalo puede mostrar la app al barbero con Colo demo en el celular del barbero.
