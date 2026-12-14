# Plan — Spec 008: Asistencia, faltas seguidas, aprobación, bloqueo e historial

Estado: borrador (2026-12-14, pendiente de aprobación; se escribió junto con la spec por pedido de Gonzalo) ·
Spec: [`spec.md`](spec.md)

> La skill `sdd` pide plan solo con la spec aprobada. Gonzalo pidió las tres piezas juntas: si la revisión de la
> spec cambia alguna decisión asumida (DA-x), este plan y `tasks.md` se ajustan antes de implementar.

## 0. Resumen

Turnos suma cuatro estados (Por aprobar, Rechazado, Asistió, Faltó), la liquidación y los casos de uso de marcar,
corregir, aprobar y rechazar. Un módulo nuevo **Conducta** (`src/modules/conduct`) es dueño del bloqueo manual y de
las reglas puras de faltas seguidas y habilitación; las faltas **no se guardan**: se calculan con las marcas del
cliente que le pasa Turnos (DA-2). Los avisos salen por el puerto `Notifier` de la 006 y el rechazo automático es
un paso más del reloj de la 007. La agenda de Colo pasa a pestañas con número, con la chapa "Ahora", y se agrega la
ficha del cliente.

## 1. Dependencias de las specs 006 y 007 (contrato)

La 006 y la 007 las escriben otros planners. Esta spec **supone** lo siguiente; si alguna no lo cumple, hay que
ajustar este plan antes de T2. **Puerta:** T2 no empieza hasta que la 006 y la 007 estén en `main` (orden D-19).

### De la 007 (confirmación)

| Necesito | Para qué | Si no está |
|---|---|---|
| `app.appointment_status` con `unconfirmed` (Sin confirmar) y `released` (Liberado), además de los de la 004 | Marcar desde Sin confirmar (P-09), pestaña "Cancelados y faltas" | La migración de la 008 los agrega con `add value if not exists` y la 007 no los repite |
| La restricción `appointments_no_overlap` cuenta `unconfirmed` como activo | La 008 la vuelve a crear sumando `pending_approval` | La 008 la crea con los cuatro activos |
| Una sola lista de estados activos en el dominio (`ACTIVE_STATUSES` en `appointments/domain/policy.ts`) usada por el store, `memory-deps.ts`, `link.ts`, `manual.ts`, `use-cases.ts`, `customers-store.ts` y `src/app/colo/agenda-data.ts` (hoy cada uno repite `reserved`/`confirmed`) | Que `pending_approval` ocupe el horario y cuente como "turno futuro" (I-3) en todos lados | T3 hace ese cambio |
| El **reloj**: Supabase Cron cada minuto → endpoint del servidor que corre una lista de **pasos** idempotentes, cada uno en su transacción con `for update skip locked`, con `now` como parámetro | Agregar el paso `expirePendingApprovals` (RF-15) | Sin reloj no hay RF-15: la 008 no puede cerrarse |
| El pedido de confirmación (1 h antes) actúa solo sobre `reserved`, y el recordatorio del día anterior solo sobre `reserved` y `confirmed` | Un Por aprobar no recibe pedido ni recordatorio (DA-16); a la 1 h exacta gana el rechazo (RF-15) | Pedirle a la 007 que filtre `pending_approval` |
| El chip de estado (`src/ui/StatusChip` o similar, I-04) con el mapa estado → palabra, ícono y voz de color | La 008 suma sus cuatro estados al mapa | La 008 crea el componente (T6) |

### De la 006 (avisos)

| Necesito | Para qué |
|---|---|
| Puerto `Notifier` exportado por `@/modules/notifications`: `notify(recipient, kind, data, actions)` | RF-7, RF-12 a RF-15, RF-30 |
| `recipient`: `{ kind: "customer", customerId }` (la 006 lo resuelve al titular si es persona a cargo, o a los dispositivos del invitado; a un cliente sin cuenta no le llega nada) y `{ kind: "barber" }` | Los avisos de esta spec van al cliente o a Colo |
| `notify` **escribe el aviso de la bandeja dentro de la transacción del que llama** (el pool tiene una sola conexión: MEMORY.md) y el push sale después de confirmar | RNF-1: el turno y su aviso se guardan juntos (RNF-10 del análisis) |
| `data` acepta `{ title, body, appointmentId }` con los textos ya armados (los arma la 008 con funciones puras, §3.3) | Que la 006 no tenga que conocer las reglas de faltas |
| `actions`: botones del push que llaman a una acción del servidor con un token de un solo uso (diseño backend §7.3) | Aprobar / Rechazar desde la notificación (RF-12). Si la 006 no tiene acciones, Colo decide desde la agenda y RF-12 se cumple sin botones (anotarlo en la validación) |
| Doble en memoria del `Notifier` que guarda lo que se mandó | Tests de casos de uso |

`kind` nuevos que registra la 008: `no_show_recorded`, `approval_requested`, `booking_approved`, `booking_rejected`.

## 2. Esquema

Dos migraciones, con hora posterior a las de la 007 (si la 007 entra después con una hora mayor, se renombran):

**`20261214100000_attendance_enums.sql`** — Postgres no deja usar un valor de enum nuevo en la misma transacción
en la que se agrega, así que los valores van solos en un archivo:

```sql
alter type app.appointment_status add value if not exists 'unconfirmed';     -- 007, por si acaso (§1)
alter type app.appointment_status add value if not exists 'released';        -- 007, por si acaso
alter type app.appointment_status add value if not exists 'pending_approval';
alter type app.appointment_status add value if not exists 'rejected';
alter type app.appointment_status add value if not exists 'attended';
alter type app.appointment_status add value if not exists 'no_show';
alter type app.appointment_event_kind add value if not exists 'approved';
alter type app.appointment_event_kind add value if not exists 'rejected';
alter type app.appointment_event_kind add value if not exists 'attended';
alter type app.appointment_event_kind add value if not exists 'no_show';
alter type app.appointment_event_kind add value if not exists 'attendance_corrected';
alter type app.actor_kind add value if not exists 'system';                 -- rechazo automático (RF-15)
```

**`20261214100100_attendance.sql`**

| Cambio | Por qué | RF |
|---|---|---|
| `appointments_no_overlap` se vuelve a crear con `status in ('pending_approval','reserved','confirmed','unconfirmed')` | Un Por aprobar ocupa el horario (RF-11, RNF-1) | RF-11 |
| `appointments.final_price_cents integer` + `check ((status = 'attended') = (final_price_cents is not null))` + `check (final_price_cents is null or final_price_cents between 0 and price_cents)` | Liquidación si y solo si Asistió (I-6) | RF-2, RF-8 |
| `appointments.marked_at timestamptz` + `check ((status in ('attended','no_show')) = (marked_at is not null))` | Hora de la primera marca: plazo de 48 h (DA-4) | RF-2, RF-5, RF-8 |
| `appointment_events`: `from_service_id smallint`, `to_service_id smallint` (FK a `services`), `from_price_cents`, `to_price_cents integer`; `check` de que van los cuatro o ninguno (con `is not null` explícito) | Historial del cambio de servicio (P-17) | RF-3, RF-10 |
| `appointment_events_barber_reason` se vuelve a crear: `actor <> 'barber' or kind not in ('cancelled','rescheduled') or reason is not null` | El motivo sigue obligatorio al cancelar o mover; en marcas, aprobar y rechazar no (DA-7) | RF-14 |
| Tabla `app.customer_blocks` (`id`, `customer_id` FK, `blocked_at`, `blocked_by_user_id`, `note text check (note is null or char_length(note) between 3 and 200)`, `unblocked_at`, `unblocked_by_user_id`); índice único parcial `(customer_id) where unblocked_at is null`; índices de las FK | Bloqueo con su historia (quién y cuándo bloqueó y desbloqueó) | RF-18, RF-19 |
| Índice `appointments_customer_marks_idx (customer_id, lower(period)) where status in ('attended','no_show')` | Leer las marcas de un cliente (faltas seguidas) sin recorrer todo | RF-6 |
| Índice `appointments_unmarked_idx (upper(period)) where status in ('reserved','confirmed','unconfirmed')` y `appointments_pending_idx (lower(period)) where status = 'pending_approval'` | "Turnos sin marcar" (RF-26) y el paso del reloj (RF-15) | RF-15, RF-26 |
| RLS en `customer_blocks` con la política `app_server_all`; `grant select, insert, update` (sin `delete`) | Como el resto de `app` | RF-31 |

No se agrega `conduct_records` ni contador de faltas (DA-2, §7). `npx supabase db advisors` sin avisos nuevos.

Arrastres:
- `demo:purge` y los tests que borran clientes tienen que borrar antes `customer_blocks` (misma lección que
  `customer_links`, MEMORY.md).
- `anonymize` (baja, 004b) pone `note = null` en los bloqueos del cliente (RNF-7, DA-18).
- `src/shared/db/types.ts` se regenera (`db:types`).

## 3. Lógica pura

### 3.1 Conducta (`src/modules/conduct/domain/conduct.ts`)

```ts
export const NO_SHOW_POLICY = { approvalThreshold: 3, approvalMinLeadMinutes: 120 } as const; // RN-16, P-04 (DA-5)

export type Mark = { start: Date; outcome: "attended" | "no_show" };
/** RF-6: Faltó con inicio posterior al último Asistió. El orden es por `start`, no por el orden del arreglo. */
export function consecutiveNoShows(marks: readonly Mark[]): number;

export type Eligibility = "normal" | "requires_approval" | "blocked";
/** I-13: bloqueado (propio o del titular, P-16) > faltas ≥ umbral > normal. */
export function eligibility(i: { blocked: boolean; holderBlocked: boolean; consecutiveNoShows: number }): Eligibility;

/** RF-11: el primer inicio que se le puede ofrecer (a las 2 h exactas, sí). `minNotice` = la de la agenda. */
export function earliestStart(e: Eligibility, now: Date, minNoticeMinutes: number): Date;

/** RF-18: nota opcional del bloqueo; vacía → null. */
export function validateBlockNote(raw: string): Result<string | null, "NOTE_LENGTH">;
```

```
consecutiveNoShows(marks):
  lastAttended = max(start) de las marcas "attended" (o -∞)
  return cantidad de "no_show" con start > lastAttended
```

### 3.2 Asistencia y aprobación (`src/modules/appointments/domain/attendance.ts`)

```ts
export const ATTENDANCE_POLICY = { correctionHours: 48, approvalDecisionLeadMinutes: 60 } as const;

/** RF-1, RF-9 (DA-3): activo no Por aprobar y now >= start. */
export function canMark(a: { status: AppointmentStatus; start: Date }, now: Date): Result<void, "NOT_STARTED" | "NOT_MARKABLE">;
/** RF-8 (DA-4): marcado y now <= markedAt + 48 h (con la hora, nunca sumando días). */
export function canCorrect(a: { status: AppointmentStatus; markedAt: Date | null }, now: Date): Result<void, "NOT_MARKED" | "CORRECTION_EXPIRED">;
/** RF-15: Por aprobar y now >= start − 60 min. */
export function approvalExpired(a: { status: AppointmentStatus; start: Date }, now: Date): boolean;
/** RF-13: estado al aprobar (initialStatus de la 004; Confirmado si faltara menos de 1 h). */
export function statusOnApproval(start: Date, now: Date): ActiveStatus;

export type AgendaTab = "upcoming" | "attended" | "cancelled_or_no_show";
/** RF-22. */
export function agendaTab(status: AppointmentStatus): AgendaTab;
/** RF-25: el activo en curso (start <= now < end) más temprano; null si no hay. */
export function currentAppointment<T extends { status: AppointmentStatus; start: Date; end: Date }>(items: readonly T[], now: Date): T | null;
/** RF-26: cantidad de turnos sin marcar por fecha local, de días anteriores a hoy. */
export function unmarkedByDay(items: readonly { status: AppointmentStatus; start: Date }[], now: Date): { date: LocalDate; count: number }[];
/** RF-4: los turnos activos que se superponen con el período nuevo (P-17). */
export function overlapping<T extends Interval>(period: Interval, others: readonly T[]): T[];
```

`policy.ts` cambia: `AppointmentStatus` suma `pending_approval`, `rejected`, `attended`, `no_show` (y los de la 007);
`ACTIVE_STATUSES` y `isActiveStatus()` son la única lista de activos (§1); `initialStatus(start, now,
eligibility = "normal")` devuelve `pending_approval` si requiere aprobación (RF-11). `changeTiming` no cambia, pero
el cancelar del cliente trata `pending_approval` como siempre a tiempo (DA-15).

### 3.3 Textos de los avisos (`src/modules/conduct/domain/notices.ts` y `appointments/domain/approval-notices.ts`)

Funciones puras que devuelven `{ title, body }`, con "Tomi" en vez de "vos" para una persona a cargo y mayúscula
solo al inicio (lección de las ideas de referencia). Propuesta (la revisa Gonzalo en la validación):

- 1 o 2 faltas: "Registramos que faltaste a tu turno del jueves 4 a las 16:00. Si faltás 3 veces seguidas, tus
  próximas reservas las va a tener que aprobar Colo."
- 3 o más: "Faltaste a 3 turnos seguidos. Desde ahora, tus reservas las tiene que aprobar Colo. Cuando vengas a un
  turno, vuelve todo a la normalidad."
- A Colo: "Juan (3 faltas seguidas) pidió Corte el viernes 5 a las 11:00" · Aprobar · Rechazar.
- Aprobada: "Colo aprobó tu turno del viernes 5 a las 11:00." · Rechazada: "Colo no pudo aceptar tu turno del viernes
  5 a las 11:00: <motivo>." · Vencida: "Colo no llegó a aprobar tu turno del viernes 5 a las 11:00. Elegí otro
  horario."

## 4. Puertos y casos de uso

### 4.1 Puertos nuevos de Turnos (`appointments/application/ports.ts`)

`AppointmentsTx` suma (todo dentro de la misma transacción; el server los arma como hoy con Agenda y Precios):

```ts
eligibilityOf(customerId: string): Promise<{ eligibility: Eligibility; consecutiveNoShows: number }>; // Conducta + marcas
marksOf(customerId: string): Promise<Mark[]>;
setMark(id: string, m: { status: "attended" | "no_show"; markedAt: Date; finalPriceCents: number | null;
  service?: { id: string; period: Interval; priceCents: number } }): Promise<void>;
setApproval(id: string, status: "reserved" | "confirmed" | "rejected"): Promise<void>;
duePendingApprovals(now: Date, limit: number): Promise<Appointment[]>;   // for update skip locked
activeOverlapping(period: Interval, exclude: string): Promise<AgendaItem[]>;
unmarkedBefore(now: Date): Promise<{ status: AppointmentStatus; start: Date }[]>;
customerHistory(customerId: string): Promise<HistoryItem[]>;            // turnos + eventos, del más nuevo al más viejo
notify: Notifier["notify"];                                              // 006 (§1)
settle(q: { customerId: string; serviceId: string; basePriceCents: number; date: LocalDate }): Promise<{ finalPriceCents: number }>;
```

`settle` es **el lugar de los descuentos** (S-3): en la 008 lo implementa `src/server/appointments.ts` devolviendo
`finalPriceCents = basePriceCents`; la 009 lo reemplaza por `applicableDiscounts` + `settle` de Precios, sin tocar
los casos de uso. `Appointment` suma `markedAt`, `finalPriceCents` y el `origin` de la 005.

### 4.2 Conducta (`src/modules/conduct/`, módulo nuevo con `index.ts`)

- `application/ports.ts`: `ConductTx { isBlocked(customerId); openBlock(customerId); block(...); unblock(...) }`.
- `application/blocks.ts`: `blockCustomer(deps, actor, customerId, note, now)` → `{ upcoming: Appointment | null }`
  para mostrarle a Colo el turno futuro (RF-20); `unblockCustomer(deps, actor, customerId, now)`. Solo barbero (RF-31).
- `infrastructure/conduct-store.ts`: `customer_blocks`. `holderBlocked` se resuelve con la cuenta del cliente.
- Conducta **no lee** tablas de Turnos: recibe las marcas (dominio §1, bajo acoplamiento). `src/server` compone
  `eligibilityOf` = `eligibility({ blocked, holderBlocked, consecutiveNoShows(marksOf(id)) })`.

### 4.3 Turnos (`appointments/application/attendance.ts` y `approval.ts`)

**Marcar Asistió** (`markAttended(deps, actor, id, { serviceId?, confirmOverlap }, now)`):
```
solo barbero, si no NOT_ALLOWED
tx: a = get(id) con la fila bloqueada            // RNF-1, caso 16
    canMark(a, now) o error
    servicio = serviceId distinto del actual ? tx.service(serviceId) (activo) : el del turno
    si cambió: period = endOf(a.start, servicio.duración); base = servicio.precio
               choques = overlapping(period, activeOverlapping(period, a.id))
               si choques y no confirmOverlap → err({ overlaps: choques })      // RF-4
    sino:      period = a; base = a.priceCents
    { finalPriceCents } = settle(cliente, servicio, base, localDateOf(a.start))  // 009 pone los descuentos acá
    setMark(id, attended, now, finalPriceCents, servicio si cambió)
    addEvent(attended, barber, from/to servicio y precio si cambió)
```

**Marcar No vino** (`markNoShow`): `canMark` → `setMark(no_show, now, null)` → evento → `n =
consecutiveNoShows(marksOf(cliente))` → si el cliente tiene cuenta o es invitado, `notify(cliente,
"no_show_recorded", noShowNotice(n, ...))` (RF-7).

**Corregir** (`correctAttendance(deps, actor, id, to, { serviceId?, confirmOverlap }, now)`): `canCorrect` → mismo
camino que marcar pero conserva `marked_at` (DA-4), evento `attendance_corrected`; a Faltó avisa como RF-7, a
Asistió no (DA-6).

**Reservar** (`book`, 004) cambia:
```
e = eligibilityOf(target)
si e = blocked → err("BLOCKED")                                       // RF-19
si start < earliestStart(e, now, minNotice) → err("SLOT_TAKEN")       // RF-11 (el servidor lo valida)
status = initialStatus(start, now, e)
... (resto igual)
si status = pending_approval → notify(barbero, "approval_requested", ..., [Aprobar, Rechazar])  // RF-12
```
- `rescheduleCore`: si el turno es Por aprobar, exige `earliestStart` y conserva el estado (RF-16, DA-14).
- `cancelCore`: un Por aprobar se cancela siempre a tiempo (DA-15).
- `bookByBarber` (005): devuelve además `warning: "blocked" | "requires_approval" | null` (RF-21); el estado inicial
  sigue sin aprobación.
- Nuevo `getBookingEligibility(deps, actor, forCustomerId?)` para la pantalla Reservar e Inicio (RF-11, RF-19).

**Aprobar / rechazar** (`approval.ts`): `approveBooking(deps, actor, id, now)` → `statusOnApproval`, evento
`approved`, aviso al cliente. `rejectBooking(deps, actor, id, reason, now)` → `validateBarberReason` solo si no está
vacío, `rejected`, evento, aviso. Ambos devuelven `NOT_PENDING` si ya se decidió (dos toques a la vez).

**Paso del reloj** (`expirePendingApprovals(deps, now)`), que la 007 registra en su lista:
```
tx: for a in duePendingApprovals(now, 50)            // status = pending_approval y lower(period) - 60 min <= now, skip locked
      setApproval(a.id, "rejected"); addEvent(rejected, actor system); notify(cliente, "booking_rejected", vencida)
```
Idempotente: una segunda corrida no encuentra nada (el estado ya cambió).

**Agenda y ficha**
- `getDayAgenda` (004) devuelve **todos** los turnos del día con su `tab`, los números de cada pestaña, `current`
  (Ahora, solo hoy) y `unmarkedDays` (RF-22, RF-25, RF-26).
- `getCustomerFile(deps, actor, customerId, now)` en `src/server/customer-file.ts`: compone Clientes (nombre,
  sobrenombre, celular), Conducta (bloqueo y nota) y Turnos (`customerHistory`, conteos y faltas seguidas). Una
  transacción. Conteos de cancelaciones y reprogramaciones tarde desde `appointment_events.late` (RF-27).

## 5. Interfaz (primero en 360 px, `DESIGN.md`)

| Dónde | Qué | RF |
|---|---|---|
| `/colo` (agenda) | Pestañas `role="tablist"`: "Próximos 4 · Atendidos 2 · Cancelados y faltas 1". Tarjetas (I-02) con chip de estado, celular con WhatsApp y enlace a la ficha. Hoy: chapa de esmalte "Ahora" con el poste, **Asistió en rojo** y "No vino" secundario (DA-12). "Asistió con otro servicio": hoja con los servicios activos y su precio de hoy; si choca, aviso con hora y cliente y "Marcar igual". "Corregir" dentro de las 48 h. Por aprobar: "Aprobar" (esmalte) y "Rechazar" (con motivo opcional). Aviso ámbar "Turnos sin marcar" con los días (como "Turnos nuevos en otros días"). Sin "Eliminar" | RF-1 a RF-5, RF-8, RF-12 a RF-14, RF-22 a RF-26 |
| `/colo/clientes/[id]` (nueva) | Cabecera (nombre, sobrenombre, celular con WhatsApp); cifras en una lista (no mosaicos: `DESIGN.md`); habilitación con chip; "Bloquear" con nota opcional → si tiene turno futuro, lo muestra con "Cancelar turno"; "Desbloquear"; historial de turnos con estado, servicio, precio y quién | RF-18, RF-20, RF-27, RF-28 |
| `/colo/clientes` | Cada tarjeta lleva a la ficha | RF-28 |
| Cargar turno (005) | Aviso "Bloqueado" o "3 faltas seguidas" en el paso del cliente; deja seguir | RF-21 |
| Inicio del cliente (`/turnos`) | Chip "Por aprobar" con la explicación (RF-29); persona bloqueada: sin "Reservar turno" y con el mensaje y WhatsApp | RF-19, RF-29 |
| Reservar (`/reservar`) | Requiere aprobación: aviso arriba ("Tus reservas las aprueba Colo porque faltaste a tus últimos 3 turnos") y horarios desde ahora + 2 h (la foto de la agenda se calcula en el dispositivo con `minNotice` = 120 para esa persona; el servidor lo vuelve a validar). Bloqueado: el mensaje y WhatsApp en lugar del selector | RF-11, RF-19 |

Chips (I-04), voz de estado de `DESIGN.md`: Por aprobar (ámbar, reloj de arena), Rechazado (gris, X), Asistió
(verde, tilde), Faltó (rojo poste, persona tachada); los de la 007 y 004 no cambian. Estados de pantalla: pestaña
vacía ("Todavía no hay turnos atendidos este día"), cargando (`BrandLoader` solo al cambiar de día; en el botón,
"Guardando…"), error ("No se pudo guardar. Probá de nuevo", sin perder lo elegido). Después de marcar, el turno pasa
de pestaña y los números se actualizan sin recargar la pantalla (acción del servidor que devuelve el día, como hoy).

## 6. Tests (Vitest; skill `fechas-locales`)

- **Dominio** (`conduct.test.ts`, `attendance.test.ts`, en Buenos Aires, UTC y Tokio con `test:tz`):
  `consecutiveNoShows` casos 2, 3, 4 y marcas desordenadas; `eligibility` (prioridades, titular bloqueado);
  `earliestStart` caso 6 (2 h exactas sí, 1 min menos no); `canMark` caso 1 (inicio exacto) y caso 18; `canCorrect`
  caso 5 (48 h exactas sí, 1 ms más no); `approvalExpired` caso 7 (1 h exacta); `agendaTab` de cada estado;
  `currentAppointment` (borde del fin); `unmarkedByDay` caso 15 (23:30 local es lunes) y turnos de las 00:00;
  `overlapping` caso 10; textos (persona a cargo, mayúsculas).
- **Casos de uso en memoria** (`memory-deps.ts` + doble del `Notifier`): RF-2 a RF-9 (casos 9, 10, 16, 17, 19, 20),
  RF-11 a RF-17 (casos 6, 7, 8, 11, 21), RF-18 a RF-21 (casos 12, 13, 14), avisos mandados y no mandados (cliente sin
  cuenta), autorización RF-31 (un cliente o invitado no puede llamar a ninguno de los de Colo).
- **Integración** (base local): migraciones sobre datos de la 004/005; exclusión con un Por aprobar y una reserva a
  la vez; `check` de liquidación y de `marked_at` (no se puede Asistió sin precio final ni Faltó con precio); dos
  marcas a la vez (caso 16); `duePendingApprovals` con dos corridas superpuestas (`skip locked`, sin dobles avisos);
  índice único del bloqueo abierto; grants sin `delete`; `demo:purge` con bloqueos; vincular un invitado con faltas
  (caso 13).
- **Componentes**: pestañas con números y vacías, "Ahora" con un solo botón rojo, hoja de cambio de servicio con el
  aviso de choque, ficha, chip "Por aprobar" y mensaje de bloqueo.
- **e2e** `tests/e2e/asistencia.py` (local): turnos pasados cargados con SQL en el `setup` (la app no deja reservar
  en el pasado) para Colo demo y el cliente de prueba 1; recorre el criterio de finalización y deja todo como estaba.
- `npm run check`, `crapper src`, `dryer src` y `mutator` por archivo (`attendance.ts`, `approval.ts`, `conduct.ts`,
  `blocks.ts`) en cada tarea de lógica.

## 7. Decisiones técnicas

| Decisión | Alternativa descartada |
|---|---|
| Faltas seguidas **calculadas** con una función pura sobre las marcas del cliente (unas decenas de filas, con índice) | Contador guardado (`conduct_records.consecutive_no_shows`, diseño de base §3.4): hay que mantenerlo con cada marca, corrección (P-06) y vinculación (005 mueve turnos); un error lo desincroniza en silencio |
| Módulo nuevo `conduct` dueño del bloqueo y de las reglas de habilitación, sin leer tablas de Turnos | Poner el bloqueo en `customers`: mezcla "quién es" con "si puede reservar" (dominio §2) |
| `customer_blocks` con historia (bloqueó / desbloqueó, quién, cuándo) | Columna `blocked boolean` en `customers`: se pierde quién y cuándo (RNF-13) |
| Dos migraciones (enums aparte) | Una sola: Postgres no deja usar un valor de enum agregado en la misma transacción |
| Transiciones validadas en el dominio y con `update … where status in (…)` sobre la fila bloqueada | Trigger de transiciones (diseño de base §3.3): duplica la tabla de transiciones en SQL; se puede sumar después si aparece un caso |
| `settle` como puerto que hoy devuelve el precio base | Calcular el precio final en el caso de uso: la 009 tendría que tocar los casos de uso de asistencia |
| Rechazo automático como paso del reloj de la 007 | Rechazar "al leer" (sin reloj): la restricción de exclusión no sabe de horas y el horario seguiría ocupado |
| Pestañas del día que ya muestra la agenda + aviso de días sin marcar (DA-11) | Lista de todos los días por estado: otra pantalla y otra consulta, y la agenda por día ya existe |
| Turnos pasados del e2e cargados con SQL en la base local | Esperar en el e2e a que empiece un turno real: hasta 15 min por corrida |

## 8. Cobertura

RF-1 a RF-10 → §3.2 `canMark`, `canCorrect`, §3.1 `consecutiveNoShows`, §4.3 marcar y corregir, §2 liquidación y
`marked_at`, §5 agenda · RF-11 a RF-17 → §3.1 `earliestStart`, `initialStatus`, §4.3 `book`, `approval.ts`, paso del
reloj, §5 Reservar e Inicio · RF-18 a RF-21 → §4.2 Conducta, `customer_blocks`, `bookByBarber` · RF-22 a RF-26 →
§3.2 `agendaTab`, `currentAppointment`, `unmarkedByDay`, §5 `/colo` · RF-27, RF-28 → `getCustomerFile`, §5 ficha ·
RF-29, RF-30 → §5 cliente, §1 `Notifier` · RF-31 → autorización en cada caso de uso · RNF-1 → §2 y filas bloqueadas ·
RNF-2 → §3 y §6 · RNF-3 → §2 · RNF-4 → e2e con 4G lento · RNF-5 → §1 · RNF-7 → §2 `anonymize`.
