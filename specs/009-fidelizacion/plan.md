# Plan — Spec 009: Fidelización (beneficios, descuentos y progreso)

Estado: borrador (2026-12-30, escrito junto con la spec y sin la entrevista de `/sdd-spec`: Gonzalo no estaba; si al
revisar la spec cambia algún supuesto S-n, este plan y `tasks.md` se ajustan antes de implementar) · Spec:
[`spec.md`](spec.md)

> La skill `sdd` pide plan solo con la spec aprobada. Esta versión se escribió por pedido del coordinador para poder
> trabajar en paralelo. Donde no pude verificar un nombre en el código lo marco "Estoy asumiendo (verificar)": no es
> un dato, es algo que la tarea correspondiente tiene que comprobar antes de usarlo.

## 0. Resumen

El módulo **Precios y beneficios** (`src/modules/pricing`, ya dueño de servicios y de su auditoría en Ajustes, y
donde `docs/dominio.md` §2 pone los descuentos) suma tres cosas: las **reglas de beneficio** (tabla nueva
`benefit_rules`, editable por Colo en Ajustes), la **lógica pura** que decide qué descuentos corresponden y cuánto
vale cada uno, y los casos de uso que arman la liquidación y el progreso.

Turnos **no** importa Precios: usa el puerto `settle` que dejó la 008 (hoy devuelve el precio base) y `src/server`
lo implementa componiendo Precios, Turnos y Clientes. La liquidación se guarda en el turno (`appointments`:
`discount_cents`, `counts_for_benefits`, `birthday_year`) y su detalle por beneficio en `settlement_discounts`
(una foto con los valores del momento, I-15). Las visitas y el progreso **se calculan** contando turnos Asistió (como
las faltas de la 008, DA-2): no hay contadores que mantener. El aviso "tu próximo corte tiene X %" se manda desde la
misma transacción de marcar; el de cumpleaños es un paso nuevo del reloj de la 006.

## 1. Lo que cambia de la 008 y de otras specs (contrato)

| Qué dejó la 008 u otra spec | Qué hace la 009 | Cuidado para no romper |
|---|---|---|
| `AppointmentsTx.settle({customerId, serviceId, basePriceCents, date}) → {finalPriceCents}` (`appointments/application/ports.ts`), implementado en `src/server/appointments.ts` como `finalPriceCents = basePriceCents` y en `memory-deps.ts` | Firma nueva (§4.2): recibe `start`, `countsForBenefits`, `now`; devuelve la liquidación completa. El servidor la implementa con Precios. En `memory-deps.ts` el valor por defecto es "sin reglas": final = base | Los tests de la 008 siguen verificando el mismo precio; solo cambia la **forma** del resultado (§7, "Tests existentes que cambian") |
| `setMark(id, {status, markedAt, finalPriceCents, service?})` | Pasa a una unión: Asistió lleva la liquidación; Faltó borra la liquidación y libera el cumpleaños | La migración (T2) deja un valor transitorio en el store (descuento = base − final, "no cuenta") hasta T4, para que `npm run check` siga en verde entre tareas |
| `MarkResult = {status:"attended"; finalPriceCents} \| {status:"no_show"; …}` | Suma `discountCents` y `discounts` (para mostrar "Cobrar $X") | Se actualizan 5 expectativas `toEqual` en `attendance.test.ts` y 2 en `tests/integration/attendance.test.ts`; ninguna cambia lo que verifica |
| `appointments_settlement`, `appointments_final_price`, `appointments_marked_at` (008) | Se mantienen; se agregan checks nuevos (§2) | `tests/integration/attendance-schema.test.ts` inserta turnos Asistió con SQL: su helper suma las columnas nuevas (T2) |
| `scheduled_runs.job` con `daily_summary`, `unreachable_tomorrow`; `DailyJob` en `ports.ts` | Suma `birthday_week` (check y tipo) | Solo se agrega un valor |
| `app.settings_changes.area` (check) | Suma `beneficios` | El check se vuelve a crear como hizo la 007 (`drop constraint` + `add constraint`) |
| `scripts/purge-demo.mts` borra turnos de clientes de prueba | Sin cambios: `settlement_discounts.appointment_id` borra en cascada | Un test de integración lo comprueba (T2) |
| `forgetCustomer` (006, RF-44), llamado desde `src/server/customers.ts` al dar de baja | Cubre los avisos nuevos si borra por destinatario; **estoy asumiendo (verificar en T8)** que alcanza también a avisos sin turno (`appointmentId: null`, el de cumpleaños) | Si no los alcanza, T8 lo corrige en `notifications` con su test |
| `renderNotice`, `NoticeKind`, `NoticeData` (006) | Se suman dos tipos de aviso y datos (`percent`, `benefits`, `until`) | Los dos archivos (`notice.ts`, `render.ts`) los toca **solo T1** |
| `005`: `moveAppointments` mueve turnos de un cliente a otro al vincular | El índice único del cumpleaños es por `(customer_id, birthday_year)` del propio turno: sigue valiendo después de mover | Caso raro: dos clientes que usaron el cumpleaños del mismo año y se vinculan chocan con el índice (§10, R-6) |

## 2. Esquema

Una migración: **`supabase/migrations/20261230100000_loyalty.sql`**, posterior a `20261225100000_link_approval.sql`.
No hay valores de enum nuevos (los tipos de beneficio son `text` con `check`), así que no hace falta el archivo
aparte que pidió la 008. Si otra rama usa el mismo prefijo, se renombra sin cambiar el orden. **Pedir aprobación
antes de crearla** (AGENTS.md); el coordinador ya la recibió ("migraciones y PR sin mergear"). La aplica el
pipeline al mergear, **nunca a mano** (MEMORY.md).

**`app.benefit_rules`** (RF-1 a RF-6, I-14, I-14b, I-15)

| Columna | Detalle |
|---|---|
| `id smallint generated always as identity primary key` | |
| `kind text not null check (kind in ('nth_in_month','every_nth','birthday'))` | Texto con `check`, no enum (se pueden sumar tipos sin migración de enum) |
| `n smallint` | `check (n is null or n between 1 and 20)` (S-13) |
| `percent smallint not null check (percent between 1 and 100)` | Entero (S-3, DT-4) |
| `window_days smallint` | `check (window_days is null or window_days between 0 and 7)` |
| `deactivated_at timestamptz` | null = activo. No se borra (RF-3) |
| `created_at`, `updated_at timestamptz not null default now()` | |

Checks de forma (con `is not null` explícito, MEMORY.md): `check ((kind = 'birthday') = (n is null))` y
`check ((kind = 'birthday') = (window_days is not null))`. Índice único parcial
`benefit_rules_active_idx on (kind, coalesce(n, 0)) where deactivated_at is null` (un solo beneficio activo por tipo
y N; uno solo de cumpleaños, RF-2). RLS con `app_server_all`; `grant select, insert, update` (sin `delete`).
**Semilla (S-12):** `('nth_in_month', 4, 10, null)`, `('every_nth', 10, 15, null)`, `('birthday', null, 15, 3)`,
activos. La suma de activos ≤ 100 % **no** se puede expresar como check de una fila: la valida el caso de uso con la
fila de ajustes bloqueada (§4.3, RNF-1).

**`app.appointments`: columnas nuevas** (RF-11, RF-14, RF-20, RF-39)

| Columna | Detalle |
|---|---|
| `discount_cents integer` | Descuento total de la liquidación |
| `counts_for_benefits boolean` | Si esa visita cuenta (servicio que suma **y** persona que acumula, congelado al marcar, RF-10) |
| `birthday_year smallint` | Año del cumpleaños cuya ventana contiene el turno, si recibió ese descuento (S-9) |

Checks: `appointments_settlement_detail` = `(status = 'attended') = (discount_cents is not null)` **y**
`(status = 'attended') = (counts_for_benefits is not null)`; `appointments_discount_amount` = `discount_cents is null
or (discount_cents >= 0 and final_price_cents = price_cents - discount_cents)`; `appointments_birthday_year` =
`birthday_year is null or (status = 'attended' and counts_for_benefits is true and birthday_year between 2020 and
2100)`. Índice único parcial **`appointments_birthday_year_idx on (customer_id, birthday_year) where birthday_year is
not null`**: la base impide dar el cumpleaños dos veces (RNF-1), y pasar el turno a Faltó (`birthday_year = null` en
el mismo `update`) lo libera (RF-20). Para leer las visitas se reutiliza `appointments_customer_marks_idx` (008);
T3 mira el `explain` y solo agrega un índice si hace falta.

**Relleno de los Asistió anteriores (RF-39, S-17)**, en la misma migración, antes de crear los checks:
`discount_cents = price_cents - final_price_cents` (da 0 en todo lo que produjo la 008; si algún dato de prueba
tuviera otra cosa, el check nuevo igual se cumple) y `counts_for_benefits = servicio.counts_for_benefits and not
(cliente.role = 'guest' and cliente.registered_by = 'self')`.

**`app.settlement_discounts`** (RNF-8, RNF-9; en el diseño `docs/diseno/02-base-de-datos.md` §3.5)

`appointment_id uuid not null references app.appointments (id) on delete cascade`, `benefit_rule_id smallint not null
references app.benefit_rules (id) on delete restrict`, y **copia de los valores del momento**: `kind text`, `n
smallint`, `percent smallint`, `amount_cents integer not null check (amount_cents > 0)`; clave primaria
`(appointment_id, benefit_rule_id)`; índice de la FK `benefit_rule_id` (la base avisa si falta y la 011 agrupa por
regla); RLS `app_server_all`; `grant select, insert, delete` (el `delete` es para rehacer la liquidación al
corregir). **No** lleva `customer_id` (se desactualizaría al vincular, 005: se obtiene por el turno).

**Otras:** `settings_changes_area_check` suma `'beneficios'`; `scheduled_runs_job_check` suma `'birthday_week'`.

**Desvíos respecto del diseño de base (documentar en T9):** `percent` entero en vez de `discount_bps`; sin la
proyección `countable_visits` (se cuentan los turnos, DT-2); el año del cumpleaños vive en `appointments` en vez de en
`settlement_discounts` (DT-8); `window_days` es simétrico.

Arrastres: `src/shared/db/types.ts` se regenera (`npm run db:types`); `npx supabase db advisors` sin avisos nuevos
(FK indexadas, RLS en las tablas nuevas); la baja de un cliente ya borra su cumpleaños (`anonymize`, 004b) y sus
avisos (`forgetCustomer`); los montos de descuento quedan sin datos personales (RF-38).

## 3. Lógica pura (`src/modules/pricing/domain/`)

Funciones sin acceso a datos, sin `Date` del sistema, con el día o `now` como parámetro. Los días son `LocalDate`
del kernel (`addDays`, `daysBetween` con signo `to − from`, `compareLocalDate`, `localDate`, `parseLocalDate`); el
mes de un turno es `monthStartOf(date)` sobre el texto `AAAA-MM-DD`, sin `Date` (skill `fechas-locales`). Dependen solo
del dominio propio y de `@/shared/kernel` (test de arquitectura).

### 3.1 Beneficios (`benefits.ts`)

```ts
export type BenefitKind = "nth_in_month" | "every_nth" | "birthday";
export type BenefitRule = { id: string; kind: BenefitKind; n: number | null; percent: number; windowDays: number | null; active: boolean };
export const BENEFIT_LIMITS = { nMax: 20, percentMax: 100, windowMax: 7, totalMax: 100 } as const; // S-13, S-4

export type BenefitDraft = { kind: BenefitKind; n: number | null; percent: number; windowDays: number | null };
export type BenefitError = { code: "N_REQUIRED" | "N_OUT_OF_RANGE" | "N_NOT_ALLOWED" | "PERCENT_OUT_OF_RANGE"
  | "WINDOW_REQUIRED" | "WINDOW_OUT_OF_RANGE" | "WINDOW_NOT_ALLOWED" | "DUPLICATE" } | { code: "TOTAL_OVER_100"; total: number };
/** RF-2. `otherActive`: los demás activos (sin el que se edita). Con `willBeActive = false` solo valida forma
 *  (un apagado se puede editar; DUPLICATE y TOTAL se revisan al encenderlo, RF-3). Enteros, sin decimales (S-3). */
export function validateBenefit(draft: BenefitDraft, otherActive: readonly BenefitRule[], willBeActive: boolean): Result<BenefitDraft, BenefitError>;

export type Applied = { ruleId: string; kind: BenefitKind; n: number | null; percent: number };
export type VisitCounts = { lifetimeBefore: number; inMonthBefore: number }; // visitas previas del turno (S-5)
/** RF-7, RF-8, RF-12 a RF-14, RF-18. Orden estable: nth_in_month, every_nth, birthday; luego n e id. */
export function applicableDiscounts(i: {
  rules: readonly BenefitRule[]; earns: boolean; countsForBenefits: boolean; date: LocalDate;
  visits: VisitCounts; birthday: { day: number; month: number } | null; birthdayYearsUsed: readonly number[];
}): Applied[];

export type Settled = { baseCents: number; discounts: (Applied & { amountCents: number })[]; discountCents: number; finalCents: number };
/** RF-15, RF-16, RNF-3: cada monto = floor(base × percent / 100) sobre el precio base; el total es la suma; se recorta
 *  para que la suma no pase del base; los de monto 0 se descartan. Valida base entero >= 0 y porcentajes enteros. */
export function settle(baseCents: number, applied: readonly Applied[]): Settled;

export function monthStartOf(date: LocalDate): LocalDate;          // "2027-01-24" → "2027-01-01"
export function sameMonth(a: LocalDate, b: LocalDate): boolean;
```

```
applicableDiscounts:
  si !earns o !countsForBenefits → []                         // RF-7, RF-8, RF-18
  para cada regla activa:
    nth_in_month: inMonthBefore + 1 === n                      // S-1: solo la N-ésima
    every_nth:    (lifetimeBefore + 1) % n === 0               // S-2: n.º N, 2N, 3N…
    birthday:     occ = birthdayOccurrence(birthday, date, windowDays); occ != null && !birthdayYearsUsed.includes(año(occ))
```

**Visitas y progreso**

```ts
/** Lo que se sabe de una persona para calcular (lo trae `LoyaltyData`, §4.1). `inMonthNow`: visitas del mes en curso. */
export type VisitSummary = { lifetimeBefore: number; inMonthBefore: number; lifetimeTotal: number; inMonthNow: number; birthdayYearsUsed: number[] };

export type BenefitProgress =
  | { kind: "nth_in_month"; ruleId: string; n: number; percent: number; done: number; state: "counting" | "next_has_discount" | "completed" }
  | { kind: "every_nth"; ruleId: string; n: number; percent: number; done: number; state: "counting" | "next_has_discount" }
  | { kind: "birthday"; ruleId: string; percent: number; state: "no_birthday" | "upcoming" | "in_window" | "used";
      from?: LocalDate; to?: LocalDate };
/** RF-27 a RF-29. nth_in_month: done = min(inMonthNow, n); completed si inMonthNow >= n; next_has_discount si
 *  inMonthNow = n − 1. every_nth: done = lifetimeTotal % n; next_has_discount si done = n − 1. birthday: sin cumpleaños
 *  cargado → no_birthday; si no, el primer cumpleaños (años y−1, y, y+1) cuya ventana no terminó antes de hoy: si la ventana
 *  contiene hoy → in_window, o used si ese año ya está en birthdayYearsUsed; si no → upcoming con from/to. Solo reglas activas. */
export function benefitProgress(i: { rules: readonly BenefitRule[]; summary: VisitSummary; birthday: {day:number;month:number} | null; earns: boolean; now: Date }): BenefitProgress[];

/** RF-33, RF-34 (S-14): lo que tendría el próximo corte. Solo reglas de visitas; la del mes solo si el turno marcado es del
 *  mes en curso. `thisCounts`: la visita recién marcada suma. */
export function nextCutBenefits(i: { rules: readonly BenefitRule[]; summary: VisitSummary; thisCounts: boolean; turnDate: LocalDate; now: Date }): Applied[];
```

`nextCutBenefits` usa `lifetimeTotal + 1` y `inMonthNow + 1` (si el turno es de este mes) como visitas previas del
próximo corte, llama a `applicableDiscounts` sin cumpleaños y saca `nth_in_month` si `!sameMonth(turnDate, hoy)`.
`estimateFromSnapshot` (§4.1) arma `VisitCounts` para un día futuro: mismo mes que `now` → `inMonthNow`; mes
posterior → 0; `lifetimeBefore = lifetimeTotal` (toda marca es anterior a un turno futuro).

### 3.2 Cumpleaños (`birthday.ts`)

```ts
/** La fecha del cumpleaños cuya ventana [occ − w, occ + w] contiene `date`, o null. Prueba los años y−1, y e y+1 (fin
 *  de año, S-9). 29/2 → 28/2 en años no bisiestos. Con ventanas de hasta 15 días y un año entre cumpleaños, a lo sumo una coincide. */
export function birthdayOccurrence(b: { day: number; month: number }, date: LocalDate, windowDays: number): LocalDate | null;
export const birthdayYear = (occ: LocalDate): number;        // año de `occ` (caso 14: el 31/12 usa el cumpleaños del año siguiente)
/** Para el reloj (RF-35): los pares (día, mes) cuyo cumpleaños cae en [today − w, today + w]; suma (29, 2) si algún
 *  día del rango es 28/2 de un año no bisiesto. */
export function birthdayPairsInWindow(today: LocalDate, windowDays: number): { day: number; month: number }[];
export function isLeapYear(year: number): boolean;
/** RF-35: el día de la corrida diaria si ya pasaron las 10:00 locales (supuesto S-15), si no null. */
export function birthdayNoticeDay(now: Date): LocalDate | null;   // kernel: localDateOf + minuteOfDayOf
```

### 3.3 Textos de los avisos (en `notifications/domain/`, solo T1)

`NoticeKind` suma **`benefit_next_cut`** y **`birthday_week`**. `NoticeData` suma `percent?: number`, `benefits?:
{ kind: "nth_in_month" | "every_nth" | "birthday"; n: number | null; percent: number }[]` y `until?: Date`. La unión de
`kind` se **repite a propósito** (no se importa de Precios: el dominio de un módulo no ve a otro). Textos en
`renderNotice`, con las ayudas que ya existen (`first`, `yourTurn`, `from`) y mayúscula solo al inicio:

| Tipo | Título | Cuerpo | `url`, `dedupeKey` |
|---|---|---|---|
| `benefit_next_cut` | "Tu próximo corte tiene {percent} % de descuento" (persona a cargo: "El próximo corte de {Nombre} tiene {percent} % de descuento") | "Por tu {motivo} y tu {motivo}. Tocá para reservar." Motivo: "4.º corte de enero (10 %)" o "corte n.º 10 (15 %)" (persona a cargo: "su") | `/reservar`; `benefit_next_cut:<turno>` |
| `birthday_week` | "Esta semana es tu cumpleaños" (persona a cargo: "Esta semana cumple años {Nombre}") | "Tu corte tiene {percent} % de descuento hasta el {día} {n}. Tocá para reservar." (persona a cargo: "El corte de {Nombre}…") | `/reservar`; `birthday:<cliente>:<año>` (`appointmentId: null`) |

El mes sale de `start` del turno marcado: se agrega `monthName(date: LocalDate)` al kernel (`src/shared/kernel/labels.ts`,
con su test) si no existe (hoy no está: hay `formatDayLong` pero no el mes solo). Título ≤ 80 y cuerpo ≤ 240
caracteres (constraints de `notifications`): un test arma el peor caso (3 beneficios, nombre largo).

## 4. Puertos y casos de uso

### 4.1 Precios: lectura y liquidación (`pricing/application/loyalty.ts`, `ports.ts`)

```ts
export interface LoyaltyData {            // lecturas; cada método = UNA consulta (RNF-4)
  activeRules(): Promise<BenefitRule[]>;
  /** Una consulta con `unnest` para todas las llaves; `currentMonthStart` y `monthStart` los calcula el kernel (nunca SQL con zona). */
  visitSummaries(keys: { customerId: string; start: Date; monthStart: Date }[], currentMonthStart: Date): Promise<VisitSummary[]>;
  profiles(customerIds: string[]): Promise<{ customerId: string; earns: boolean; birthday: { day: number; month: number } | null }[]>;
}
export type LoyaltySettlement = Settled & { countsForBenefits: boolean; birthdayYear: number | null; nextCut: Applied[] };

/** RF-11 a RF-19, RF-33: dentro de la transacción de marcar. 3 consultas (reglas, resumen, perfil). */
export function settleAttendance(data: LoyaltyData, q: { customerId: string; countsForBenefits: boolean; basePriceCents: number; start: Date; now: Date }): Promise<LoyaltySettlement>;
/** RF-23: estimado para varios turnos (agenda del día, ficha). Mismas 3 consultas sin importar cuántos. */
export function estimateTurns(data: LoyaltyData, turns: { turnId: string; customerId: string; countsForBenefits: boolean; basePriceCents: number; start: Date }[], now: Date): Promise<Map<string, Settled & { counts: boolean }>>;
/** RF-24, RF-27 a RF-29: foto serializable para Inicio y Reservar. Las pantallas del cliente ya tienen quién es cada
 *  persona (`earns`, cumpleaños): 2 consultas (reglas y resumen). */
export function benefitsSnapshot(data: Pick<LoyaltyData, "activeRules" | "visitSummaries">, people: { customerId: string; earns: boolean; birthday: { day: number; month: number } | null }[], now: Date): Promise<BenefitsSnapshot>;
export function estimateFromSnapshot(s: BenefitsSnapshot, customerId: string, q: { countsForBenefits: boolean; basePriceCents: number; date: LocalDate }): Settled | null;
export function progressFromSnapshot(s: BenefitsSnapshot, customerId: string, now: Date): BenefitProgress[];
```

`BenefitsSnapshot` = `{ asOf: number (ms); rules: BenefitRule[]; people: { customerId, earns, birthday, summary }[] }`: datos
planos, se pasa de la pantalla del servidor a la del cliente. Precios **no lee** tablas de otros módulos: `src/server/loyalty.ts`
arma `LoyaltyData` con `visitSummaries` del store de Turnos, `profiles` del store de Clientes (método nuevo
`loyaltyProfiles`, `earns` = no es invitado con `registered_by = 'self'`, S-7) y `activeRules` del store de Precios (DT-12).

### 4.2 Turnos: marcar y corregir (`appointments/application/attendance.ts`, `ports.ts`)

Firma nueva en `AppointmentsTx` (el servidor la implementa con `settleAttendance`; Turnos no importa Precios):

```ts
export type Settlement = { basePriceCents: number; discountCents: number; finalPriceCents: number;
  discounts: { ruleId: string; kind: string; n: number | null; percent: number; amountCents: number }[];
  countsForBenefits: boolean; birthdayYear: number | null; nextCut: { kind: string; n: number | null; percent: number }[] };
settle(q: { customerId: string; serviceId: string; countsForBenefits: boolean; basePriceCents: number; start: Date; now: Date }): Promise<Settlement>;
setMark(id, m: { status: "attended"; markedAt: Date; settlement: Settlement; service?: { id: string; period: Interval; priceCents: number } }
             | { status: "no_show"; markedAt: Date }): Promise<void>;   // `service` como hoy (P-17)
```
`ServiceInfo` suma `countsForBenefits` (la consulta de `service()` ya lee la fila del servicio). Tipos de lectura
(`Appointment.discountCents`, `HistoryItem.discounts`, ítem de agenda) se suman como **campos opcionales**
(`discountCents?: number | null`) para no tocar los fixtures de tests de la 008 (si `tsc` obliga a lo contrario, se
actualiza el fixture).

```
mark / correctAttendance:                        // RF-11, RF-17 a RF-22; RNF-1
tx:  lockScheduleShared()                         // ANTES de get: el mismo orden que reservar/reprogramar/cancelar (DT-7)
     a = get(id)  (fila del turno bloqueada)      // 008
     canMark / canCorrect, SAME_MARK …            // 008, sin cambios
     a Asistió:
        servicio = el elegido (P-17) o el del turno; base = attendanceBase(a, elegido)    // 008
        (choques y confirmOverlap igual que en la 008)
        counts = servicio.countsForBenefits                                                // RF-18, RF-10
        s = settle({ customerId, serviceId, countsForBenefits: counts, basePriceCents: base, start: a.start, now })
        setMark(id, { attended, markedAt, settlement: s, service? })   // update + delete/insert de settlement_discounts
        addEvent(...)                             // 008
        si s.nextCut no está vacío → tx.notify({ kind: "benefit_next_cut", recipient: customer, data: { personName, start: a.start,
             percent: Σ, benefits: s.nextCut }, dedupeKey: `benefit_next_cut:${a.id}`, url: "/reservar" })   // RF-33, RF-37
     a Faltó:  setMark(id, { no_show, markedAt })  // update con discount/counts/birthday_year = null + delete settlement_discounts (RF-19, RF-20)
               resto como la 008 (aviso de falta)
```

- **Corrección Asistió → Faltó** libera la liquidación y el año de cumpleaños en el mismo `update` (RF-20). **Faltó → Asistió**
  se liquida con las visitas previas al inicio de ese turno, sin importar cuándo se marcó (S-5). Los demás turnos no se
  recalculan (RF-22).
- **Visitas previas** = turnos de la misma persona, Asistió, `counts_for_benefits`, con `lower(period)` anterior al inicio
  de este; "del mes" = además con inicio desde `monthStart` (el inicio del mes local del turno, calculado con el kernel).
- **Sin bloqueo del cliente:** marcar solo lo hace Colo, un turno por vez; la base impide el único daño posible (el cumpleaños
  doble, `23505`). Si ocurriera, la transacción falla y Colo ve "No se pudo guardar. Probá de nuevo": al reintentar, el año
  ya figura como usado (R-3).
- El aviso `benefit_next_cut` sale en la misma transacción (`tx.notify` con `guarded()`, ya compuesto por el servidor); el
  servidor llama `deliverSoon()` después del commit, como con las faltas. Un cliente sin cuenta recibe `no_recipient`.
- `markAttendedAction` / `correctAttendanceAction` (`src/app/colo/attendance-actions.ts`) devuelven también `settlement`
  (`MarkResultView`) para mostrar "Cobrar $X" (RF-25).

### 4.3 Beneficios de Ajustes (`pricing/application/benefits-admin.ts`)

`listBenefits(deps, actor)`, `saveBenefit(deps, actor, { id?, kind, n, percent, windowDays }, now)`,
`setBenefitActive(deps, actor, id, active, now)`. Solo `actor.kind === "barber"` (RF-6; el demo es barber). Cada uno corre en
una transacción que **empieza bloqueando la fila de ajustes** (`schedule_settings … for update`, como `serviceAdminDeps` y
`noticeSettingsDeps` en `src/server/settings.ts`): se ordena con las demás ediciones de Ajustes y con las marcas (que toman
esa fila en modo compartido, RF-4). Valida con `validateBenefit(draft, otherActive, willBeActive)`; escribe en `benefit_rules`
(`updated_at`, `deactivated_at`) y audita en `app.settings_changes` con `area = 'beneficios'` y detalle `{ accion, antes, despues }`
(RF-5). El servidor arma `benefitsAdminDeps()` en `src/server/settings.ts` insertando la auditoría directo, como
`noticeSettingsDeps` (no hace falta tocar `SettingsArea` del módulo Agenda; **estoy asumiendo (verificar)** que el tipo generado
de `settings_changes.area` es `string`).

### 4.4 Aviso de cumpleaños y reloj (`pricing/application/birthday-notice.ts`, `src/server/tick.ts`)

`runBirthdayNotices(deps, now)`: `day = birthdayNoticeDay(now)`; null → `{ sent: 0 }` sin tocar la base (antes de las 10:00). Una
transacción: `claimRun("birthday_week", day)` (si ya corrió hoy → `{ sent: 0 }`); `activeRules()` (sin beneficio de cumpleaños
activo → 0); `candidates(birthdayPairsInWindow(day, w))` (clientes con cuenta cuyo `(birth_month, birth_day)` está en esos pares);
`visitSummaries` para los años usados; para cada uno: `occ = birthdayOccurrence(...)`, se saltea si el año ya se usó, y
`notify({ kind: "birthday_week", recipient: { to: "customer", customerId, appointmentId: null }, data: { personName, percent, until:
fin de la ventana }, url: "/reservar", dedupeKey: "birthday:<cliente>:<año>", expiresAt: fin de la ventana })`. Idempotente por la
clave. `claimRun` es **un solo reclamo por día** (como los de la 007): si alguien carga su cumpleaños después de la corrida del día, el
aviso sale al día siguiente (la ventana dura hasta 15 días; se ajustó el caso 27 de la spec).

Paso nuevo `runBirthdayNoticesStep` en `TICK_STEPS` **antes** de `deliverPendingStep`. Se arma en `src/server/birthday.ts` componiendo
el store de Turnos (`claimRun`, que ya existe: `createAppointmentsStore(trx).claimRun`), el de Clientes (`birthdayCandidates`, nuevo),
el de Precios y `notifierFor(trx)`. **Estoy asumiendo (verificar en T8)** que `createAppointmentsStore(trx)` se puede usar así
desde el servidor sin armar un `AppointmentsTx` completo. Costo por minuto: antes de las 10:00 ninguna consulta; después, el
`insert … on conflict do nothing` del reclamo (una sentencia, como los otros dos trabajos del día).

### 4.5 Lecturas compuestas (`src/server/loyalty.ts`)

`loyaltyData(db)` y `loyaltyDataFor(tx)` (la versión de una transacción, para `settle`). Se usa en: `appointmentsDeps().settle`, la agenda
del día (`src/app/colo/agenda-data.ts`, vía `estimateTurns`), `getCustomerFile` (`src/server/customer-file.ts`), `/turnos` y `/reservar`
(`benefitsSnapshot`, con las personas que esas pantallas ya cargaron) y `/colo/ajustes` (`listBenefits`).

## 5. Consultas por pantalla (el pool tiene UNA conexión)

Cada consulta es una ida y vuelta (MEMORY.md): no hay `Promise.all` paralelo. Presupuesto **agregado por la 009**; "cómo se mide" está en §7.

| Pantalla | Consultas nuevas | Cuáles | Por qué no más |
|---|---|---|---|
| Inicio `/turnos` | 2 | reglas; resumen de visitas de **todas** las personas (un `unnest`) | Perfil y cumpleaños ya los trae la pantalla (`getOwnProfile`, `listDependents`); `earns` sale del tipo de actor |
| Reservar `/reservar` | 2 | iguales | La cuenta por día y servicio se hace en el dispositivo con la foto |
| Agenda de Colo `/colo` | 3 | reglas; resumen de visitas de todos los turnos del día; perfiles de esos clientes | El descuento ya cobrado de los Asistió viene en la consulta del día (join / `json_agg` de `settlement_discounts`: 0 consultas) |
| Ficha `/colo/clientes/[id]` | 2 | reglas; resumen de esa persona | Perfil ya cargado; el detalle por turno va dentro de `customerHistory` (0) |
| Ajustes | 1 | `listBenefits` | |
| Marcar / corregir | +4 dentro de la transacción | bloqueo compartido de ajustes; reglas; resumen; perfil; más el `insert` del detalle | Una sola vez por acción de Colo; objetivo < 1 s (RNF-4, **a medir**) |
| Reloj, cada minuto | 0 antes de las 10:00; 1 después | el reclamo | El trabajo del día (3 consultas + avisos) corre una vez |

T3 incluye un ayudante de tests que cuenta sentencias (no existe hoy; **estoy asumiendo** que se puede hacer con el log de
`app_server` o envolviendo el `Kysely` del test: decide T3) y fija esos números con una prueba por pantalla.

## 6. Interfaz (primero en 360 px, `DESIGN.md`)

Componentes existentes: `Tally` (`src/ui/Tally.tsx`: N casilleros, `role="img"` con "x de y"), `Plate`, `Button`, `StatusMark`,
`Field`/`Switch`/`MoneyInput` (`src/ui/Field.tsx`), `SaveBar`. Íconos: Gift para cumpleaños. Un solo botón rojo por pantalla;
estados con color, ícono y palabra; objetivos de 52 px; 17 px de cuerpo.

| Dónde | Qué | Estados | RF |
|---|---|---|---|
| `/colo/ajustes` → sección **Beneficios** (`#beneficios`, `BenefitsSection.tsx`, junto a Servicios) | Texto "Descuentos por fidelidad. Valen para los turnos que marques desde que guardás; lo ya cobrado no cambia." Una tarjeta por beneficio ("4.º corte del mes", "Corte n.º 10", "Cumpleaños") con chip **Activo**/**Apagado** (ícono y palabra), "10 % de descuento" (cumpleaños: "15 % · 3 días antes y 3 después"), "Editar" y "Apagar"/"Encender". Formulario: número de corte (1 a 20), descuento (1 a 100 %), días de margen (0 a 7, solo cumpleaños). "Agregar beneficio". Línea fija: "Los beneficios activos suman 40 %. Si un turno cumple varios, los descuentos se suman." | Vacío: "Todavía no hay beneficios. Agregá el primero." Guardando: "Guardando…". Errores junto al campo: "El número de corte tiene que estar entre 1 y 20.", "El descuento tiene que estar entre 1 y 100 %.", "Los días de margen van de 0 a 7.", "Ya hay un beneficio activo igual.", "Los beneficios activos no pueden sumar más de 100 %. Con este sumarían 110 %." (la suma de los otros activos más este: `TOTAL_OVER_100.total`); general: "No se pudo guardar. Probá de nuevo." | RF-1 a RF-6 |
| Inicio del cliente `/turnos` (tarjeta **Tus beneficios**, en escritorio al lado del turno) | Por persona de la cuenta (con el nombre si hay más de una): una fila por beneficio de visitas con `Tally` y texto ("3 de 4 cortes este mes · Tu próximo corte tiene 10 % de descuento", "7 de 10 cortes"); fila de cumpleaños con ícono y palabra; el próximo turno muestra el precio tachado, el final y "(estimado)" con el motivo | Sin cumpleaños: "Cargá tu cumpleaños en tu Perfil para tener este descuento" (enlace a Perfil). Invitado: "Como invitado no sumás cortes. Creá tu cuenta para empezar." Sin beneficios activos: no se muestra la tarjeta. Si falla la lectura: Inicio sigue sin la tarjeta (no se pierde el turno) | RF-23, RF-27 a RF-31 |
| Reservar `/reservar` (resumen) | Precio, "Descuento −$ 1.800 (4.º corte de enero, 10 %)", "Total estimado $ 16.200" y "El descuento se confirma cuando Colo marca tu turno." Servicio que no suma: "{Servicio} no suma para tus beneficios ni tiene descuento." Se recalcula en el dispositivo al cambiar persona, servicio o día | Sin descuento: solo el precio | RF-24 |
| Agenda de Colo `/colo` | Tarjeta del turno activo: "Estimado $ 16.200 · 10 % por 4.º corte del mes". Turno Asistió: base, descuento y final. Al marcar Asistió, un panel con **"Cobrar $ 16.200"** y el detalle por beneficio (no es un botón rojo nuevo: es información; el único botón rojo sigue siendo Asistió) | Falla la lectura del estimado: la tarjeta muestra solo el precio base | RF-23, RF-25, RF-26 |
| Ficha `/colo/clientes/[id]` | Sección **Beneficios** (las barras de la persona) y "Descuentos otorgados: 3 · $ 6.300"; cada turno Asistió del historial con base, descuento y final, y el detalle al abrirlo | Sin descuentos: "Todavía no recibió descuentos." | RF-26, RF-32 |

## 7. Tests (Vitest; skill `fechas-locales`; tests primero, en rojo)

- **Dominio** (`benefits.test.ts`, `birthday.test.ts`; Buenos Aires, UTC y Tokio con `test:tz`): casos 1 a 5 (4.º, 5.º, n.º 10, 11.º a 19.º y 20.º,
  sumas con los precios de la spec), 6 y 7 (mes del turno con 23:30 del 31/1 y turno del 1/2 reservado antes), 8 (cambio de mes y 00:00),
  9 (servicio que no suma), 13 a 16 (29/2 en 2027 y 2028, ventana de fin de año, bordes exactos de 3 días con 00:00 y 23:30, dos turnos
  en la ventana), 19 y 20 (reglas apagadas, cambio del N), 21 (validación y suma de 100), `settle` (suma exacta, recorte, monto 0
  descartado, base 0), `benefitProgress` (todos los estados), `nextCutBenefits` (caso 26: mes distinto, 9 visitas, dos a la vez),
  `birthdayPairsInWindow` (cruce de año, 28/2 y 29/2) y `birthdayNoticeDay` (09:59 → null, 10:00 → día, 23:59 → día).
  `render.test.ts`: los dos textos con persona a cargo, uno y varios beneficios, y el peor caso contra los límites de 80 y 240.
- **Casos de uso en memoria** (`memory-deps.ts` con un doble de `settle` armado con la lógica pura): marcar con 0, 1 y 2 descuentos, cambio de servicio (P-17) a uno
  que no suma y de uno que no suma a uno que sí (caso 9), corrección a Faltó y de nuevo a Asistió (casos 10 y 11), un aviso `benefit_next_cut`
  por turno (dedupe), sin aviso al invitado o cuando el servicio no suma, `benefits-admin` (solo barbero; los errores de RF-2; encender
  revalida; auditoría; dos guardados a la vez, caso 21), `runBirthdayNotices` (antes de las 10:00; una vez por día; reloj caído; año ya usado;
  sin regla activa; 29/2).
- **Integración** (base local, `npm run db:start` y `npm run test:integration`): migración sobre datos de la 008 (relleno, RF-39); checks de
  `appointments` (no se puede Asistió sin liquidación, `final = price − descuento`, `birthday_year` solo en Asistió que cuenta); índice
  único del cumpleaños (dos turnos del mismo año → `23505`; Faltó lo libera); `benefit_rules` (semilla, un activo por tipo y N, formas
  inválidas, sin `delete`); `settlement_discounts` (cascada al borrar el turno, `delete` permitido, copia de valores: editar la regla no
  cambia lo guardado); `demo:purge`; marcar de punta a punta contra la base real (4.º corte, dos a la vez, cumpleaños, corrección);
  Σ del detalle = `discount_cents`; **conteo de sentencias** por pantalla (§5); vincular (005) dos clientes con el mismo año de cumpleaños
  (R-6); dos ediciones de beneficios a la vez sobre la fila bloqueada (suma ≤ 100).
- **Componentes** (jsdom, como los de la 008): `BenefitsSection`, `BenefitsCard` (estados), resumen de Reservar con y sin descuento, panel "Cobrar",
  ficha con descuentos; barras con texto "3 de 4" (RNF-6).
- **e2e** `tests/e2e/fidelizacion.py` (local, `playwright==1.63.0` con `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers`; turnos pasados cargados con SQL como `asistencia.py`;
  deja todo como estaba, incluidas las tres reglas): recorre los "Criterios de finalización" de la spec y saca capturas a 360 y 1440 px, en claro y oscuro.
- **Tests existentes que cambian** (T4 y T2; ninguno cambia lo que verifica): `appointments/application/attendance.test.ts` (5 `toEqual` de `MarkResult`:
  se suman `discountCents: 0` y `discounts: []`); `tests/integration/attendance.test.ts` (los dos resultados de marcar); `tests/integration/attendance-schema.test.ts`
  (el `insert` de turnos Asistió suma las columnas nuevas). `tests/e2e/asistencia.py` no debería cambiar (el Completo del cliente de prueba 1
  sin visitas previas no tiene descuento): **verificarlo** en T9. Los fixtures de `AgendaDay.test.tsx`, `LoadTurno.test.tsx`, `CustomerFileView.test.tsx` y
  `history.test.ts` no cambian si los campos nuevos son opcionales.
- Calidad (`ub-mode`): `npm run check` en cada tarea; `crapper src` y `dryer src`; `mutator` por archivo en `benefits.ts`, `birthday.ts`, `loyalty.ts`
  y `benefits-admin.ts` (si `tools/ub/` está disponible en el entorno; en la 008 no lo estaba: se corre la lista a mano y se anota).

## 8. Decisiones técnicas

| # | Decisión | Alternativa descartada |
|---|---|---|
| DT-1 | Beneficios en el módulo `pricing` (dominio.md §2); Turnos solo conoce el puerto `settle` | Módulo `loyalty` nuevo: dos módulos para la misma auditoría y la misma transacción de Ajustes; que Turnos importe Precios: capas |
| DT-2 | Visitas y progreso **calculados** contando turnos Asistió con `counts_for_benefits` (como las faltas, 008 DA-2) | Proyección `countable_visits` del diseño §3.5 y contadores: hay que mantenerlos con cada marca, corrección y vinculación (005 mueve turnos); un error los desincroniza en silencio. dominio.md §8 ya dice que el mes no se reinicia con una tarea |
| DT-3 | Liquidación en el turno (`discount_cents`, flags) + detalle en `settlement_discounts` con valores copiados | Un `jsonb` con el detalle: no se consulta ni se agrupa por regla (011); solo `benefit_rule_id` sin copiar: editar la regla cambiaría el pasado (I-15) |
| DT-4 | `percent` entero 1 a 100 | `discount_bps` del diseño: no hay caso de decimales (S-3) y exige convertir en cada borde; si Colo lo pide, una migración |
| DT-5 | Reglas como filas con `deactivated_at`, tres tipos | Columnas fijas en `schedule_settings`: no deja agregar ni cambiar el N y no guarda historia |
| DT-6 | Cada monto = `floor(base × percent / 100)` sobre el **base** y el total es la suma | Redondear el total una vez: el detalle por beneficio no sumaría al total (RNF-3). Con precios en pesos enteros no hay resto |
| DT-7 | Marcar toma `lockScheduleShared` **antes** de `get` del turno (mismo orden que reservar, reprogramar y cancelar); sin bloquear al cliente | Bloquear la fila del cliente después de `get`: orden turno → cliente contra cliente → turno de `book`, riesgo de bloqueo mutuo; no bloquear nada: RF-4 ("desde ese momento") no se garantiza |
| DT-8 | Cumpleaños una vez por año con índice único parcial `(customer_id, birthday_year)` en `appointments` | Tabla `birthday_uses` aparte: hay que borrarla a mano al corregir y puede desfasarse; solo código: no resiste dos marcas a la vez |
| DT-9 | El estimado usa la misma función pura en el servidor (agenda, ficha) y en el dispositivo (Reservar, con una foto) | Pedir al servidor en cada cambio de día o servicio: una ida y vuelta por toque con 4G lento (RNF-4 de la 001) |
| DT-10 | `benefit_next_cut` se manda en la transacción de marcar con `dedupeKey` por turno | Paso del reloj que busca marcas recientes: otro paso y hasta un minuto de demora; hay que saber qué ya se avisó |
| DT-11 | Aviso de cumpleaños como paso del reloj con `claimRun("birthday_week", día)` | Un job de Supabase Cron propio: otra pieza para operar; revisar sin reclamo cada minuto: 1.440 lecturas de clientes por día |
| DT-12 | Precios define `LoyaltyData` y `src/server/loyalty.ts` lo implementa con los stores de cada módulo | Precios leyendo `appointments` y `customers` con SQL: rompe "cada módulo lee solo sus tablas" y el test de arquitectura |
| DT-13 | Textos de avisos en `renderNotice` (006); la 009 solo pasa datos | Textos armados en Precios: dos lugares para los textos de avisos (como DT de la 008) |
| DT-14 | Relleno de los Asistió anteriores en la migración | Interpretar `null` como "descuento 0, cuenta" al leer: dos significados para un mismo valor y checks que no pueden ser estrictos |
| DT-15 | Beneficio "del mes" solo en la visita N exacta (S-1) y "n.º N" repetido (S-2) | `>= N` en el mes y una sola vez por vida: son las otras lecturas posibles; quedan en "Supuestos a confirmar" |

## 9. Cobertura (RF → dónde)

RF-1 → §2 semilla, §6 Ajustes · RF-2, RF-3 → §3.1 `validateBenefit`, §4.3, §2 índice único · RF-4 → DT-7, §4.2 `lockScheduleShared` + §4.3 bloqueo de ajustes ·
RF-5 → §4.3 auditoría · RF-6 → §4.3 autorización, §6 · RF-7 a RF-10 → §3.1 `applicableDiscounts`, §2 `counts_for_benefits`, `loyaltyProfiles` ·
RF-11 a RF-19 → §3.1 `applicableDiscounts` y `settle`, §4.2 · RF-20 a RF-22 → §4.2 correcciones, §2 índice del cumpleaños ·
RF-23 a RF-26 → §4.1 `estimateTurns` y `estimateFromSnapshot`, §6 · RF-27 a RF-32 → §3.1 `benefitProgress`, §4.1 `benefitsSnapshot`, §6 ·
RF-33, RF-34 → §3.1 `nextCutBenefits`, §3.3, §4.2 · RF-35 a RF-37 → §3.2, §4.4, §3.3 · RF-38 → §2 arrastres, `forgetCustomer` ·
RF-39 → §2 relleno · RNF-1 → §2, DT-7, DT-8, §4.3 · RNF-2 → §3 y §7 · RNF-3 → §3.1 `settle`, DT-6 · RNF-4 → §5 ·
RNF-5 → §4.4 · RNF-6 → §6 · RNF-7 → §6 (`/t` no cambia), logs sin datos · RNF-8 → §2 `settlement_discounts` · RNF-9 → §2.

## 10. Riesgos y pendientes

- **R-1. Marcar fuera de orden** puede perder un descuento (spec, caso 12): documentado, sin aviso en pantalla. Mitigación existente: "Turnos sin marcar" de la 008.
- **R-2. Corregir una visita no recalcula las demás** (S-6): puede dejar un descuento "de más" o "de menos" ya cobrado. Es una decisión de la spec, no un bug.
- **R-3. Cumpleaños doble por dos marcas simultáneas:** no puede pasar (índice único); el segundo guardado falla y se reintenta. Si Colo reclama por el mensaje, se agrega un mensaje propio.
- **R-4. Beneficios activos desde el primer deploy (S-12):** en cuanto se mergee, cada Asistió real puede salir con descuento. Antes del uso real, Colo revisa Ajustes → Beneficios (queda en la tarea persona).
- **R-5. Presupuesto de consultas:** se agregan 2 a 3 por pantalla sobre las 4 a 20 que ya hay; el ayudante de conteo de T3 lo mide. Si Reservar queda alto, se junta resumen y reglas en una consulta.
- **R-6. Vincular (005) dos clientes que usaron el cumpleaños del mismo año** choca con el índice único al mover los turnos. Es raro (una persona que fue cargada a mano y además tiene cuenta, y ambas cobraron el descuento el mismo año). T3 lo prueba y **decide cómo falla**: debe quedar como un rechazo entendible de la vinculación y no como una excepción sin manejar; **estoy asumiendo (verificar)** que `moveAppointments` corre dentro de `guarded()`.
- **R-7. No se puede probar el 4.º corte en producción sin SQL:** la app no deja reservar en el pasado ni marcar un turno que no empezó, y producción no se toca con SQL a mano. La lógica queda probada en local (T1, T4, T9 con turnos cargados por SQL). En producción, T10 verifica el cableado (migración, Ajustes, barras en cero, "Cobrar $ 18.000" con un turno real, cumpleaños con la fecha propia). Además, las cuentas de prueba se apagan antes del sábado (decisión del coordinador): si T10 se hace después, se usa la cuenta de Google de Colo y una de un allegado; si se hace antes, se pueden usar las de prueba.
- **R-8. La 008 T10 [persona] sigue pendiente** en producción (según MEMORY.md): la verificación de T10 de esta spec supone que marcar Asistió ya anda allá.
- **R-10. Tensión entre dos frases del análisis:** RNF-08 dice que el turno guarda el descuento "que se le mostraron al cliente" y RN-06b dice que los descuentos definitivos se calculan al marcar Asistió y que antes son "estimados". La spec sigue a RN-06b (se guarda lo calculado al marcar). Consecuencia: puede haber una diferencia entre el estimado que vio el cliente y el cobrado (por ejemplo, si Colo cambió un beneficio en el medio). Gonzalo debería confirmar que es lo que quiere; si no, habría que congelar el estimado al reservar (otra spec).
- **R-9. Tareas grandes:** T3, T4 y T9 pasan los 30 minutos de la skill; se mantiene el tope de 10 tareas.
