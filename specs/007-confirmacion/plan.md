# Plan — Spec 007: Recordatorio, confirmación y resumen diario

Estado: borrador (2026-12-14) · Spec: [`spec.md`](spec.md)

> La skill `sdd` pide la spec aprobada antes del plan. Gonzalo pidió las tres piezas juntas y delegó las
> dudas de negocio: este plan parte de la spec en borrador y de sus decisiones asumidas (D7-01 a D7-17).
> Si Gonzalo cambia alguna, se corrige primero la spec y después este plan.

## 0. Resumen

El reloj (Supabase Cron, cada minuto) llama a una ruta del servidor con un secreto. La ruta corre un caso de
uso de Turnos que, para cada turno, pregunta a una **función pura** qué corresponde ahora (recordatorio,
pedido de confirmación o vencimiento) y lo aplica **una sola vez** (marca en el turno + `skip locked`). Los
avisos se entregan con el `Notifier` de la 006, **dentro de la misma transacción** que el cambio. Se suman
dos estados (`unconfirmed` = SinConfirmar, `released` = Liberado), las acciones Confirmar / Mantener /
Liberar (app, notificación y enlace), los avisos de día fijo (resumen 08:00 y "clientes sin app" 20:00) y
los botones de WhatsApp para Colo (I-13).

## 1. Dependencias

### 1.1 De la spec 006 (la escribe otro planner en paralelo; nombres a confirmar)

| # | Qué necesita la 007 | Por qué | Si la 006 no lo ofrece |
|---|---|---|---|
| N-1 | `notify(destinatario, tipo, datos, acciones)` que se pueda llamar **dentro de la transacción del que avisa** (con el mismo `tx` de Kysely): guarda el aviso en la bandeja y el push sale **después del commit** (por `after()` o por el paso de entrega del reloj). | El pool tiene **una sola conexión** (MEMORY.md): si `notify` abre otra transacción adentro, se traba. Además, así el aviso existe si y solo si el cambio se guardó (outbox, ADR-05, RNF-10). | Llamar a `notify` después del commit, con clave de deduplicación. Riesgo aceptado: si el proceso se corta entre el commit y el aviso, el aviso se pierde (el turno queda bien). |
| N-2 | Destinatario: un usuario (`auth.users.id`: titular o dispositivo del invitado) o **"el barbero"** (la 006 resuelve la cuenta: Colo real o Colo demo, D-11). | La 007 no sabe quién es Colo. | — |
| N-3 | Datos: título, cuerpo, URL que abre al tocar, **vencimiento** (TTL: el pedido vence con la ventana), urgencia (alta para pedido y vencimiento) y **clave de deduplicación**. | Idempotencia (`confirmation_request:<turno>:<momento>`), diseño backend §7. | Si la 006 arma los textos por `tipo`, los textos de §6 se mudan a la 006. |
| N-4 | Acciones con modo **directo** (Confirmar, Mantener, Liberar: el service worker llama a una ruta autenticada) o **abrir URL** (Cancelar, Reservar). La ruta de la 006 resuelve el actor (sesión o token de acción, diseño §7.3) y llama a `handleAppointmentAction(action, appointmentId, actor, now)` de la 007. | RF-11, RF-14, RF-17, RF-18; RNF-12. | Si no hay acciones directas, todas abren la pantalla del turno (Confirmar queda a dos toques). |
| N-5 | La bandeja de la app muestra estos avisos (RF-34 del análisis). | RNF-10. | — |
| N-6 | **Una sola ruta del reloj** (`POST /api/cron/tick`). La crea la 007 (T5); si la 006 necesita reintentar envíos, suma su paso (`deliverPending`) ahí. Si la 006 la crea primero, la 007 suma sus pasos. | Un solo cron por minuto (costo, RNF-11). | — |
| N-7 | Los avisos de reserva, cancelación y reprogramación entre cliente y Colo (RF-09, RF-12, RF-13 del análisis) los arma la 006 (o una spec posterior). | Fuera de esta spec. | Quedan sin aviso, como hoy. |

### 1.2 De la spec 005

Las tareas T7 a T10 de la 005 (agenda "Cargar turno", página `/t`, vinculación, producción) tienen que estar
hechas antes de T6 y T7 de esta spec, que amplían esas pantallas. Las tareas T1 a T4 no dependen de eso.

## 2. Esquema

Tres migraciones. La primera va sola porque Postgres no deja **usar** un valor nuevo de un `enum` en la misma
transacción que lo agrega, y la CLI de Supabase corre cada archivo en una transacción (*a verificar con
`db reset`; si no hiciera falta, separarlas igual no molesta*).

**`20261214100000_confirmation_states.sql`**

| Cambio | RF |
|---|---|
| `appointment_status` + `'unconfirmed'`, `'released'` | RF-1, RF-16, RF-18 |
| `appointment_event_kind` + `'reminder_sent'`, `'confirmation_requested'`, `'confirmed'`, `'expired'`, `'late_confirmation'`, `'kept'`, `'released'` | RF-1 (RNF-13) |
| `actor_kind` + `'system'` | RF-1 |

**`20261214100100_confirmation.sql`**

| Cambio | Por qué | RF |
|---|---|---|
| `appointments.slot_set_at timestamptz` (relleno: último `rescheduled` o `booked_at`; después `not null`) | Momento de referencia de RN-29 (D7-11) | RF-2, RF-3, RF-21 |
| `appointments.reminder_sent_at`, `confirmation_requested_at`, `late_confirmed_at` (`timestamptz`, null) | Idempotencia: cada acción se aplica con `update … where <columna> is null` | RF-7, RF-13, RF-27 |
| Reemplazar `appointments_no_overlap`: `where (status in ('reserved','confirmed','unconfirmed'))` | SinConfirmar ocupa el horario (RNF-05) | RF-1 |
| Índice parcial `appointments_due_idx on (lower(period)) where status in ('reserved','confirmed')` | Candidatos del reloj sin recorrer la tabla | RF-27 |
| `appointment_events`: el `check` del motivo pasa a `actor <> 'barber' or kind not in ('cancelled','rescheduled') or reason is not null`; nuevo `check (actor <> 'system' or actor_user_id is null)` | Mantener y Liberar no llevan motivo; el sistema no tiene usuario | RF-1, RF-17, RF-18 |
| Tabla `appointment_policy` (1 fila, `id = 1`): `reminder_minute` (1200) y `daily_summary_minute` (480), `smallint`, `check (x between 0 and 1425 and x % 15 = 0)`, `updated_at` | Horas configurables (D7-14). Nombre del diseño, `02-base-de-datos.md` §3.3 | RF-24, RF-26 |
| `settings_changes.area`: se suma `'avisos'` al `check` | Auditoría de Ajustes (003) | RF-26 |
| Tabla `scheduled_runs` (`job text check in ('daily_summary','whatsapp_reminders')`, `day date`, `ran_at`, PK `(job, day)`) + pg_cron diario que borra lo de más de 30 días | Una vez por día aunque el reloj corra dos veces | RF-5, RF-24, RF-25, RF-27 |
| Tabla `system_status` (1 fila): `last_tick_at timestamptz` | Salud del reloj (diseño backend §6) | RF-29 |
| RLS con la política única `app_server_all` en las tablas nuevas; grants: `select, update` en `appointment_policy` y `system_status`; `select, insert` en `scheduled_runs` | Mínimo, sin `delete` | — |

**`20261214100200_tick_cron.sql`** (en T5)

- `create extension if not exists pg_net with schema extensions` (*a verificar que esté disponible en el plan gratuito; según la documentación de Supabase, sí*).
- `cron.schedule('reloj-turnos', '* * * * *', $$ … $$)` con el SQL **en línea** (corre como dueño, sin
  función `security definer`): lee `tick_url` y `cron_secret` de `vault.decrypted_secrets` y, **solo si los dos
  existen**, hace `net.http_post(url, headers {Authorization: Bearer <secreto>}, body '{}', timeout 10 s)`. En
  local no hay secretos en Vault, así que el job no hace nada.
- Limpieza de `net._http_response`: *a verificar si pg_net ya las borra solo (tiene un TTL propio); si no,
  sumar el borrado al pg_cron diario.*

**Código que asume "activo = reserved o confirmed" y hay que ampliar** (T2): `policy.ts` (`ActiveStatus`,
`ACTIVE_STATUSES`), `appointments-store.ts` (`ACTIVE`), `link.ts` (`linkIsValid`), `use-cases.ts` y
`manual.ts` (`isActive`), `memory-deps.ts`, `customers-store.ts` (dos consultas), `src/app/colo/agenda-data.ts`,
`AgendaDay.tsx`, `src/app/turnos/turno-view.ts`. `StatusMark` ya tiene `unconfirmed`; se suma `released`
("Liberado", gris neutro). Un test de arquitectura nuevo busca el literal `"reserved", "confirmed"` fuera de
`policy.ts` para que no vuelva a quedar uno suelto.

## 3. Dominio (funciones puras, "ahora" como parámetro)

**`appointments/domain/policy.ts`** (se amplía)

```ts
export type ActiveStatus = "reserved" | "confirmed" | "unconfirmed";
export type AppointmentStatus = ActiveStatus | "cancelled" | "cancelled_late" | "released"; // la 008 suma los suyos
export const ACTIVE_STATUSES: readonly ActiveStatus[];
/** Para la 008 (D7-03): desde qué estados se marca Asistió o Faltó, siempre desde el inicio. */
export const MARKABLE_STATUSES: readonly ActiveStatus[] = ["confirmed", "unconfirmed", "reserved"];
export function canMark(a: { status: AppointmentStatus; start: Date; confirmationRequestedAt: Date | null }, now: Date): boolean;
export function canTransition(from: AppointmentStatus, to: AppointmentStatus): boolean; // tabla de la spec (RF-1)
```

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
export function barberNudge(a: DeadlineState & { withoutApp: boolean; hasPhone: boolean }, now: Date): Nudge; // RF-6, RF-10
export function dailyJobDay(now: Date, minute: MinuteOfDay): LocalDate | null;  // hoy, si ya pasó esa hora local
export function tickIsStale(lastTickAt: Date | null, now: Date): boolean;
export function validateNoticeMinute(m: number): Result<MinuteOfDay, "NOTICE_MINUTE">; // 0..1425, múltiplo de 15
```

Algoritmo de `dueAction` (el centro de los tests):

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

**`appointments/domain/messages.ts`** (nuevo): textos de §6 como funciones puras
(`noticeText(kind, datos, now)` y `whatsappNudgeText(purpose, datos, now)`), con "hoy" / "mañana" calculados
con `now` en hora local y mayúscula solo al inicio.

## 4. Casos de uso (`appointments/application`)

**Acceso (`access.ts`, se mueve desde `use-cases.ts`)**: `customerOf`, `viewerOf`, `membersOf`, `ownActive`
pasan a un archivo propio para usarlos en `confirmation.ts` sin duplicarlos (`dryer`).

**`confirmation.ts`**

| Función | Quién | Qué hace | RF |
|---|---|---|---|
| `confirmAppointment(deps, actor, id, now)` | cliente o invitado dueño del turno (`ownActive`, sin exigir perfil completo) | `confirmCore` | RF-11 a RF-13, RF-15, RF-32 |
| `confirmByLink(deps, links, req, now)` | quien tiene el enlace (mismo `resolve` y límite por IP de la 005) | `confirmCore` con `actorUserId = null` | RF-30, RF-31 |
| `keepAppointment(deps, actor, id, now)` | barbero | `canDecideUnconfirmed` → `confirmed`, evento `kept` | RF-17, RF-19 |
| `releaseAppointment(deps, actor, id, now)` | barbero | `canDecideUnconfirmed` → `released`, evento `released`, aviso al cliente; **no** borra el enlace (RF-31) | RF-18, RF-19 |
| `whatsappNudge(deps, links, actor, id, purpose, now)` | barbero | Celular + texto (`barberNudge` decide si corresponde); reusa `contactFor` y `LinkIssuer.url` de la 005 | RF-6, RF-10 |
| `handleAppointmentAction(deps, action, id, actor, now)` | lo llama la ruta de acciones de la 006 | `confirm` / `keep` / `release` → las de arriba (N-4) | RF-11, RF-17, RF-18 |

`confirmCore(tx, a, actorUserId, now)` (con la fila bloqueada):

```
s = tx.noticeSettings()
si dueAction(a, s, now) = "expire": expireCore(tx, a, now)          // caso 6: el vencimiento no depende del reloj
según confirmCheck(a, now):
  OK                → setStatusIf(id, reserved → confirmed); evento confirmed (cliente); notify(barbero, "confirmed")
  ALREADY_CONFIRMED → ok, sin cambios (RF-15)
  LATE              → si markLateConfirmed(id, now): evento late_confirmation; notify(barbero, "late_confirm", acciones si now < start)
                      ok({ status: "unconfirmed" })                  // RF-13, caso 15
  TOO_EARLY         → err("TOO_EARLY") · STARTED → err("STARTED") · NOT_ACTIVE → err("NOT_FOUND")
```

`expireCore(tx, a, now)`: `setStatusIf(id, reserved → unconfirmed)`; evento `expired` (sistema);
`notify(barbero, "unconfirmed", acciones Mantener/Liberar solo si now < start)` (RF-16, RF-19).

**`deadlines.ts`**

```
processDeadlines(deps, now, limit = 50):
  ids = transacción corta: tx.deadlineCandidates(now, limit)
        // activos reserved/confirmed con inicio entre now − 1 día y now + 2 días, sin las dos marcas completas
  para cada id (cada uno en su transacción; un error se registra con el id y se sigue: RNF-3):
    a = tx.lockForDeadline(id)            // select … for update skip locked; null → otra corrida lo tiene
    según dueAction(a, settings, now):
      remind               → si tx.markReminded(id, now): evento reminder_sent; notify(destinatario, "reminder")
      request_confirmation → si tx.markConfirmationRequested(id, now): evento; notify(destinatario, "confirmation_request", vence = confirmationDeadline)
      expire               → expireCore
  devolver contadores (sin datos personales)

runDailyJobs(deps, now):
  día = dailyJobDay(now, settings.dailySummaryMinute)
  si día y tx.claimRun("daily_summary", día):           // insert … on conflict do nothing
      r = tx.daySummary(día); si r.count > 0: notify(barbero, "daily_summary", r)      // RF-24, RF-25, D7-12
  día = dailyJobDay(now, settings.reminderMinute)
  si día y tx.claimRun("whatsapp_reminders", día):
      n = tx.withoutAppCount(addDays(día, 1)); si n > 0: notify(barbero, "whatsapp_reminders", n)  // RF-5
```

Destinatario (`tx.recipientOf(appointmentId)`, RF-32): titular → su usuario; persona a cargo → usuario del
titular + nombre de la persona; invitado que reservó solo → el dispositivo del evento `booked`; cliente sin
app (cargado por Colo) → nadie (solo enlace).

**Cambios en lo existente**
- `insert` guarda `slot_set_at = bookedAt`; `move(id, period, status, reschedules, at)` además pone
  `slot_set_at = at` y limpia `reminder_sent_at`, `confirmation_requested_at` y `late_confirmed_at` (RF-21).
- `cancelCore`, `rescheduleCore`, `cancelByBarber`, `rescheduleByBarber` aceptan `unconfirmed` (RF-22).
- `getMyAppointments` y `openLink` devuelven `confirmView`; `openLink` muestra el turno Liberado con su aviso
  hasta el fin, como el cancelado por Colo (RF-31); `unseenBarberNotice` suma el tipo `released` (texto fijo)
  para que el cliente lo vea en `/turnos`.
- `getDayAgenda` incluye `unconfirmed`, y por turno `canDecide`, `nudge` y `withoutApp`; además `tickStale`.

**Puertos (`ports.ts`)**: `Appointment` suma `slotSetAt`, `reminderSentAt`, `confirmationRequestedAt`,
`lateConfirmedAt`. `AppointmentsTx` suma `noticeSettings`, `deadlineCandidates`, `lockForDeadline`,
`markReminded`, `markConfirmationRequested`, `markLateConfirmed`, `setStatusIf(id, from, to): boolean`,
`recipientOf`, `claimRun`, `daySummary`, `withoutAppCount`, `lastTickAt`, `touchTick` y
**`notify(n: AppointmentNotice)`**: el puerto de Turnos hacia la 006. Lo implementa `src/server` con el mismo
`tx` (N-1), así Turnos no conoce a Notificaciones (`dominio.md` §1).

**Ajustes**: `getNoticeSettings` / `saveNoticeSettings(actor, { reminderMinute, dailySummaryMinute }, now)` en
`src/server/settings.ts`, con la misma transacción y auditoría (`area = 'avisos'`) que los ajustes de la 003.

## 5. Reloj

- **Ruta** `src/app/api/cron/tick/route.ts`: solo `POST`; `Authorization: Bearer <CRON_SECRET>` comparado
  en tiempo constante (`timingSafeEqual` sobre dos HMAC de igual largo); si no, 401 sin cuerpo. Llama a
  `runTick(new Date())` de `src/server/tick.ts`: `touchTick` → `processDeadlines` → `runDailyJobs` → (paso de
  la 006, N-6). Presupuesto de ~8 s: lo que no entra queda para el minuto siguiente. Responde `{ ok, counts }`
  sin datos personales. Antes de escribirla, leer la guía de Route Handlers en `node_modules/next/dist/docs/`
  (Next 16) y excluir `/api/cron` del `proxy.ts` (no hay sesión que refrescar).
- **Variable** `CRON_SECRET` (32+ caracteres, solo servidor) en `cronEnv()` aparte, como `linkEnv()`: si
  falta, solo falla el reloj.
- **Supabase Cron** cada minuto con `pg_net` (§2). El secreto y la URL viven en Vault, no en el repo.
- **Costo** (RNF-2): 60 × 24 = 1.440 llamadas por día, unas 43.200 por mes (cuenta exacta; *el límite gratuito
  de invocaciones del hosting actual no lo sé con certeza: verificarlo en el panel de Vercel*).
- **Cómo se prueba:** la lógica con fechas fijas (dominio y casos de uso en memoria); la ruta con un test que
  pide sin secreto, con secreto mal y bien; en local, `curl -X POST -H "Authorization: Bearer …"` (e2e); en
  producción, `cron.job_run_details` y un turno de prueba (T10).

## 6. Textos propuestos (D7-17; los aprueba Gonzalo en la validación)

Turno de ejemplo: Juan, Corte, jueves 3 de diciembre a las 16:00, $18.000.

| Aviso | Para | Título · cuerpo | Acciones |
|---|---|---|---|
| Recordatorio | cliente | "Mañana tenés turno" · "Corte, mañana jueves 3 de diciembre a las 16:00. Precio: $18.000. Si no podés venir, cancelalo desde acá." (persona a cargo: "Mañana Tomi tiene turno") | Cancelar (abre) |
| Pedido | cliente | "¿Confirmás tu turno de hoy a las 16:00?" · "Corte con Colo. Tenés hasta las 15:30 para confirmar." (persona a cargo: "¿Confirmás el turno de Tomi de hoy a las 16:00?") | Confirmar (directo) · Cancelar (abre) |
| Liberado | cliente | "Colo liberó tu turno de hoy a las 16:00" · "No lo confirmaste a tiempo. Si querés, elegí otro horario." | Reservar (abre `/reservar`) |
| Confirmó | Colo | "Juan confirmó las 16:00" · "Corte." | — |
| Sin confirmar | Colo | "Juan no confirmó las 16:00" · "Corte. ¿Lo mantenés o liberás el horario?" | Mantener · Liberar (directos; sin acciones si ya empezó) |
| Confirmó tarde | Colo | "Juan confirmó tarde las 16:00" · "Dice que va igual. ¿Lo mantenés?" | Mantener · Liberar |
| Resumen | Colo | "Hoy tenés 7 turnos" · "El primero a las 10:00. 2 son de clientes sin app." | Abre la agenda de hoy |
| Clientes sin app | Colo | "Mañana tenés 2 turnos de clientes sin app" · "Mandales el recordatorio por WhatsApp." | Abre la agenda de mañana |

WhatsApp que manda Colo (`wa.me`, I-13):
- **Recordar:** "Hola Juan! Te recuerdo tu turno con Colo: Corte, mañana jueves 3 de diciembre a las 16:00.
  Precio: $18.000.\nSi no podés venir, cancelalo desde acá: https://…/t#…" (con cuenta: "…cancelalo desde la app.")
- **Pedir confirmación:** "Hola Juan! ¿Confirmás tu turno de hoy a las 16:00 con Colo?\nConfirmalo o
  cancelalo desde acá: https://…/t#…" (con cuenta: "Confirmalo en la app.")

## 7. Interfaz (primero en 360 px; `DESIGN.md`)

| Dónde | Qué | Estados | RF |
|---|---|---|---|
| `/turnos` (Inicio), tarjeta "Tu turno" | Chip de estado (Reservado, Confirmado, Sin confirmar); antes de la ventana "Te pedimos que confirmes a las 15:00"; en la ventana, **"Confirmar"** (botón rojo, el único de la pantalla) con "hasta las 15:30"; SinConfirmar: "Colo decide si lo mantiene" + "Voy igual" (secundario); aviso "Colo liberó tu turno…" como los avisos de la 004. `?cancelar=<id>` abre la cancelación (RF-14) | cargando del botón (`useLinkStatus` / pendiente de la acción), error "El turno cambió, actualizamos la pantalla" | RF-11 a RF-15, RF-18 |
| `/t` (enlace) | Lo mismo que la tarjeta, sin sesión; Liberado con su aviso hasta el fin | "Este enlace ya no es válido" igual que en la 005 | RF-30, RF-31 |
| `/colo` (agenda) | Chip de estado en cada turno (I-04); en SinConfirmar que no empezó, "Mantener" y "Liberar" (Liberar pide confirmación en pantalla); "Recordar por WhatsApp" o "Pedir confirmación por WhatsApp" según `nudge`; marca "Sin app"; franja ámbar "Los avisos automáticos están detenidos" si `tickStale` | vacío (sin turnos), error | RF-6, RF-10, RF-17 a RF-20, RF-29 |
| `/colo/ajustes` → sección **Avisos** | Dos selectores de hora (pasos de 15 min): "Recordatorio del día anterior" y "Resumen del día"; misma barra de guardar de la 003 | error de validación, guardado | RF-26 |

## 8. Tests (Vitest; `npm test` corre también `test:tz` en UTC y Asia/Tokyo)

- **Dominio** (`deadlines.test.ts`, `policy.test.ts`, `messages.test.ts`): casos 1 a 10, 18 a 23 y 27 con
  instantes fijos; bordes exactos (pedido a las 15:00:00, vencimiento a las 15:30:00, reserva a las
  20:00:00, recordatorio a las 23:59 y a las 00:00, turno a las 23:30 y 00:00, turno del 1.º del mes con
  recordatorio el último día del mes anterior); `canTransition` contra la tabla de la spec; `canMark` (D7-03);
  textos con "hoy" / "mañana" y persona a cargo. Mutator sin sobrevivientes en `deadlines.ts`.
- **Casos de uso en memoria** (`confirmation.test.ts`, `deadlines.test.ts` con un `notify` falso que registra):
  casos 6, 11 a 17, 24 a 26, 28; autorización (un cliente no mantiene ni libera; un cliente no confirma el
  turno de otra cuenta; un invitado solo el de su dispositivo); un error en un turno no frena los demás.
- **Integración** (base local): exclusión con `unconfirmed` (no se puede reservar encima) y `released` (sí);
  dos `processDeadlines` a la vez → un solo evento y un solo aviso (caso 11); `claimRun` dos veces → una;
  `check` del motivo y del actor sistema; grants; `move` limpia las marcas; el job de pg_cron existe y no llama
  a nada sin secretos en Vault.
- **Ruta**: 401 sin secreto o con otro (caso 30), 405 con `GET`, 200 con el secreto (con dependencias en memoria).
- **Componentes**: tarjeta de turno en cada `confirmView`; agenda con Mantener/Liberar y botones de WhatsApp;
  sección Avisos. Capturas en 360 px.
- **e2e** `tests/e2e/confirmacion.py` (local): turnos creados por Colo con horarios cercanos; el reloj se
  llama a mano con `curl` y el secreto local; para el vencimiento, un ayudante SQL corre 31 min hacia atrás
  `confirmation_requested_at` del turno de prueba. Deja todo cancelado.

## 9. Decisiones técnicas

| Decisión | Alternativa descartada |
|---|---|
| Supabase Cron + `pg_net` llama a una ruta del servidor cada minuto (ADR-06) | Cron de Vercel (el gratuito no corre cada minuto, según ADR-06) y GitHub Actions programado (se atrasa minutos) |
| La lógica de "qué corresponde ahora" en TypeScript puro (`dueAction`) | Hacer las transiciones en SQL dentro del job de pg_cron: rompe el principio 3 de la constitución y duplica las reglas |
| Marcas en el turno + `update … where marca is null` + `for update skip locked` | Un registro de tareas programadas por turno: más tablas para lo mismo |
| Una transacción por turno en el reloj | Una transacción para todo el lote: un error frenaría todo (RNF-3) y con una conexión bloquea la app |
| `notify` dentro de la transacción del cambio (N-1) | Avisar después del commit: si el proceso se corta, el aviso se pierde (queda como plan B) |
| El vencimiento también lo aplica `confirmCore` si el reloj está atrasado | Depender solo del reloj: confirmar a las 15:30:20 contaría como a tiempo según cuándo corrió el reloj |
| Transiciones válidas en el dominio (`canTransition`) + `setStatusIf` con el estado anterior | Trigger de transiciones en la base (diseño §3.3): la 004 no lo tiene y agregarlo ahora es más superficie; queda anotado para la 008 |
| SQL del cron en línea leyendo Vault | Función `security definer`: el revisor de Supabase la marca y no hace falta |
| Horas en `appointment_policy` (Turnos), no en `schedule_settings` | Mezclar parámetros de Turnos en la fila de Agenda; ojo: el diseño ponía la hora del resumen en `notification_settings` de la 006; si la 006 la crea, se usa una sola |
| Liberar no borra el enlace (muestra "liberado" hasta el fin) | Borrarlo: el cliente sin app vería "ya no es válido" sin entender por qué |

## 10. Cobertura

| RF | Dónde |
|---|---|
| RF-1 | §2 enums y `check`, §3 `canTransition`, eventos en cada caso de uso |
| RF-2 a RF-4 | `dueAction` (`remind`), `processDeadlines`, destinatario |
| RF-5, RF-6 | `runDailyJobs` (`whatsapp_reminders`), `barberNudge`, `whatsappNudge`, agenda |
| RF-7 a RF-9 | `dueAction` (`request_confirmation`), `confirmationDeadline` |
| RF-10 | `barberNudge` (`confirm`), agenda |
| RF-11 a RF-15 | `confirmCheck`, `confirmCore`, `/turnos`, `handleAppointmentAction` (N-4) |
| RF-16, RF-19 | `dueAction` (`expire`), `expireCore`, `canDecideUnconfirmed` |
| RF-17, RF-18, RF-20 | `keepAppointment`, `releaseAppointment`, agenda, `unseenBarberNotice` |
| RF-21, RF-22 | `move` con marcas, `cancelCore` / `rescheduleCore` con `unconfirmed` |
| RF-23 | Tests existentes de la 001 y la 004 + `dueAction` sin acciones para un Confirmado nuevo |
| RF-24, RF-25 | `dailyJobDay`, `claimRun`, `runDailyJobs` |
| RF-26 | `appointment_policy`, `saveNoticeSettings`, sección Avisos |
| RF-27, RF-28 | §5 ruta, cron, `skip locked`, `claimRun` |
| RF-29 | `system_status`, `tickIsStale`, agenda |
| RF-30, RF-31 | `confirmByLink`, `openLink` con `confirmView` y liberado, `/t` |
| RF-32 | `recipientOf`, textos con persona a cargo |
| RNF-1 | T10 (producción) · RNF-2 §5 costo · RNF-3 una transacción por turno + N-1 · RNF-4 §8 · RNF-5 textos y respuesta del reloj · RNF-6 §5 y N-4 · RNF-7 §7 |

## 11. Riesgos

- **La 006 todavía no existe:** T1 a T4 se hacen con el `notify` falso; T5 necesita el `Notifier` real. Si la
  006 no puede escribir en la transacción del que llama (N-1), se aplica el plan B y se anota el riesgo.
- **Avisos a Colo** (D7-09, D7-13): pueden ser muchos. Conviene una semana de prueba con Colo antes de publicar.
- **Reloj caído:** nada se pierde (todo se decide por "ya pasó"), pero los avisos llegan tarde; RF-29 lo hace visible.
