# Plan — Spec 005: Turnos manuales, enlace secreto y vinculación

Estado: aprobado (2026-12-01, "ok") · Spec: [`spec.md`](spec.md) · Clarificación: [`clarificacion.md`](clarificacion.md)

## 0. Resumen

Colo carga turnos desde su agenda para clientes nuevos o existentes. A un cliente sin cuenta le llega un
**enlace secreto** por WhatsApp (`wa.me` con el mensaje armado) y desde ahí ve, cancela o cambia su turno
sin entrar a la app. Vincular un cliente manual con una cuenta **mueve sus turnos** a esa cuenta y guarda
cuáles movió, para poder deshacerlo. De paso se cierra un hueco de la 002 (RF-17) que esta spec agravaría:
hoy un invitado que pone el celular de otro ve sus turnos.

## 1. Esquema (migración `20261202100000_manual_appointments.sql`)

| Cambio | Por qué | RF |
|---|---|---|
| `appointments.origin` (enum `appointment_origin`: `customer`, `barber`; por defecto `customer`) | Distinguir el turno manual en la agenda y en las estadísticas (011) | RF-5 |
| `appointments.link_nonce bytea` y `appointments.link_token_hash bytea` (índice único parcial `where link_token_hash is not null`); `check` de que van los dos o ninguno | El enlace se puede rearmar para reenviarlo (RF-9) sin guardar el token (DB-04) | RF-5, RF-9, RF-14, RNF-1 |
| Tabla `customer_links` (cliente manual, cliente de la cuenta, `linked_at`, `linked_by`: `system` o `barber`, usuario, `moved_appointment_ids uuid[]`, `unlinked_at`, `approved_at`) | Lo que se movió al vincular (para desvincular) y si Colo ya aprobó la vinculación del sistema (`approved_at` nulo = pendiente; migración del 2026-12-25, que reemplazó a `seen_by_barber_at`) | RF-18 a RF-22b |
| Tabla `link_attempts` (`ip_hash`, `attempted_at`; índice por IP y fecha) + pg_cron que borra lo de más de 1 día | Límite de intentos fallidos por IP sin guardar la IP (como `guest_attempts`) | RF-15 |
| Grants a `app_server`: `select, insert, update` en `customer_links`; `select, insert` en `link_attempts` | Mínimo (RNF-3 de la 004); sin `delete` | — |

Los clientes manuales **no necesitan rol nuevo**: ya existe `role = 'guest'` con `registered_by = 'barber'`
(la migración de clientes lo previó para esta spec). En el código se llaman "cliente sin cuenta".

## 2. Enlace (`src/shared/security/link-token.ts`, funciones puras salvo el azar)

```ts
newLinkNonce(): Uint8Array                                   // 16 bytes de crypto.getRandomValues
linkToken(secret: string, appointmentId: string, nonce: Uint8Array): string  // base64url(HMAC-SHA256), 256 bits
linkTokenHash(pepper: string, token: string): Uint8Array    // HMAC-SHA256(pepper, token)
```

- **Por qué nonce + secreto y no token al azar guardado:** el token no está en la base (solo su hash y un
  nonce que sin `LINK_TOKEN_SECRET` no sirve), pero el servidor lo puede **volver a armar** para el botón
  "Enviar por WhatsApp" (RF-9). *Descartadas:* (a) token al azar guardado solo como hash: no se puede
  reenviar sin cambiarlo, y el enlace del primer mensaje dejaría de andar; (b) guardar el token cifrado:
  más piezas (clave, IV) para lo mismo.
- **Revocar** (cancelar, vincular): `link_nonce = null, link_token_hash = null`. **Enlace nuevo**
  (desvincular, RF-22b): nonce nuevo; el viejo no vuelve.
- **El token va después de `#`** (`https://<dominio>/t#<token>`): el navegador no lo manda al servidor, así
  que no queda en los logs de Vercel ni en `Referer` (RNF-1, RNF-2). La página lee `location.hash` y lo
  pasa en el cuerpo de una acción del servidor. *Descartada:* `/t/<token>` en la ruta: Vercel guarda la
  ruta de cada pedido.
- La búsqueda es por hash (índice único): no hay comparación de cadenas en la app que pueda filtrar
  tiempos.
- Variables nuevas (solo servidor): `LINK_TOKEN_SECRET` y `LINK_HASH_PEPPER` (32+ caracteres cada una,
  distintas) en `linkEnv()`, aparte de `serverEnv`: hasta que se cargan en Vercel solo falla el enlace.

## 3. Dominio de Turnos (`appointments/domain/link.ts`)

```ts
LINK_POLICY = { failuresPerWindow: 20, windowMinutes: 10 }     // N = 20 (RF-15)
linkIsValid(a: { status: AppointmentStatus; end: Date; linked: boolean }, now: Date): boolean
  // activo, no vinculado y now < end (caso 15: 16:29 válido, 16:30 no)
whatsappText(t: { firstName: string; forName: string | null; serviceName: string; start: Date; priceCents: number; link: string | null }): string
```

Texto propuesto (RF-8; lo revisa Gonzalo en la validación). Con enlace:

> Hola Juan! Te anoté el turno con Colo: Corte, el jueves 3 de diciembre a las 16:00. Precio: $18.000.
> Desde acá lo podés ver, cambiar o cancelar: https://…/t#…

Sin enlace (cliente con cuenta, RF-10): "…Precio: $18.000. Lo ves en la app." Para una persona a cargo:
"Te anoté el turno de Tomi con Colo: …". Mayúscula solo al inicio (ideas de referencia).

## 4. Casos de uso

**Clientes (`customers/application/manual.ts`)**
- `searchCustomers(actor, query)`: barbero; por nombre (sin acentos ni mayúsculas) o celular normalizado,
  entre titulares, personas a cargo y sin cuenta activos; hasta 10 (RF-2).
- `createManualCustomer(actor, { name, phone })`: barbero; si el celular ya es de alguien devuelve
  `{ existing }` y no crea (RF-3, RF-4, caso 1).
- `linkCustomers(actor, manualId, targetId)` / `unlinkCustomer(actor, manualId)`: barbero (RF-19 a RF-22b).
- `applyProfile` (002) cambia: al unir un invitado o un cliente manual, además de `linked_to` mueve sus
  turnos y deja el registro en `customer_links` con `linked_by = 'system'` (RF-18). Esto también completa
  lo que la 002 dejó pendiente ("sus turnos pasan a la cuenta cuando existan los turnos"). **Cambio del 2026-12-25:** `applyProfile` ya no mueve los turnos: une al cliente con la cuenta (para que guarde su celular) y deja la vinculación **pendiente** (`approved_at` nulo); `approveLinking` mueve los turnos y borra los enlaces, `rejectLinking` le saca el celular a la cuenta y separa. El enlace sigue valiendo mientras está pendiente.

Vincular, en una transacción (RNF-3):
```
bloquear las dos filas de clientes (orden por id, para no trabarse)
si manual.linked_to no es null o manual = destino o manual tiene cuenta → no cambia nada (RF-21, I-11)
ids = turnos del manual (todos, pasados y futuros)
update appointments set customer_id = destino, link_nonce = null, link_token_hash = null where id in ids
update customers set linked_to = destino where id = manual          // libera el celular del índice (RF-20)
insert customer_links(..., moved_appointment_ids = ids)
```
Desvincular: lo inverso con `moved_appointment_ids` (solo los que siguen en el destino), `linked_to = null`
(si otro cliente activo tomó el celular mientras tanto → error `PHONE_TAKEN`, no se desvincula) y enlace nuevo
para los futuros activos.

**Turnos (`appointments/application/manual.ts` y `link.ts`)**
- `bookByBarber(actor, { customerId, serviceId, start })`: como `book` (bloqueos, `isOffered` como cuando Colo
  mueve un turno: sin anticipación mínima ni ventana, cambio del 2026-12-02, exclusión, precio congelado, un turno futuro: devuelve `{ hasUpcoming }`, RF-7) con
  `origin = 'barber'`, evento `booked` del barbero y, si el cliente no tiene cuenta, nonce + hash (RF-1, RF-5).
  Devuelve el texto de WhatsApp y el celular a usar (el del titular si es persona a cargo).
- `shareFor(actor, appointmentId)`: barbero; rearma texto y enlace de un turno activo (RF-9, RF-10).
- `openLink(token, ipHash, now)`: si la IP tiene ≥ 20 fallos en 10 min → `INVALID` sin buscar el token
  (caso 6); busca por hash; si no es válido registra el fallo y devuelve `INVALID` (misma respuesta para
  inventado, cancelado, pasado y vinculado: RF-14, caso 5). Si es válido devuelve solo nombre de pila,
  servicio, día, hora, precio, estado y el último aviso de Colo (RF-11, RF-16).
- `cancelByLink` / `rescheduleByLink`: validan el token igual y reusan el núcleo de
  `cancelByCustomer` / `rescheduleByCustomer` (plazos de la 004, 2 reprogramaciones, mismo enlace: RF-12). Los horarios para elegir salen de la foto de la
  agenda (la misma de Reservar), que se pide solo con un enlace que sirve; no hay una lista de horarios por día
  (cambio del 2026-12-25: se había pensado una, `linkFreeStarts`, y no hizo falta).
  El evento queda con `actor = 'customer'` y `actor_user_id = null`.

**Arreglo de la 002, RF-17 (va antes de exponer clientes manuales)**
Hoy `getMyAppointments` de un invitado muestra los turnos de su cliente aunque los haya sacado otro
dispositivo, o Colo. Con la 005, cualquiera que ponga el celular de un cliente manual vería y podría cancelar
su turno (rompe RF-24 y RNF-2). Cambio: para un invitado, `upcomingFor` y `ownActive` filtran por turnos cuyo
evento `booked` tiene `actor_user_id` = ese dispositivo. Los titulares no cambian.

## 5. Interfaz (primero en 360 px; `DESIGN.md`)

| Dónde | Qué | RF |
|---|---|---|
| `/colo` (agenda) | Botón "Cargar turno" → hoja en 3 pasos: cliente (buscador + "Cliente nuevo" con nombre y celular, ejemplo en el placeholder), servicio y día/horario (grilla de 3 columnas, solo libres), resumen. Al confirmar: "Turno cargado" + botón "Enviar por WhatsApp". Si ya tiene turno: lo muestra con "Cambiar" / "Cancelar" | RF-1 a RF-8 |
| Tarjeta del turno en la agenda | Marca "Cargado por Colo"; "Enviar por WhatsApp" mientras esté activo | RF-9, RF-10 |
| `/t` (pública, sin sesión) | Encabezado de marca; tarjeta del turno con estado (ícono + palabra); "Cambiar horario" (mismo selector que `/turnos`), "Cancelar turno" (advertencia si es tarde); aviso de Colo si canceló o movió; abajo y discreto "Creá tu cuenta"; estados: cargando, "Este enlace ya no es válido", error de red | RF-11 a RF-17 |
| `/colo/clientes` | Vinculaciones por aprobar: "Una cuenta se registró con el mismo celular que Juan. ¿Es la misma persona?" con "Sí, es la misma" / "No es la misma" (cada una con su confirmación); en la tarjeta de un cliente sin cuenta, "Vincular con…" (buscador de titulares y personas a cargo); en la tarjeta de la cuenta, "Vinculados" con "Desvincular" | RF-18 a RF-22b |

`/t`: `robots: noindex`, `Referrer-Policy: no-referrer`, CSP con nonce como las demás, `instant = false`.
El proxy no crea sesión para `/t` (no la necesita).

## 6. Tests

- Dominio: `linkIsValid` (casos 3, 5, 15 en las tres zonas: `TEST_TZ` UTC y Asia/Tokyo), `whatsappText`
  (con y sin enlace, persona a cargo, mayúsculas), `link-token` (determinismo, 256 bits, nonces distintos →
  tokens distintos).
- Casos de uso en memoria: casos 1, 2 (con la exclusión), 4, 6, 7, 8, 9, 11 a 14; autorización (RF-23, RF-24:
  un cliente o un invitado no puede llamar a los del barbero; un token no sirve para otro turno).
- Arreglo 002 RF-17: un invitado con el celular de otro no ve ni cancela su turno (caso 10).
- Integración (base local): exclusión con carga manual y reserva a la vez (caso 2), vincular con dos pedidos
  a la vez, índice del celular al vincular y desvincular, grants, que `link_token_hash` no se repita.
- e2e `tests/e2e/manuales.py` (local y producción, criterio de finalización de la spec), deja todo cancelado.
- `npm run check` en verde en cada tarea.

## 7. Decisiones técnicas

| Decisión | Alternativa descartada |
|---|---|
| Token = HMAC(secreto, turno + nonce); la base guarda nonce y hash | Token al azar solo como hash: no se puede reenviar el mismo enlace |
| Token después de `#` | En la ruta: queda en los logs de Vercel |
| Vincular **mueve** los turnos y guarda cuáles | Consultar siempre por `linked_to`: cada consulta de turnos, faltas y beneficios tendría que seguir la cadena |
| Cliente manual = `guest` con `registered_by = 'barber'` | Rol nuevo `manual`: duplica reglas que ya valen para invitados (celular único, sin cuenta) |
| Vincular solo al registrarse + aviso a Colo (cambio de RF-18) | Esperar a Colo: el cliente no puede guardar su celular (I-10) |
| N = 20 fallos en 10 min por IP | N bajo (5): una familia detrás del mismo router se bloquearía con un enlace mal copiado |

## 8. Cobertura

RF-1 a RF-8 → §4 `bookByBarber`, `searchCustomers`, `createManualCustomer`, §5 agenda · RF-9, RF-10 →
`shareFor` · RF-11 a RF-17 → §2, §3, `openLink` y siguientes, §5 `/t` · RF-18 a RF-22b → vincular y
desvincular, `customer_links` · RF-23, RF-24 → autorización en cada caso de uso + arreglo de la 002 ·
RNF-1, RNF-2 → §2 · RNF-3 → transacciones y bloqueos de §4 · RF-6 queda para la 008.
