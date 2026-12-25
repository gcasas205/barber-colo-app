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

La 006 crea también **el reloj** (`POST /api/cron/tick` + Supabase Cron, T5) con una lista de pasos en
`src/server/tick.ts`; la 007 y la 008 solo le suman pasos (§4, RF-46).

**Orden de implementación: 005 → 006 → 007 → 008.** Depende de la 005 en `main` (toca `changes.ts`, `link.ts` y
`linking.ts`; las T7 y T8 de la 005 ya están hechas, faltan T9 y T10). Rama `spec/006-pwa-notificaciones` desde
`main` después del merge de la 005.

> Alineado con la 007 y la 008 el 2026-12-14 (ver "Alineación" en `spec.md`, DA-15 a DA-20). Lo que cambió:
> acciones que abren la app (§2, §4, §5, §6), reloj con pasos y `cronEnv()` aparte (§4, §5, §6), migración del
> reloj separada (§1) y nombres reservados de tipos y acciones para la 007 y la 008 (§2).

## 1. Esquema (migraciones `20261215100000_notifications.sql` en T2 y `20261215100100_tick_cron.sql` en T5)

Prefijos de las tres specs (para que el orden de las migraciones siga el de implementación): 006 =
`20261215…`, 007 = `20261216…`, 008 = `20261217…`. Si se implementan otro día, se cambia la fecha del prefijo
pero se respeta ese orden.

| Cambio | Por qué | RF |
|---|---|---|
| Enum `app.notice_audience` (`customer`, `barber`) | Colo recibe como rol, no como usuario (DA-10) | RF-25 a RF-31 |
| Tabla `app.push_subscriptions`: `id bigint identity`, `auth_user_id uuid not null references auth.users on delete cascade`, `audience`, `endpoint text not null unique` (`check (endpoint like 'https://%' and char_length(endpoint) <= 1000)`), `p256dh text not null`, `auth_secret text not null`, `created_at`, `last_success_at`, `failure_count smallint not null default 0`. Índices: `auth_user_id`; parcial `(audience) where audience = 'barber'` | Una fila por navegador; `endpoint` único resuelve RF-12 con `on conflict (endpoint) do update` | RF-6, RF-10 a RF-12, RF-20 |
| Enum `app.push_status` (`pending`, `sent`, `failed`, `skipped`, `expired`) | `skipped`: sin suscripciones al crearse; `failed`: agotó reintentos | RF-17, RF-19, RF-21 |
| Tabla `app.notifications`: `id bigint identity`, `audience`, `recipient_user_id uuid references auth.users on delete cascade` (null si es para Colo), `customer_id uuid references app.customers` (de quién habla el aviso, para RF-44), `appointment_id uuid references app.appointments on delete cascade`, `kind text check (kind ~ '^[a-z_]{3,40}$')`, `title text check (char_length between 1 and 80)`, `body text check (char_length between 1 and 240)`, `url text check (url like '/%')`, `actions text[] not null default '{}' check (cardinality(actions) <= 2)`, `dedupe_key text not null unique`, `urgent boolean not null default false`, `created_at timestamptz not null`, `expires_at timestamptz`, `push_status`, `attempts smallint not null default 0 check (attempts between 0 and 5)`, `next_attempt_at timestamptz`, `sent_at`, `last_error text check (char_length(last_error) <= 40)` (solo un código: `HTTP_429`, `NETWORK`…), `read_at`, `action_used_at` | Bandeja + estado del push + uso único de la acción (RF-40) | RF-13 a RF-24, RF-40 |
| `check ((audience = 'barber' and recipient_user_id is null) or (audience = 'customer' and recipient_user_id is not null))` (con `is not null` explícito, ver MEMORY) | Un aviso de cliente siempre tiene destinatario | RF-42 |
| Índices: parcial `(next_attempt_at) where push_status = 'pending'`; `(recipient_user_id, created_at desc)`; parcial `(created_at desc) where audience = 'barber'`; `customer_id`; `appointment_id` | Cola de envío, bandeja, claves foráneas (advisors) | RF-14, RF-24 |
| RLS + política `app_server_all` en las dos tablas; grants a `app_server`: `select, insert, update, delete` en las dos | `delete`: suscripciones vencidas o al cerrar sesión (RF-11, RF-20) y avisos al anonimizar (RF-44). Mínimo necesario | RNF-4 |
| **(`…100100_tick_cron.sql`, T5)** `create extension if not exists pg_net with schema extensions` + `cron.schedule('avisos-tic', '* * * * *', …)` con el SQL en línea (sin función `security definer`): `net.http_post` a `<app_url>/api/cron/tick` con cabecera `x-cron-secret`, leyendo `app_url` y `cron_secret` de `vault.decrypted_secrets`; `timeout_milliseconds := 10000`. Si los secretos no existen, no se llama (en local no hay secretos) | Reloj cada minuto para la 006, 007 y 008 (MEMORY: el cron gratis de Vercel no alcanza). **Único** job del reloj: la 007 y la 008 no crean otro | RF-19, RF-24, RF-46 |
| `cron.schedule('avisos-retencion', '41 7 * * *', $$ delete from app.notifications where created_at < now() - interval '90 days' $$)` (04:41 de Buenos Aires) | Datos mínimos | RF-45 |

Los secretos de Vault los carga una persona (T10): la migración no los contiene.

## 2. Dominio puro (`src/modules/notifications/domain/`)

```ts
// notice.ts — tipos públicos
type NoticeAudience = "customer" | "barber";
type NoticeAction = "cancel" | "confirm" | "keep" | "release" | "approve" | "reject";
/** DA-2, DA-3: lo que cancela o libera un horario abre la app; el resto es directo. */
const ACTION_MODE: Record<NoticeAction, "direct" | "open"> = {
  confirm: "direct", keep: "direct", approve: "direct",   // 007, 007, 008
  cancel: "open", release: "open", reject: "open",        // 006, 007, 008
};
const ACTION_LABEL: Record<NoticeAction, string> = {
  cancel: "Cancelar turno", confirm: "Confirmar", keep: "Mantener", release: "Liberar", approve: "Aprobar", reject: "Rechazar",
};
/** Adónde lleva una acción "open" (con la pantalla que pide confirmación). */
openActionUrl(action: NoticeAction, appointmentId: string, audience: NoticeAudience, start: Date): string
//   cancel  → "/turnos?cancelar=<id>"                (la hoja de cancelación de la 004; la crea la 006, T8)
//   release → "/colo?dia=<fecha local>&liberar=<id>" (la pantalla la crea la 007)
//   reject  → "/colo?dia=<fecha local>&rechazar=<id>" (la pantalla la crea la 008)
type NoticeKind =
  | "appointment_booked"          // a Colo (RF-25)
  | "appointment_cancelled"       // a la otra parte (RF-26, RF-28)
  | "appointment_rescheduled"     // a la otra parte (RF-27, RF-29)
  | "appointment_booked_by_barber"// al titular (RF-30)
  | "customer_linked"             // a Colo (RF-31)
  | "action_result"               // resultado de una acción directa (RF-39)
  | "test";                       // "Probar aviso" (RF-9)
  // La 007 y la 008 suman los suyos en su tarea T1 (unión cerrada: TypeScript obliga a escribir su texto y
  // su test). Nombres reservados, para que las tres specs usen los mismos:
  //   007: "appointment_reminder", "confirmation_request", "appointment_confirmed", "appointment_unconfirmed",
  //        "late_confirmation", "appointment_released", "daily_summary", "unreachable_tomorrow"
  //   008: "no_show_recorded", "approval_requested", "booking_approved", "booking_rejected", "booking_expired"
type NoticeData = {
  personName?: string;            // nombre de pila de la persona del turno
  forName?: string | null;        // P-16: lo completa la resolución del destinatario, no el que llama
  serviceName?: string; start?: Date; fromStart?: Date; toStart?: Date;
  priceCents?: number; reason?: string | null; late?: boolean; count?: number;
  // La 007 suma `until?: Date` (fin de la ventana) y `unreachableCount?: number`; cada spec puede sumar campos
  // opcionales, nunca textos armados.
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
// Solo traduce "booked", "cancelled" y "rescheduled". Los eventos nuevos de la 007 y la 008 (confirmed,
// expired, released, attended, no_show, approved, rejected…) devuelven [] acá: esas specs avisan con `notify`
// explícito, así nunca hay dos avisos por el mismo hecho. La 008 suma `status` al hecho para que un `booked`
// Por aprobar no avise `appointment_booked` (lo reemplaza `approval_requested`).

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
| `appointment_rescheduled` (Colo) | cliente | Colo cambió tu turno | Ahora es el viernes 19 a las 11:00: <motivo>. Acción: Cancelar turno (abre la app) |
| `appointment_booked_by_barber` | titular | Colo te anotó un turno | Corte, el jueves 18 a las 16:00. Precio: $18.000. Acción: Cancelar turno (abre la app) |
| `customer_linked` | Colo | Cliente vinculado | Juan creó su cuenta y quedó vinculado. |
| `action_result` | quien tocó | Listo | Texto que devuelve el handler de la acción directa (por ejemplo, 007: "Confirmaste tu turno de hoy a las 16:00."). |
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
| `useNoticeAction(token, endpoint, now)` | Solo acciones `direct`. Verifica token, que el `endpoint` sea de ese usuario, y marca la acción usada (una vez). Devuelve `{ action, appointmentId, userId, audience }` o `INVALID`. Las acciones `open` no llevan token: el payload trae su `url` y la autorización la hace la pantalla con la sesión | RF-38 a RF-40 |
| `forgetCustomer(tx, customerId)` / `forgetUser(tx, userId)` | Borra avisos (y suscripciones del usuario) | RF-44 |

## 4. Interfaz para las specs 007 y 008

**Contrato fijo para la 007 y la 008** (decisión de alineación del 2026-12-14): estos nombres y firmas no cambian
sin corregir las tres specs. La 007 y la 008 importan los tipos desde `@/modules/notifications` (nunca desde
adentro del módulo; lo vigila `tests/architecture.test.ts`).

**Exportado por `@/modules/notifications` (`index.ts`):** `Recipient`, `NoticeKind`, `NoticeAction`, `NoticeData`,
`NotifyInput`, `NotifyResult`, `Notifier`, `ACTION_MODE`.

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
  dedupeKey: string;             // estable por hecho: "<kind>:<appointmentId>:<marca>" (p. ej. "confirmation_request:<id>:<confirmation_requested_at>")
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
export const NOTICE_ACTIONS: Partial<Record<NoticeAction, ActionHandler>> = {};
// La 006 no registra handlers: su única acción ("cancel") es "open" y no pasa por acá (DA-2).
// 007 agrega: confirm (cliente) y keep (Colo). 008 agrega: approve (Colo).
// release y reject son "open" (DA-3): nunca tienen handler. Sin handler → { done: false }.
```

**Reloj** (`POST /api/cron/tick`, §6; lo crea la 006 en T5). La ruta llama a `runTick(now)` de
`src/server/tick.ts`, que corre una lista de pasos, cada uno en su `try` (un paso que falla se registra con un
código y no frena a los siguientes, RF-46) y con un presupuesto total de ~8 s:

```ts
export type TickStep = { name: string; run: (now: Date, budgetMs: number) => Promise<Record<string, number>> };
export const TICK_STEPS: TickStep[] = [
  // 007: touchTick, processDueActions, runDailyJobs
  // 008: expirePendingApprovals
  deliverPendingStep,          // 006: siempre el último, para mandar en el mismo minuto lo que crearon los pasos (RNF-03)
];
```

La 007 y la 008 **insertan** sus pasos antes de `deliverPendingStep`; no crean otra ruta, otra tarea de cron ni
otro secreto. Cada paso hace sus cambios en transacciones cortas (una por turno, por la única conexión del pool,
MEMORY) y responde solo contadores.

**Convenciones para 007/008:** un `NoticeKind` nuevo exige su texto en `renderNotice` (la unión es cerrada) y su
test; los textos de avisos viven solo en `renderNotice` (las specs pasan datos, no textos); `dedupeKey` siempre
derivada del hecho (nunca de `now`), para que correr dos veces no duplique (RF-23); `expiresAt` en todo aviso con
acciones directas (pedido de confirmación: fin de la ventana; Mantener: inicio del turno; Aprobar: 1 h antes del
inicio); los textos que no son avisos (mensajes de WhatsApp de la 007) quedan en el módulo de cada spec.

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
- `notice-actions.ts`: registro de §4, vacío en la 006. "Cancelar turno" no tiene handler: es una acción `open`
  que abre `/turnos?cancelar=<id>` y la cancelación pasa por la pantalla de la 004 con su advertencia (RF-38,
  casos 8 a 10). Se descarta el caso de uso `cancelOnBehalf` de la versión anterior de este plan.
- `tick.ts`: `runTick(now)` y `TICK_STEPS` (§4).
- `src/shared/config/env.ts`, dos funciones aparte (como `linkEnv`):
  - `pushEnv()`: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:` o `https:`),
    `ACTION_TOKEN_SECRET` (32+). Si faltan: sin push ni "Activar avisos", bandeja andando (caso 18). La clave
    pública **no** es `NEXT_PUBLIC_`: la pasa el servidor a la tarjeta como prop (no hace falta recompilar).
  - `cronEnv()`: `CRON_SECRET` (32+). Si falta, solo falla el reloj (401 a todo). Va aparte para que el reloj
    corra sin claves de push (caso 23, DA-19): la 007 y la 008 dependen de él.

## 6. Tic, service worker, manifest y seguridad

**`src/app/api/cron/tick/route.ts`** (solo `POST`, Node; `GET` → 405): compara la cabecera `x-cron-secret` con
`CRON_SECRET` en tiempo constante (`timingSafeEqual` sobre dos HMAC de igual largo); si no coincide, 401 sin
cuerpo y sin procesar nada. Llama a `runTick(new Date())` (§4); responde 200 con contadores por paso, sin datos
personales. Lo que no entra en el presupuesto de ~8 s queda para el minuto siguiente. Antes de escribirla, leer
la guía de Route Handlers en `node_modules/next/dist/docs/`. `/api/cron` queda fuera del `matcher` del proxy (no
hay sesión que refrescar).

**`src/app/api/notifications/action/route.ts`** (`POST`, solo acciones `direct`): cuerpo `{ token, endpoint }`
(Zod); `useNoticeAction` → handler del registro → JSON `ActionOutcome`. Responde igual (`{ done: false, url }`)
para token inválido, usado o vencido, y para una acción sin handler (no revela cuál).

**`public/sw.js`** (JavaScript simple, sin dependencias):
- `push`: lee `{ id, title, body, url, tag, actions: [{ action, title, mode, token?, url? }] }` (`token` solo en
  las `direct`, `url` solo en las `open`); `showNotification` con `tag` = id del aviso (si llega dos veces por un
  reintento, reemplaza en lugar de duplicar), ícono y `data`; avisa a las pestañas abiertas con
  `postMessage({ type: "notice" })` (RF-16).
- `notificationclick` sin acción → enfoca una ventana de la app o abre `url` (RF-37, RF-41).
- con acción `open` → abre su `url`, sin llamar al servidor (RF-38).
- con acción `direct` → `fetch('/api/notifications/action', { method: 'POST', body: { token, endpoint } })`;
  `done` → notificación de resultado; si no, abre `url` (RF-39).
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
| Marco (`AppFrame`) cliente y Colo | Botón de campana en el encabezado con la cantidad de no leídos (insignia con número; "9+" desde 10); escucha el `postMessage` del service worker y pide la cantidad con una acción del servidor (no `router.refresh()`, MEMORY). **Al tocarla abre una ventana flotante** (no modal; `recentAvisosAction` trae los últimos 8, `getInbox` con `limit`; "Ver todos los avisos" lleva a `/avisos`; X, Esc o tocar afuera la cierran; la altura nunca pasa de la barra inferior; `popover.ts`). Decisión de Gonzalo, 2026-12-25 | RF-14, RF-15, RF-16 |
| `/avisos` (cliente y Colo, dentro del marco; se llega por "Ver todos los avisos" de la ventana de la campana) | Lista: título, texto, "hace 5 min", estado con ícono y palabra si "No llegó al celular" o "Vencido"; tocar lleva a `url`. Vacío: "No tenés avisos". Cargando: esqueleto. Error: mensaje y "Reintentar". Al mostrarse marca leídos | RF-14, RF-15, RF-17 |
| Tarjeta "Avisos" (`src/app/_sesion/AvisosCard.tsx`, cliente) | Estados de `pushSetupState`: instalar en iPhone (pasos con íconos de Compartir y "Agregar a inicio"), "Activar avisos", "Avisos activados en este celular" + "Probar aviso" + "Desactivar", permiso bloqueado (cómo habilitarlo en Chrome Android / iPhone), no soportado. En Mi perfil siempre; en Inicio con turno futuro y en la agenda de Colo, con "Cerrar" (30 días, `localStorage`) | RF-2 a RF-10, DA-14 |
| Cerrar sesión (perfil, Colo y demo) | Antes de salir: `subscription.unsubscribe()` en el navegador y `unsubscribe(endpoint)` en el servidor | RF-11 |
| `/turnos?cancelar=<id>` (Inicio) | Abre la hoja de cancelación de la 004 de ese turno (con la advertencia de tarde si corresponde). Si el turno no es de la sesión, ya empezó o no está activo, muestra Inicio con el estado del turno; nunca cancela al cargar. La 007 lo reusa desde el recordatorio y el pedido | RF-38, casos 8 a 10 |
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
| Acciones directas con token HMAC firmado (aviso, acción, usuario, vencimiento) + uso único en `action_used_at` + `endpoint` del que toca | Cookie de sesión desde el service worker: no está garantizada con la app cerrada (backend §7.3); tabla `used_action_tokens` aparte: una columna alcanza porque cada aviso admite una sola acción directa (los avisos con dos botones tienen a lo sumo uno directo: Confirmar + Cancelar, Mantener + Liberar, Aprobar + Rechazar) |
| Acciones que cancelan o liberan (`cancel`, `release`, `reject`) abren la app, sin token (DA-2, DA-3) | Ejecutarlas con un toque: un toque sin querer en la pantalla bloqueada borra un turno |
| Un reloj con lista de pasos en `src/server/tick.ts`, creado por la 006 | Una ruta y una tarea de cron por spec: más llamadas por minuto (costo) y más cosas que vigilar |
| `CRON_SECRET` en `cronEnv()`, aparte de `pushEnv()` | Todo en `pushEnv()`: sin claves de push se frenaría el reloj de la 007 y la 008 |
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
- **Acciones:** `ACTION_MODE` y `openActionUrl` (las tres `open` arman su url y nunca llevan token); registro con
  un handler falso de prueba: se ejecuta una sola vez (caso 7), una acción sin handler responde `{ done: false }`;
  `/turnos?cancelar=<id>` abre la hoja y no cancela al cargar (casos 8 a 10, tests de componentes).
- **Reloj:** `runTick` con pasos falsos: corre en orden, un paso que lanza no frena a los siguientes y
  `deliverPending` corre igual (caso 22); sin claves de push y con `CRON_SECRET` el reloj corre (caso 23).
- **Integración (base local):** reservar crea el aviso en la misma transacción; si la transacción falla, no queda
  aviso; un `notify` que lanza no aborta la reserva (RF-22, `guarded`); `skip locked` con dos conexiones; índice
  único de `dedupe_key` y de `endpoint`; `check` de audiencia; grants; borrar un usuario de Auth borra sus
  suscripciones y avisos (cascada); `supabase db advisors` limpio.
- **Rutas:** tic sin secreto o con secreto incorrecto → 401, con `GET` → 405, con el secreto → 200 y solo
  contadores; acción con token inválido, usado o vencido → misma respuesta `{ done: false }`.
- **Service worker:** `public/sw.js` cargado en un `vm` con `self`, `registration` y `clients` falsos: `push` muestra
  con `tag`; clic con acción `direct` llama a la ruta y muestra el resultado; clic con acción `open` abre su url
  sin llamar a la ruta; clic sin acción abre la url.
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
RF-36 → §3 `reachableCustomers`, §7 agenda · RF-37 a RF-41 → §2 `action-token.ts`, `ACTION_MODE` y
`openActionUrl`, §5 `notice-actions.ts`, §6 ruta de acciones y service worker, §7 `/turnos?cancelar=` · RF-42,
RF-43 → §4 · RF-44, RF-45 → §1 retención, §3 `forgetCustomer`/`forgetUser`, §5 `customers.ts` · RF-46 → §4
`runTick`/`TICK_STEPS`, §6 ruta del reloj, §1 `tick_cron` · RNF-1 → §9 · RNF-2 → §6 · RNF-3, RNF-4 → §6 CSP,
tokens, logs sin datos · RNF-6 → §10.

## 12. Riesgos y cosas a verificar antes de la demo

1. Botones en iPhone: según lo que sé, Safari no los muestra (DA-13). Verificar en un iPhone real.
2. `worker-src` con `'strict-dynamic'`: verificar en Chrome, Safari y Firefox que el service worker se registra.
3. Pausa por inactividad del plan gratis de Supabase (§9).
4. Que el tic quepa en el tiempo máximo de función del plan Hobby (presupuesto propio de 8 s; **verificar** el
   límite vigente).
5. `pg_net` guarda las respuestas en `net._http_response`: 1.440 filas por día. **Verificar** si `pg_net` las
   borra solo (según lo que sé tiene un tiempo de vida propio, pero no lo confirmé); si no, sumar el borrado a
   `avisos-retencion`.
6. Con los pasos de la 007 y la 008, el presupuesto de ~8 s se comparte: si en producción `deliverPending` queda
   seguido sin tiempo, se ve en los contadores de la respuesta del reloj.
7. Colo demo y clientes de prueba en celulares reales: las cuentas de prueba siguen activas (D-11), así que
   Gonzalo puede mostrar la app al barbero con Colo demo en el celular del barbero.
