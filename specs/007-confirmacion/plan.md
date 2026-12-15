# Plan — Spec 007: Recordatorio, confirmación y resumen diario

Estado: borrador (2026-12-14), alineado con la 006 y la 008 el 2026-12-14 · Spec: [`spec.md`](spec.md)

> La skill `sdd` pide la spec aprobada antes del plan. Gonzalo pidió las tres piezas juntas y delegó las
> dudas de negocio: este plan parte de la spec en borrador y de sus decisiones asumidas (D7-01 a D7-22).
> Si Gonzalo cambia alguna, se corrige primero la spec y después este plan.

## 0. Resumen

El reloj de la 006 (Supabase Cron cada minuto → `POST /api/cron/tick` → `runTick` con una lista de pasos)
recibe tres pasos de esta spec. El principal, `processDueActions`, pregunta para cada turno a una **función
pura** qué corresponde ahora (recordatorio, pedido de confirmación o vencimiento) y lo aplica **una sola vez**
(marca en el turno + `skip locked`). Los avisos se crean con el `Notifier` de la 006, **dentro de la misma
transacción** que el cambio. Se suman dos estados (`unconfirmed` = SinConfirmar, `released` = Liberado), las
acciones Confirmar / Mantener / Liberar (app, notificación y enlace), los avisos de día fijo (resumen 08:00 y
"clientes sin avisos" 20:00) y los botones de WhatsApp para Colo (I-13).

## 1. Dependencias

**Orden de implementación: 005 → 006 → 007 → 008.** Rama `spec/007-confirmacion` desde `main` con la 006
mergeada.

### 1.1 De la spec 006 (contrato fijo: plan §4 de la 006)

| Qué usa la 007 | Dónde está en la 006 |
|---|---|
| `Notifier.notify(input: NotifyInput, now)`, con `Recipient = { to: "barber" } \| { to: "customer"; customerId; appointmentId }`, dentro de la transacción del que avisa (`notifierFor(tx)`) y `deliverSoon()` después del commit | plan §4 y §5 |
| `NoticeKind` (unión cerrada) con su texto en `renderNotice`. La 007 **suma** en su T1: `appointment_reminder`, `confirmation_request`, `appointment_confirmed`, `appointment_unconfirmed`, `late_confirmation`, `appointment_released`, `daily_summary`, `unreachable_tomorrow`; y los campos opcionales `until` y `unreachableCount` en `NoticeData` | plan §2 |
| `NoticeAction` con `ACTION_MODE`: `confirm` y `keep` directas (la 007 registra sus handlers en `NOTICE_ACTIONS`); `cancel` y `release` abren la app (`openActionUrl`) | plan §2 y §4 |
| Quién recibe (titular, persona a cargo → titular con su nombre, invitado → el celular que reservó, sin cuenta → nadie): `RecipientDirectory` | plan §5 |
| Reloj: `TICK_STEPS` en `src/server/tick.ts`, ruta, `cronEnv()` (`CRON_SECRET`), tarea `avisos-tic`, secretos de Vault `cron_secret` y `app_url`, cabecera `x-cron-secret`. La 007 **no** crea ruta, tarea de cron, migración de cron ni secreto | plan §4 y §6, T5 y T10 de la 006 |
| `/turnos?cancelar=<id>` (hoja de cancelación de la 004), lo usa la acción "Cancelar turno" del recordatorio y del pedido | plan §7 de la 006 |
| "Recibe avisos" / "Sin avisos" por cliente (`reachableCustomers`) | plan §3 y §7 de la 006 |
| Los avisos de reserva, cancelación y reprogramación entre cliente y Colo (RF-09, RF-12, RF-13 del análisis) | RF-25 a RF-31 de la 006 |

`noticesForAppointmentEvent` de la 006 devuelve `[]` para los eventos nuevos de esta spec (`confirmed`,
`expired`, `kept`, `released`…): la 007 avisa siempre con `notify` explícito, así no hay avisos dobles.

### 1.2 De la spec 005

La agenda con "Cargar turno" (`src/app/colo/LoadTurno.tsx`, T7 de la 005) y la página del enlace
(`src/app/t/`, T8 de la 005) **ya existen**; T6 y T7 de esta spec las amplían. Las T9 y T10 de la 005 están
pendientes, pero la 006 ya exige la 005 en `main`, así que llegan antes.

## 2. Esquema

Dos migraciones (prefijo `20261216…`, después de las de la 006 y antes de las de la 008). La primera va sola
porque Postgres no deja **usar** un valor nuevo de un `enum` en la misma transacción que lo agrega, y la CLI de
Supabase corre cada archivo en una transacción (*a verificar con `db reset`; si no hiciera falta, separarlas
igual no molesta*).

**`20261216100000_confirmation_states.sql`**

| Cambio | RF |
|---|---|
| `appointment_status` + `'unconfirmed'`, `'released'` | RF-1, RF-16, RF-18 |
| `appointment_event_kind` + `'reminder_sent'`, `'confirmation_requested'`, `'confirmed'`, `'expired'`, `'late_confirmation'`, `'kept'`, `'released'` | RF-1 (RNF-13) |
| `actor_kind` + `'system'` (también lo usa la 008 para el rechazo automático; la 008 no lo repite) | RF-1 |

**`20261216100100_confirmation.sql`**

| Cambio | Por qué | RF |
|---|---|---|
| `appointments.slot_set_at timestamptz` (relleno: último `rescheduled` o `booked_at`; después `not null`) | Momento de referencia de RN-29 (D7-11) | RF-2, RF-3, RF-21 |
| `appointments.reminder_sent_at`, `confirmation_requested_at`, `late_confirmed_at` (`timestamptz`, null) | Idempotencia: cada acción se aplica con `update … where <columna> is null` | RF-7, RF-13, RF-27 |
| Reemplazar `appointments_no_overlap`: `where (status in ('reserved','confirmed','unconfirmed'))` (la 008 la vuelve a crear sumando `pending_approval`) | SinConfirmar ocupa el horario (RNF-05) | RF-1 |
| Índice parcial `appointments_due_idx on (lower(period)) where status in ('reserved','confirmed')` | Candidatos del reloj sin recorrer la tabla | RF-27 |
| `appointment_events`: el `check` `appointment_events_barber_reason` pasa a `actor <> 'barber' or kind not in ('cancelled','rescheduled') or reason is not null`; nuevo `check (actor <> 'system' or actor_user_id is null)` (la 008 no los repite) | Mantener, Liberar (y en la 008 marcar, aprobar y rechazar) no llevan motivo obligatorio; el sistema no tiene usuario | RF-1, RF-17, RF-18 |
| `schedule_settings` (la fila única de ajustes de la 003) + `reminder_minute smallint not null default 1200` y `daily_summary_minute smallint not null default 480`, cada uno con `check (x between 0 and 1425 and x % 15 = 0)` | Horas configurables (D7-14, D7-20); reusa el bloqueo de la fila y la auditoría de la 003. Los grants de `schedule_settings` ya alcanzan | RF-24, RF-26 |
| `settings_changes.area`: se suma `'avisos'` al `check` | Auditoría de Ajustes (003) | RF-26 |
| Tabla `scheduled_runs` (`job text check in ('daily_summary','unreachable_tomorrow')`, `day date`, `ran_at`, PK `(job, day)`) + pg_cron diario que borra lo de más de 30 días | Una vez por día aunque el reloj corra dos veces | RF-5, RF-24, RF-25, RF-27 |
| Tabla `system_status` (1 fila): `last_tick_at timestamptz` | Salud del reloj (diseño backend §6) | RF-29 |
| RLS con la política única `app_server_all` en las tablas nuevas; grants: `select, update` en `system_status`; `select, insert` en `scheduled_runs` | Mínimo, sin `delete` | — |

Ninguna migración de esta spec toca `pg_net` ni crea tareas de cron del reloj: eso es de la 006 (T5).

**Código que asume "activo = reserved o confirmed" y hay que ampliar** (T2): `ACTIVE_STATUSES` ya existe en
`policy.ts` (desde la 004) pero otros archivos repiten la lista: `appointments-store.ts` (`ACTIVE`), `link.ts`
(`linkIsValid`), `use-cases.ts` y `manual.ts` (`isActive`), `memory-deps.ts`, `customers-store.ts` (dos
consultas), `src/app/colo/agenda-data.ts`, `AgendaDay.tsx`, `src/app/turnos/turno-view.ts`. Todos pasan a usar
`ACTIVE_STATUSES` / `isActiveStatus()`. `StatusMark` (`src/ui/StatusMark.tsx`) ya tiene `unconfirmed`; se suma
`released` ("Liberado", gris neutro). Un test de arquitectura nuevo busca el literal `"reserved", "confirmed"`
fuera de `policy.ts` para que no vuelva a quedar uno suelto (la 008 lo reusa, no lo crea).

## 3. Dominio (funciones puras, "ahora" como parámetro)

**`appointments/domain/policy.ts`** (se amplía)

```ts
export type ActiveStatus = "reserved" | "confirmed" | "unconfirmed";            // la 008 suma "pending_approval"
export type AppointmentStatus = ActiveStatus | "cancelled" | "cancelled_late" | "released"; // la 008 suma los suyos
export const ACTIVE_STATUSES: readonly ActiveStatus[];                          // la única lista (D7-22)
export function isActiveStatus(s: AppointmentStatus): s is ActiveStatus;
export function canTransition(from: AppointmentStatus, to: AppointmentStatus): boolean; // tabla de la spec (RF-1); la 008 suma sus transiciones
```

Desde qué estados se marca Asistió o Faltó **no** se define acá: es `canMark` de la 008 (D7-03 alineada).

**`appointments/domain/deadlines.ts`** (nuevo)

```ts
export const CONFIRMATION_POLICY = {
  leadMinutes: APPOINTMENT_POLICY.confirmationLeadMinutes, // 60, el mismo valor que RN-31
  windowMinutes: 30,
  tickStaleMinutes: 5,
} as const;
export type NoticeSettings = { reminderMinute: MinuteOfDay; dailySummaryMinute: MinuteOfDay };
export type DeadlineState = {
  status: AppointmentStatus; start: Date; end: Date; slotSetAt: Date;
  reminderSentAt: Date | null; confirmationRequestedAt: Date | null; lateConfirmedAt: Date | null;
};
export function reminderAt(start: Date, reminderMinute: MinuteOfDay): Date;   // instantAt(addDays(localDateOf(start), -1), m)
export function confirmationRequestAt(start: Date): Date;                       // start − 60 min
export function confirmationDeadline(a: Pick<DeadlineState, "start" | "confirmationRequestedAt">): Date | null; // min(pedido + 30, inicio)
export type DueAction = "remind" | "request_confirmation" | "expire";
export function dueAction(a: DeadlineState, s: NoticeSettings, now: Date): DueAction | null;
export type ConfirmCheck = "OK" | "ALREADY_CONFIRMED" | "LATE" | "TOO_EARLY" | "STARTED" | "NOT_ACTIVE";
export function confirmCheck(a: DeadlineState, now: Date): ConfirmCheck;
export function canDecideUnconfirmed(a: Pick<DeadlineState, "status" | "start">, now: Date): Result<void, "NOT_UNCONFIRMED" | "STARTED">;
export type ConfirmView = { kind: "too_early"; at: Date } | { kind: "open"; until: Date } | { kind: "late" } | { kind: "confirmed" } | null;
export function confirmView(a: DeadlineState, now: Date): ConfirmView;          // lo que muestran /turnos y /t
export type Nudge = "reminder" | "confirm" | null;
export function barberNudge(a: DeadlineState & { reachable: boolean; hasPhone: boolean }, now: Date): Nudge; // RF-6, RF-10 (reachable = "Recibe avisos" de la 006)
export function dailyJobDay(now: Date, minute: MinuteOfDay): LocalDate | null;  // hoy, si ya pasó esa hora local
export function tickIsStale(lastTickAt: Date | null, now: Date): boolean;
export function validateNoticeMinute(m: number): Result<MinuteOfDay, "NOTICE_MINUTE">; // 0..1425, múltiplo de 15
```

Algoritmo de `dueAction` (el centro de los tests). Solo mira `reserved` y `confirmed`: un `pending_approval` de
la 008 nunca recibe recordatorio ni pedido (008 DA-16) y a la 1 h exacta gana el rechazo de la 008.

```
si status = reserved y confirmationRequestedAt ≠ null:
    devolver (now ≥ confirmationDeadline) ? "expire" : null           // vence aunque ya haya empezado (caso 10)
si status = reserved y confirmationRequestedAt = null y confirmationRequestAt(start) ≤ now < start:
    devolver "request_confirmation"                                     // RN-32, RF-8; caso 9: después del inicio, nada
si status ∈ {reserved, confirmed} y reminderSentAt = null:
    r = reminderAt(start, s.reminderMinute)
    si r ≤ now
       y slotSetAt < r                                                  // RF-3 (borde: 20:00:00 no)
       y localDateOf(now) = addDays(localDateOf(start), −1)             // RF-4: solo el día anterior
       y now < confirmationRequestAt(start):                            // RF-4, caso 22
        devolver "remind"
devolver null
```

`confirmCheck`: `confirmed` → `ALREADY_CONFIRMED`; `unconfirmed` → `LATE` si `now < end`, si no `NOT_ACTIVE`;
`reserved` → `STARTED` si `now ≥ start`; `TOO_EARLY` si `now < confirmationRequestAt`; `LATE` si hay pedido y
`now ≥ confirmationDeadline` (caso 6: el reloj todavía no lo venció); si no, `OK` (también si el pedido aún no
salió pero ya es la hora: el cliente se adelanta al reloj). Otros estados → `NOT_ACTIVE`.

Restar 60 o 30 minutos a un instante es aritmética de minutos, no de días (skill `fechas-locales`); el "día
anterior" y las horas locales salen siempre de `LocalDate`, `addDays`, `instantAt` y `minuteOfDayOf` del kernel.

**Textos de los avisos:** van en `renderNotice` de la 006 (`src/modules/notifications/domain/render.ts`), un
caso por cada `NoticeKind` que suma la 007, con "hoy" / "mañana" / "el jueves 18" de `relativeDay` (006) y la
persona a cargo resuelta por la 006 (`forName`). Esta spec no arma textos de avisos.

**`appointments/domain/whatsapp-nudge.ts`** (nuevo): solo los mensajes de WhatsApp que manda Colo (§6),
`whatsappNudgeText(purpose, datos, now)`. Llevan la fecha completa ("mañana jueves 3 de diciembre") porque el
cliente puede leer el WhatsApp más tarde.

## 4. Casos de uso (`appointments/application`)

**Acceso (`access.ts`, se mueve desde `use-cases.ts`)**: `customerOf`, `viewerOf`, `membersOf`, `ownActive`
pasan a un archivo propio para usarlos en `confirmation.ts` sin duplicarlos (`dryer`).

**`confirmation.ts`**

| Función | Quién | Qué hace | RF |
|---|---|---|---|
| `confirmAppointment(deps, actor, id, now)` | cliente o invitado dueño del turno (`ownActive`, sin exigir perfil completo) | `confirmCore` | RF-11 a RF-13, RF-15, RF-32 |
| `confirmByLink(deps, links, req, now)` | quien tiene el enlace (mismo `resolve` y límite por IP de la 005) | `confirmCore` con `actorUserId = null` | RF-30, RF-31 |
| `keepAppointment(deps, actor, id, now)` | barbero | `canDecideUnconfirmed` → `confirmed`, evento `kept` | RF-17, RF-19 |
| `releaseAppointment(deps, actor, id, now)` | barbero, **solo desde la agenda** (la notificación abre `/colo?dia=…&liberar=<id>`, RF-33) | `canDecideUnconfirmed` → `released`, evento `released`, aviso `appointment_released` al cliente; **no** borra el enlace (RF-31) | RF-18, RF-19, RF-33 |
| `whatsappNudge(deps, links, actor, id, purpose, now)` | barbero | Celular + texto (`barberNudge` decide si corresponde); reusa `contactFor` y `LinkIssuer.url` de la 005 | RF-6, RF-10 |

**Acciones directas de la notificación** (`src/server/notice-actions.ts` de la 006, registro `NOTICE_ACTIONS`):
la 007 registra `confirm` → `confirmAppointment` y `keep` → `keepAppointment`, con el `ActionContext` de la 006
(`{ action, userId, audience, appointmentId, now }`). Resultado: `OK` → `{ done: true, title, body, url }`
("Confirmaste tu turno de hoy a las 16:00." / "Mantuviste el turno de Juan de las 16:00."); `LATE`, `STARTED`,
`ALREADY_CONFIRMED` o cualquier error → `{ done: false, url }` (se abre la app, donde está "Voy igual"). `release`
no se registra: es una acción que abre la app (006 DA-3).

`confirmCore(tx, a, actorUserId, now)` (con la fila bloqueada):

```
s = tx.noticeSettings()
si dueAction(a, s, now) = "expire": expireCore(tx, a, now)          // caso 6: el vencimiento no depende del reloj
según confirmCheck(a, now):
  OK                → setStatusIf(id, reserved → confirmed); evento confirmed (cliente);
                      notify({ recipient: { to: "barber" }, kind: "appointment_confirmed", data, appointmentId: id,
                               dedupeKey: `appointment_confirmed:${id}:${eventId}` }, now)
  ALREADY_CONFIRMED → ok, sin cambios (RF-15)
  LATE              → si markLateConfirmed(id, now): evento late_confirmation;
                      notify({ to: "barber" }, "late_confirmation", actions now < start ? ["keep", "release"] : [],
                             expiresAt: start, dedupeKey: `late_confirmation:${id}:${lateConfirmedAt}`)
                      ok({ status: "unconfirmed" })                  // RF-13, caso 15
  TOO_EARLY         → err("TOO_EARLY") · STARTED → err("STARTED") · NOT_ACTIVE → err("NOT_FOUND")
```

`expireCore(tx, a, now)`: `setStatusIf(id, reserved → unconfirmed)`; evento `expired` (sistema);
`notify({ to: "barber" }, "appointment_unconfirmed", actions now < start ? ["keep", "release"] : [], expiresAt:
start, urgent: true, dedupeKey: `appointment_unconfirmed:${id}:${confirmationRequestedAt}`)` (RF-16, RF-19).

**`deadlines.ts`** — pasos que la 007 inserta en `TICK_STEPS` de la 006, antes de `deliverPendingStep`:

```
touchTick(now): system_status.last_tick_at = now                       // RF-29

processDueActions(deps, now, limit = 50):
  ids = transacción corta: tx.deadlineCandidates(now, limit)
        // activos reserved/confirmed con inicio entre now − 1 día y now + 2 días, sin las dos marcas completas
  para cada id (cada uno en su transacción; un error se registra con el id y se sigue: RNF-3):
    a = tx.lockForDeadline(id)            // select … for update skip locked; null → otra corrida lo tiene
    según dueAction(a, settings, now):
      remind               → si tx.markReminded(id, now): evento reminder_sent;
                             notify({ to: "customer", customerId, appointmentId: id }, "appointment_reminder",
                                    actions ["cancel"], dedupeKey `appointment_reminder:${id}:${slotSetAt}`)
      request_confirmation → si tx.markConfirmationRequested(id, now): evento;
                             notify(cliente, "confirmation_request", actions ["confirm", "cancel"],
                                    data.until = confirmationDeadline, expiresAt = confirmationDeadline, urgent,
                                    dedupeKey `confirmation_request:${id}:${confirmationRequestedAt}`)
      expire               → expireCore
  devolver contadores (sin datos personales)

runDailyJobs(deps, now):
  día = dailyJobDay(now, settings.dailySummaryMinute)
  si día y tx.claimRun("daily_summary", día):           // insert … on conflict do nothing
      r = tx.daySummary(día); si r.count > 0: notify({ to: "barber" }, "daily_summary", r, dedupeKey `daily_summary:${día}`)  // RF-24, RF-25, D7-12
  día = dailyJobDay(now, settings.reminderMinute)
  si día y tx.claimRun("unreachable_tomorrow", día):
      n = tx.unreachableCount(addDays(día, 1)); si n > 0: notify({ to: "barber" }, "unreachable_tomorrow", n, dedupeKey `unreachable_tomorrow:${día}`)  // RF-5
```

Orden en `TICK_STEPS`: `touchTick` → `processDueActions` → `runDailyJobs` → (008: `expirePendingApprovals`) →
`deliverPendingStep` (006).

Destinatario (RF-32): lo resuelve el `RecipientDirectory` de la 006 a partir de `{ to: "customer", customerId,
appointmentId }`. La 007 no tiene `recipientOf` propio. Si la 006 responde `no_recipient` (cliente sin app), el
turno cambia igual.

`daySummary` y `unreachableCount` cuentan "sin avisos" con la misma consulta que `reachableCustomers` de la 006
(D7-21); no se duplica la lógica.

**Cambios en lo existente**
- `insert` guarda `slot_set_at = bookedAt`; `move(id, period, status, reschedules, at)` además pone
  `slot_set_at = at` y limpia `reminder_sent_at`, `confirmation_requested_at` y `late_confirmed_at` (RF-21).
- `cancelCore`, `rescheduleCore`, `cancelByBarber`, `rescheduleByBarber` aceptan `unconfirmed` (RF-22).
- `getMyAppointments` y `openLink` devuelven `confirmView`; `openLink` muestra el turno Liberado con su aviso
  hasta el fin, como el cancelado por Colo (RF-31); `unseenBarberNotice` suma el tipo `released` (texto fijo)
  para que el cliente lo vea en `/turnos`.
- `getDayAgenda` incluye `unconfirmed`, y por turno `canDecide` y `nudge` (con `reachable` de la 006); además
  `tickStale`.

**Puertos (`ports.ts`)**: `Appointment` suma `slotSetAt`, `reminderSentAt`, `confirmationRequestedAt`,
`lateConfirmedAt`. `AppointmentsTx` suma `noticeSettings`, `deadlineCandidates`, `lockForDeadline`,
`markReminded`, `markConfirmationRequested`, `markLateConfirmed`, `setStatusIf(id, from, to): boolean`,
`claimRun`, `daySummary`, `unreachableCount`, `lastTickAt`, `touchTick` y **`notify: Notifier["notify"]`** (tipo
importado de `@/modules/notifications`; lo conecta `src/server/appointments.ts` con `notifierFor(tx)`, misma
transacción, y llama a `deliverSoon()` después del commit).

**Ajustes**: `getNoticeSettings` / `saveNoticeSettings(actor, { reminderMinute, dailySummaryMinute }, now)` en
`src/server/settings.ts`, con la misma transacción que bloquea la fila de `schedule_settings` y la misma
auditoría (`area = 'avisos'`) que los ajustes de la 003.

## 5. Reloj

- **Ruta, secreto, tarea de Supabase Cron y Vault:** de la 006 (T5 y T10). La 007 no los toca.
- **Pasos de la 007:** `touchTick`, `processDueActions`, `runDailyJobs` en `src/server/tick.ts` (§4). Comparten el
  presupuesto de ~8 s del reloj: lo que no entra queda para el minuto siguiente (todo se decide por "ya pasó").
- **Costo** (RNF-2): los pasos corren dentro de la misma llamada por minuto de la 006; no suman invocaciones.
- **Cómo se prueba:** la lógica con fechas fijas (dominio y casos de uso en memoria); los pasos con `runTick` y
  dependencias en memoria; en local, `curl -X POST -H "x-cron-secret: …" http://localhost:3000/api/cron/tick`
  (e2e); en producción, `cron.job_run_details` y un turno de prueba (T9).

## 6. Textos propuestos (D7-17; los aprueba Gonzalo en la validación)

Turno de ejemplo: Juan, Corte, jueves 3 de diciembre a las 16:00, $18.000. Los avisos se escriben en
`renderNotice` de la 006 con `relativeDay` ("hoy", "mañana", "el jueves 3").

| Aviso (`NoticeKind`) | Para | Título · cuerpo | Acciones |
|---|---|---|---|
| `appointment_reminder` | cliente | "Mañana tenés turno" · "Corte, mañana a las 16:00. Precio: $18.000. Si no podés venir, cancelalo desde acá." (persona a cargo: "Mañana Tomi tiene turno") | Cancelar turno (abre la app) |
| `confirmation_request` | cliente | "¿Confirmás tu turno de hoy a las 16:00?" · "Corte con Colo. Tenés hasta las 15:30 para confirmar." (persona a cargo: "¿Confirmás el turno de Tomi de hoy a las 16:00?") | Confirmar (directa) · Cancelar turno (abre la app) |
| `appointment_released` | cliente | "Colo liberó tu turno de hoy a las 16:00" · "No lo confirmaste a tiempo. Si querés, elegí otro horario." | Sin botones; tocarlo abre `/reservar` |
| `appointment_confirmed` | Colo | "Juan confirmó las 16:00" · "Corte." | — |
| `appointment_unconfirmed` | Colo | "Juan no confirmó las 16:00" · "Corte. ¿Lo mantenés o liberás el horario?" | Mantener (directa) · Liberar (abre la agenda); sin acciones si ya empezó |
| `late_confirmation` | Colo | "Juan confirmó tarde las 16:00" · "Dice que va igual. ¿Lo mantenés?" | Mantener (directa) · Liberar (abre la agenda) |
| `daily_summary` | Colo | "Hoy tenés 7 turnos" · "El primero a las 10:00. 2 son de clientes sin avisos." | Abre la agenda de hoy |
| `unreachable_tomorrow` | Colo | "Mañana tenés 2 turnos de clientes sin avisos" · "Mandales el recordatorio por WhatsApp." | Abre la agenda de mañana |

WhatsApp que manda Colo (`wa.me`, I-13; `whatsapp-nudge.ts`):
- **Recordar:** "Hola Juan! Te recuerdo tu turno con Colo: Corte, mañana jueves 3 de diciembre a las 16:00.
  Precio: $18.000.\nSi no podés venir, cancelalo desde acá: https://…/t#…" (con cuenta: "…cancelalo desde la app.")
- **Pedir confirmación:** "Hola Juan! ¿Confirmás tu turno de hoy a las 16:00 con Colo?\nConfirmalo o
  cancelalo desde acá: https://…/t#…" (con cuenta: "Confirmalo en la app.")

## 7. Interfaz (primero en 360 px; `DESIGN.md`)

| Dónde | Qué | Estados | RF |
|---|---|---|---|
| `/turnos` (Inicio), tarjeta "Tu turno" | Chip de estado (Reservado, Confirmado, Sin confirmar); antes de la ventana "Te pedimos que confirmes a las 15:00"; en la ventana, **"Confirmar"** (botón rojo, el único de la pantalla) con "hasta las 15:30"; SinConfirmar: "Colo decide si lo mantiene" + "Voy igual" (secundario); aviso "Colo liberó tu turno…" como los avisos de la 004. `?cancelar=<id>` ya lo deja la 006 | cargando del botón (`useLinkStatus` / pendiente de la acción), error "El turno cambió, actualizamos la pantalla" | RF-11 a RF-15, RF-18 |
| `/t` (enlace, `src/app/t/`, ya existe por la 005) | Lo mismo que la tarjeta, sin sesión; Liberado con su aviso hasta el fin | "Este enlace ya no es válido" igual que en la 005 | RF-30, RF-31 |
| `/colo` (agenda, ya tiene "Cargar turno" de la 005) | Chip de estado en cada turno (I-04); en SinConfirmar que no empezó, "Mantener" y "Liberar" (Liberar pide confirmación en pantalla); `?liberar=<id>` abre esa confirmación (lo usa la notificación, RF-33); "Recordar por WhatsApp" o "Pedir confirmación por WhatsApp" según `nudge`; la marca "Recibe avisos" / "Sin avisos" es la de la 006 (no se agrega "Sin app", D7-21); franja ámbar "Los avisos automáticos están detenidos" si `tickStale` | vacío (sin turnos), error | RF-6, RF-10, RF-17 a RF-20, RF-29, RF-33 |
| `/colo/ajustes` → sección **Avisos** | Dos selectores de hora (pasos de 15 min): "Recordatorio del día anterior" y "Resumen del día"; misma barra de guardar de la 003 | error de validación, guardado | RF-26 |

## 8. Tests (Vitest; `npm test` corre también `test:tz` en UTC y Asia/Tokyo)

- **Dominio** (`deadlines.test.ts`, `policy.test.ts`, `whatsapp-nudge.test.ts` y los casos nuevos de
  `render.test.ts` de la 006): casos 1 a 10, 18 a 23 y 27 con instantes fijos; bordes exactos (pedido a las
  15:00:00, vencimiento a las 15:30:00, reserva a las 20:00:00, recordatorio a las 23:59 y a las 00:00, turno a
  las 23:30 y 00:00, turno del 1.º del mes con recordatorio el último día del mes anterior); `canTransition`
  contra la tabla de la spec; textos con "hoy" / "mañana" y persona a cargo. Mutator sin sobrevivientes en
  `deadlines.ts`.
- **Casos de uso en memoria** (`confirmation.test.ts`, `deadlines.test.ts` con el doble del `Notifier` de la
  006): casos 6, 11 a 17, 24 a 26, 28, 32; autorización (un cliente no mantiene ni libera; un cliente no confirma
  el turno de otra cuenta; un invitado solo el de su dispositivo); un error en un turno no frena los demás;
  `dedupeKey` derivada del hecho (dos corridas → un aviso); handlers `confirm` y `keep` (una vez; tarde o
  empezado → `{ done: false }`); `release` no tiene handler.
- **Integración** (base local): exclusión con `unconfirmed` (no se puede reservar encima) y `released` (sí);
  dos `processDueActions` a la vez → un solo evento y un solo aviso (caso 11); `claimRun` dos veces → una;
  `check` del motivo y del actor sistema; columnas nuevas de `schedule_settings` con su `check`; `move` limpia
  las marcas.
- **Componentes**: tarjeta de turno en cada `confirmView`; agenda con Mantener/Liberar, `?liberar=` y botones de
  WhatsApp; sección Avisos. Capturas en 360 px.
- **e2e** `tests/e2e/confirmacion.py` (local): turnos creados por Colo con horarios cercanos; el reloj se
  llama a mano con `curl` y el secreto local (`x-cron-secret`); para el vencimiento, un ayudante SQL corre 31 min
  hacia atrás `confirmation_requested_at` del turno de prueba. Deja todo cancelado.

## 9. Decisiones técnicas

| Decisión | Alternativa descartada |
|---|---|
| Pasos en el reloj de la 006 (`TICK_STEPS`) | Ruta y tarea de cron propias de la 007 (versión anterior de este plan): dos llamadas por minuto y dos secretos |
| La lógica de "qué corresponde ahora" en TypeScript puro (`dueAction`) | Hacer las transiciones en SQL dentro del job de pg_cron: rompe el principio 3 de la constitución y duplica las reglas |
| Marcas en el turno + `update … where marca is null` + `for update skip locked` | Un registro de tareas programadas por turno: más tablas para lo mismo |
| Una transacción por turno en el reloj | Una transacción para todo el lote: un error frenaría todo (RNF-3) y con una conexión bloquea la app |
| `notify` de la 006 dentro de la transacción del cambio (`notifierFor(tx)`) | Avisar después del commit: si el proceso se corta, el aviso se pierde |
| Textos de avisos en `renderNotice` de la 006; solo WhatsApp en la 007 | `messages.ts` propio con los textos de avisos (versión anterior): dos lugares para el mismo tipo de texto |
| El vencimiento también lo aplica `confirmCore` si el reloj está atrasado | Depender solo del reloj: confirmar a las 15:30:20 contaría como a tiempo según cuándo corrió el reloj |
| Transiciones válidas en el dominio (`canTransition`) + `setStatusIf` con el estado anterior | Trigger de transiciones en la base (diseño §3.3): la 004 no lo tiene y agregarlo ahora es más superficie |
| Horas en dos columnas nuevas de `schedule_settings` (D7-20) | Tabla `appointment_policy` (diseño `02-base-de-datos.md` §3.3) o `notification_settings` (diseño de la 006): una fila de ajustes más, con su propio bloqueo y su propia auditoría |
| Liberar no borra el enlace (muestra "liberado" hasta el fin) | Borrarlo: el cliente sin app vería "ya no es válido" sin entender por qué |
| Liberar desde la notificación abre `/colo?…&liberar=<id>` (RF-33) | Liberar con un toque (versión anterior de D7-08) |

## 10. Cobertura

| RF | Dónde |
|---|---|
| RF-1 | §2 enums y `check`, §3 `canTransition`, eventos en cada caso de uso |
| RF-2 a RF-4 | `dueAction` (`remind`), `processDueActions`, destinatario de la 006 |
| RF-5, RF-6 | `runDailyJobs` (`unreachable_tomorrow`), `barberNudge`, `whatsappNudge`, agenda |
| RF-7 a RF-9 | `dueAction` (`request_confirmation`), `confirmationDeadline` |
| RF-10 | `barberNudge` (`confirm`), agenda |
| RF-11 a RF-15 | `confirmCheck`, `confirmCore`, `/turnos`, handler `confirm` |
| RF-16, RF-19 | `dueAction` (`expire`), `expireCore`, `canDecideUnconfirmed` |
| RF-17, RF-18, RF-20 | `keepAppointment`, `releaseAppointment`, handler `keep`, agenda, `unseenBarberNotice` |
| RF-21, RF-22 | `move` con marcas, `cancelCore` / `rescheduleCore` con `unconfirmed` |
| RF-23 | Tests existentes de la 001 y la 004 + `dueAction` sin acciones para un Confirmado nuevo |
| RF-24, RF-25 | `dailyJobDay`, `claimRun`, `runDailyJobs` |
| RF-26 | columnas de `schedule_settings`, `saveNoticeSettings`, sección Avisos |
| RF-27, RF-28 | pasos en `TICK_STEPS`, `skip locked`, `claimRun`; ruta y secreto de la 006 |
| RF-29 | `system_status`, `touchTick`, `tickIsStale`, agenda |
| RF-30, RF-31 | `confirmByLink`, `openLink` con `confirmView` y liberado, `/t` |
| RF-32 | `RecipientDirectory` de la 006, textos con persona a cargo |
| RF-33 | `ACTION_MODE` de la 006, handlers `confirm`/`keep`, `/colo?liberar=` |
| RNF-1 | T9 (producción) · RNF-2 §5 costo · RNF-3 una transacción por turno + `notifierFor(tx)` · RNF-4 §8 · RNF-5 textos y respuesta del reloj · RNF-6 reloj y acciones de la 006 · RNF-7 §7 |

## 11. Riesgos

- **Avisos a Colo** (D7-09, D7-13): pueden ser muchos. Conviene una semana de prueba con Colo antes de publicar.
- **Reloj caído:** nada se pierde (todo se decide por "ya pasó"), pero los avisos llegan tarde; RF-29 lo hace visible.
- **Presupuesto del reloj compartido** con la 006 y la 008: ver riesgo 6 del plan de la 006.
