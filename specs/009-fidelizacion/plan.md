# Plan — Spec 009: Fidelización (beneficios, descuentos y progreso)

Estado: **Borrador — implementada bajo supuestos, pendiente de aprobación** (escrito el 2026-12-30 junto con la spec y sin la
entrevista de `/sdd-spec`; corregido el 2026-12-31 tras la revisión QA) · Spec: [`spec.md`](spec.md)

> **Proceso.** La skill `sdd` pide plan solo con la spec aprobada y sin dudas abiertas. Acá no se cumple: Gonzalo (dueño del
> producto) no estaba disponible y el coordinador decidió **avanzar sobre los valores por defecto** de la spec (las ocho
> decisiones `[NECESITA ACLARACIÓN]` de "Decisiones que necesita Gonzalo antes de mergear": S-1, S-4, S-7, S-10, S-12, S-15,
> S-18 y S-20). Cada una es reversible y está acotada. **La aprobación queda pendiente en el PR**: nada se mergea ni se despliega
> sin ella, y si una respuesta cambia se corrigen spec, plan y tareas antes de tocar el código afectado.
> **Autorización de esquema:** el 2026-12-30 Gonzalo eligió, en la pregunta "Migraciones y PR", la opción **"Sí: migraciones y PR
> sin mergear"** (ramas `spec/NNN-…`, un PR por spec, sin mergear). Las migraciones se escriben en esta rama y el PR no se mergea.
>
> Marcas: **"Verificado"** = lo leí en el código el 2026-12-31 (archivo y línea aproximada entre paréntesis);
> **"Estoy asumiendo (verificar)"** = no es un dato, es algo que la tarea correspondiente tiene que comprobar antes de usarlo.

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

**Pantallas.** El agente de pulido "A" crea en `src/ui/` los componentes presentacionales `BenefitProgress` y
`PriceBreakdown` (y mejora `Tally`). Esta spec los **consume**: no crea filas de progreso propias. En `src/app/_beneficios/`
queda solo la composición (`BenefitsCard`, `estimate.ts`).

## 1. Lo que cambia de la 008 y de otras specs (contrato)

| Qué dejó la 008 u otra spec | Qué hace la 009 | Cuidado para no romper |
|---|---|---|
| `AppointmentsTx.settle({customerId, serviceId, basePriceCents, date}) → {finalPriceCents}` (`appointments/application/ports.ts` ~234), implementado en `src/server/appointments.ts` (~67) como `finalPriceCents = q.basePriceCents` y en `memory-deps.ts` | Firma nueva (§4.2): recibe `countsForBenefits`, `start` y `now` (ya no `serviceId` ni `date`: el día sale de `start`); devuelve la liquidación completa. El servidor la implementa con Precios. En `memory-deps.ts` el valor por defecto es "sin reglas": final = base | Los tests de la 008 siguen verificando el mismo precio; solo cambia la **forma** del resultado (§7, "Tests existentes que cambian") |
| `attendance.ts` solo lee el servicio si cambia (`tx.service(opts.serviceId)`, línea ~31) y `service()` hace `services.listAll()` y filtra (`src/server/appointments.ts` ~74-77) | **Siempre** lee el servicio del turno (`tx.service(a.serviceId)`) para saber `countsForBenefits`, aunque no cambie: **+1 consulta** por marca (§5). `ServiceInfo` suma `countsForBenefits` | Un servicio desactivado después de reservar sigue saliendo de `listAll()` (trae activos e inactivos): se liquida igual (caso 34) |
| Marcar/corregir hoy **no** toma ningún bloqueo de ajustes (`attendance.ts`: `tx.get(id)` y sigue) | Suma `lockScheduleShared()` **antes** de `get`, el mismo orden que reservar, reprogramar y cancelar (`use-cases.ts` ~57, ~163, ~273-274). Así "desde ese momento" (RF-4) queda ordenado contra Ajustes | Un bloqueo más y una sentencia más; ver DT-7 |
| `setMark(id, {status, markedAt, finalPriceCents, service?})` (`appointments-store.ts` ~499: actualiza estado, hora de marca, precio final y, si cambió el servicio, servicio, período y `price_cents`) | Pasa a una unión: Asistió lleva la liquidación; Faltó borra la liquidación y libera el cumpleaños | La migración (T2) deja un valor transitorio en el store (descuento = base − final, "no cuenta") hasta T4b, para que el chequeo completo siga en verde entre tareas |
| `MarkResult = {status:"attended"; finalPriceCents} \| {status:"no_show"; …}` | Suma `discountCents`, `serviceName` y `discounts` (para mostrar "Cobrar $X") | Se actualizan 5 expectativas `toEqual` en `attendance.test.ts` y 2 en `tests/integration/attendance.test.ts`; ninguna cambia lo que verifica |
| `base()` del store de Turnos ya une `app.services as s` (`appointments-store.ts` ~85-108) | Agrega `s.counts_for_benefits` a lo que selecciona: Inicio y la agenda saben si el turno suma **sin una consulta más** | `Appointment` suma `serviceCountsForBenefits?: boolean` (opcional, para no tocar fixtures) |
| `appointments_settlement` (`(status = 'attended') = (final_price_cents is not null)`), `appointments_final_price` (`final_price_cents is null or (final_price_cents >= 0 and final_price_cents <= price_cents)`) y `appointments_marked_at` (008, `20261217100100_attendance.sql`) | Se mantienen; se agregan checks nuevos (§2) | `tests/integration/attendance-schema.test.ts` inserta turnos Asistió con SQL: su helper suma las columnas nuevas (T2) |
| `scheduled_runs.job` con `daily_summary`, `unreachable_tomorrow`; `DailyJob` en `ports.ts` (~273) | Suma `birthday_week` (check y tipo) | Solo se agrega un valor; el tipo lo toca **T3b** (antes de la ola en paralelo, para no pisarse con T4a) |
| `app.settings_changes.area` (check, `20261216100100_confirmation.sql` ~45) | Suma `beneficios` | El check se vuelve a crear como hizo la 007 (`drop constraint` + `add constraint`). Verificado: el tipo generado de `area` es `string` (`types.ts` ~245) |
| `scripts/purge-demo.mts` borra turnos de clientes de prueba | Sin cambios: `settlement_discounts.appointment_id` borra en cascada | Un test de integración lo comprueba (T2) |
| `forgetCustomer` (006, RF-44), llamado desde `src/server/customers.ts` al dar de baja | Cubre los avisos nuevos. **Verificado:** borra por `notifications.customer_id = <persona>` (`notifications-store.ts` ~242-255), y `notify` guarda como `customer_id` a la persona destinataria (`server/notifications.ts` ~41, `notify.ts` ~76), aun con `appointmentId: null` | T8 solo agrega la prueba de integración con un aviso sin turno |
| `renderNotice`, `NoticeKind`, `NoticeData` (006; `until?: Date` ya existe con otro sentido: vencimiento de la ventana de confirmación, 007) | Se suman dos tipos de aviso y datos (`percent`, `benefits`, `windowEnd`). **No** se reusa `until` | Los dos archivos (`notice.ts`, `render.ts`) los toca **solo T1** |
| `005`: `moveAppointments` mueve turnos de un cliente a otro al vincular (`customers-store.ts` ~206) | Sin riesgo con el índice único del cumpleaños (R-6 descartado, §10) | — |

## 2. Esquema

Una migración: **`supabase/migrations/20261230100000_loyalty.sql`**, posterior a `20261225100000_link_approval.sql` (verificado: es la
última). No hay valores de enum nuevos (los tipos de beneficio son `text` con `check`), así que no hace falta el archivo
aparte que pidió la 008. Si otra rama usa el mismo prefijo, se renombra sin cambiar el orden. La autorización de esquema está
citada arriba. La aplica el pipeline al mergear, **nunca a mano** (MEMORY.md). Los checks usan `is not null` explícito
(MEMORY.md: en un `check`, una comparación con `null` da desconocido y **pasa**).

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

Un solo check de forma, explícito: `check ((kind = 'birthday' and n is null and window_days is not null) or (kind in ('nth_in_month',
'every_nth') and n is not null and window_days is null))`. Índice único parcial `benefit_rules_active_idx on (kind, coalesce(n, 0))
where deactivated_at is null` (un solo beneficio activo por tipo y N; uno solo de cumpleaños, RF-2). RLS con `app_server_all`;
`grant select, insert, update` (sin `delete`). **Semilla (S-12):** `('nth_in_month', 4, 10, null)`, `('every_nth', 10, 15, null)`,
`('birthday', null, 15, 3)`, activos. La suma de activos ≤ 100 % **no** se puede expresar como check de una fila: la valida el caso
de uso con la fila de ajustes bloqueada (§4.3, RNF-1).

**`app.appointments`: columnas nuevas** (RF-11, RF-14, RF-20, RF-39)

| Columna | Detalle |
|---|---|
| `discount_cents integer` | Descuento total de la liquidación |
| `counts_for_benefits boolean` | Si esa visita cuenta (servicio que suma **y** persona que acumula, congelado al marcar, RF-10) |
| `birthday_year smallint` | Año del cumpleaños cuya ventana contiene el turno, si recibió ese descuento (S-9); solo si el descuento de cumpleaños quedó en el detalle (monto > 0) |

Checks (todos con `is not null` explícito; `status` es `not null`, así que `status = 'attended'` nunca es desconocido):

- `appointments_settlement_detail`: `((status = 'attended') = (discount_cents is not null)) and ((status = 'attended') = (counts_for_benefits is not null))`.
- **`appointments_discount_counts`** (RF-18, RF-7): `discount_cents is null or discount_cents = 0 or counts_for_benefits is true` (un descuento solo en una visita que cuenta).
- **`appointments_discount_amount`** (RNF-3, RNF-08): `discount_cents is null or (discount_cents >= 0 and final_price_cents is not null and final_price_cents = price_cents - discount_cents)`.
  Escribe explícito el `final_price_cents is not null` (que `appointments_settlement` de la 008 ya exige para Asistió) para no depender de otro check: así este
  protege la cuenta aunque el de la 008 cambie.
- `appointments_birthday_year`: `birthday_year is null or (status = 'attended' and counts_for_benefits is true and birthday_year between 2020 and 2100)`.

Índice único parcial **`appointments_birthday_year_idx on (customer_id, birthday_year) where birthday_year is not null`**: la base
impide dar el cumpleaños dos veces (RNF-1), y pasar el turno a Faltó (`birthday_year = null` en el mismo `update`) lo libera (RF-20).
Para leer las visitas se reutiliza `appointments_customer_marks_idx` (008, `(customer_id, lower(period)) where status in ('attended',
'no_show')`); T3b mira el `explain` y solo agrega un índice si hace falta.

**Relleno de los Asistió anteriores (RF-39, S-17)**, en la misma migración, antes de crear los checks:
`discount_cents = price_cents - final_price_cents` (da 0 en todo lo que produjo la 008: `final = base` y `setMark` actualiza `price_cents` si cambió el
servicio; si algún dato de prueba tuviera otra cosa, el check nuevo igual se cumple) y `counts_for_benefits = servicio.counts_for_benefits and not
(cliente.role = 'guest' and cliente.registered_by = 'self')`. **Riesgo R-12:** usa el rol **actual** del cliente (un invitado ya vinculado cuyos
turnos pasaron al titular contaría, contra RF-8). Antes de desplegar se verifica cuántos Asistió hay en producción (T2 deja la consulta; T10 la
pide); si son solo de prueba, el riesgo no existe.

**`app.settlement_discounts`** (RNF-8, RNF-9; en el diseño `docs/diseno/02-base-de-datos.md` §3.5)

`appointment_id uuid not null references app.appointments (id) on delete cascade`, `benefit_rule_id smallint not null references app.benefit_rules (id)
on delete restrict`, y **copia de los valores del momento**; clave primaria `(appointment_id, benefit_rule_id)`; índice de la FK `benefit_rule_id` (la base
avisa si falta y la spec de estadísticas agrupa por regla); RLS `app_server_all`; `grant select, insert, delete` (el `delete` es para rehacer la liquidación al
corregir). **No** lleva `customer_id` (se desactualizaría al vincular, 005: se obtiene por el turno). Checks de forma, explícitos:

- `kind text not null check (kind in ('nth_in_month','every_nth','birthday'))`.
- `percent smallint not null check (percent between 1 and 100)`.
- `amount_cents integer not null check (amount_cents > 0)`.
- `n smallint` con `settlement_discounts_n_by_kind`: `check ((kind = 'birthday' and n is null) or (kind in ('nth_in_month', 'every_nth') and n is not null and n between 1 and 20))`.

**Que Σ del detalle = `discount_cents` no se puede expresar como check**: un `check` mira una sola fila y esa igualdad suma varias filas de otra tabla. La alternativa
(un trigger diferido que sume `settlement_discounts` al confirmar) pondría lógica de negocio dentro de la base, difícil de probar y de migrar, para cubrir un camino de escritura
que es **uno solo** (`setMark`, dentro de la transacción de marcar). Queda como **test de integración** (T4b) y como invariante de `settle` (la suma de los montos es el total, RNF-3).

**Otras:** `settings_changes_area_check` suma `'beneficios'`; `scheduled_runs_job_check` suma `'birthday_week'` (es el check de columna que la 007 declaró en `create table`, nombre por
defecto; verificarlo con `\d` antes de `drop constraint`).

**Desvíos respecto del diseño de base (documentar en T9b):** `percent` entero en vez de `discount_bps`; sin la proyección `countable_visits` (se cuentan los turnos, DT-2); el año del
cumpleaños vive en `appointments` en vez de en `settlement_discounts` (DT-8); `window_days` es simétrico.

Arrastres: `src/shared/db/types.ts` se regenera (`npm run db:types`); `npx supabase db advisors` sin avisos nuevos (FK indexadas, RLS en las tablas nuevas); la baja de un cliente ya
borra su cumpleaños (`anonymize`, 004b) y sus avisos (`forgetCustomer`); los montos de descuento quedan sin datos personales (RF-38).

### 2.1 Ventana de despliegue (riesgo aceptado, R-11)

El pipeline aplica la migración **antes** de desplegar el código (MEMORY.md). Entre las dos cosas corre el código viejo contra el esquema nuevo. Qué falla en ese lapso, con los checks de arriba:
- **Marcar Asistió** (y Faltó → Asistió): el código viejo no escribe `discount_cents` ni `counts_for_benefits` → `appointments_settlement_detail` lo rechaza.
- **Corregir Asistió → Faltó:** el código viejo anula `final_price_cents` pero no `discount_cents` ni `counts_for_benefits` → el mismo check lo rechaza.
- Todo lo demás (reservar, cancelar, confirmar, Faltó de un turno sin marcar, cargar turnos) no toca las columnas nuevas y sigue andando.

**Decisión: se acepta.** Falla limpio (la transacción vuelve atrás, Colo ve "No se pudo guardar. Probá de nuevo." y funciona al terminar el despliegue), dura el tiempo entre `db push` y el deploy (**no lo medí; esto es
aproximado, verificar en el primer despliegue**, estimo minutos) y la mitigación es de proceso: T10 pide mergear **fuera del horario en que Colo marca turnos**. Alternativas descartadas: (i) migración tolerante con valores por defecto: un
`default` no rige para un `update` que no nombra la columna, así que haría falta un trigger `before update` que complete y limpie las columnas, un parche temporal en la base que después hay que quitar con otra migración y que debilita la garantía de que
la liquidación la calcula la aplicación; (ii) despliegue en dos pasos (columnas primero, checks después): dos PR y dos merges para cubrir un lapso de minutos.

## 3. Lógica pura (`src/modules/pricing/domain/`)

Funciones sin acceso a datos, sin `Date` del sistema, con el día o `now` como parámetro. Los días son `LocalDate`
del kernel (`addDays`, `daysBetween` con signo `to − from`, `compareLocalDate`, `localDate`, `parseLocalDate`, `instantAt`); el
mes de un turno es `monthStartOf(date)` sobre el texto `AAAA-MM-DD`, sin `Date` (skill `fechas-locales`). Dependen solo
del dominio propio y de `@/shared/kernel` (test de arquitectura: un dominio no importa a otro módulo, y por eso `dailyJobDay` de Turnos se usa en `src/server`, §4.4).

### 3.1 Beneficios (`benefits.ts`)

```ts
export type BenefitKind = "nth_in_month" | "every_nth" | "birthday";
export type BenefitRule = { id: string; kind: BenefitKind; n: number | null; percent: number; windowDays: number | null; active: boolean };
export const BENEFIT_LIMITS = { nMax: 20, percentMax: 100, windowMax: 7, totalMax: 100 } as const; // S-13, S-4
/** "4.º corte del mes", "Corte n.º 10", "Cumpleaños": el nombre de un beneficio para Ajustes, avisos, barras y el detalle del cobro. */
export function benefitLabel(kind: BenefitKind, n: number | null): string;

export type BenefitDraft = { kind: BenefitKind; n: number | null; percent: number; windowDays: number | null };
export type BenefitError = { code: "N_REQUIRED" | "N_OUT_OF_RANGE" | "N_NOT_ALLOWED" | "PERCENT_OUT_OF_RANGE"
  | "WINDOW_REQUIRED" | "WINDOW_OUT_OF_RANGE" | "WINDOW_NOT_ALLOWED" | "DUPLICATE" } | { code: "TOTAL_OVER_100"; total: number };
/** RF-2. `otherActive`: los demás activos (sin el que se edita). Con `willBeActive = false` solo valida forma
 *  (un apagado se puede editar; DUPLICATE y TOTAL se revisan al encenderlo, RF-3). Enteros, sin decimales (S-3).
 *  `total` = suma de los otros activos + este: lo que dice el mensaje "Con este sumarían 110 %". */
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
 *  para que la suma no pase del base; los de monto 0 se descartan. Valida base entero >= 0 y porcentajes enteros. Con 100 % el
 *  final es 0 (caso 33). */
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
/** Lo que se sabe de una persona para calcular (lo trae `LoyaltyData`, §4.1). `inMonthNow`: visitas del mes en curso.
 *  `discounts`: todos los turnos de la persona (RF-32), no solo los que entran en el historial de la ficha. */
export type VisitSummary = { lifetimeBefore: number; inMonthBefore: number; lifetimeTotal: number; inMonthNow: number;
  birthdayYearsUsed: number[]; discounts: { count: number; cents: number } };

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
 *  mes en curso. `thisCounts`: la visita recién marcada suma. Devuelve [] si ya hay una visita posterior al turno
 *  (`laterVisits = summary.lifetimeTotal − summary.lifetimeBefore > 0`: se corrigió una visita vieja y "el próximo corte" ya pasó). */
export function nextCutBenefits(i: { rules: readonly BenefitRule[]; summary: VisitSummary; thisCounts: boolean; turnDate: LocalDate; now: Date }): Applied[];
```

`nextCutBenefits` usa `lifetimeTotal + 1` y `inMonthNow + 1` (si el turno es de este mes) como visitas previas del
próximo corte, llama a `applicableDiscounts` sin cumpleaños y saca `nth_in_month` si `!sameMonth(turnDate, hoy)`. Se calcula **antes** de guardar la marca
(`settleAttendance` lee el resumen en la misma transacción): el turno que se está marcando todavía no está en `lifetimeTotal`, y los turnos Faltó no cuentan, por eso `lifetimeTotal − lifetimeBefore`
son exactamente las visitas con inicio posterior. `estimateFromSnapshot` (§4.1) arma `VisitCounts` para un día futuro: mismo mes que `now` → `inMonthNow`; mes
posterior → 0; `lifetimeBefore = lifetimeTotal` (toda marca es anterior a un turno futuro). `progressFromSnapshot` aplica la misma regla de mes: **si el mes de `now` es posterior al de
`asOf`, `inMonthNow = 0`** (RF-30, caso 8: pasada la medianoche del 1.º con la pantalla abierta la barra del mes dice 0 sin pedir nada al servidor).

### 3.2 Cumpleaños (`birthday.ts`)

```ts
/** La fecha del cumpleaños cuya ventana [occ − w, occ + w] contiene `date`, o null. Prueba los años y−1, y e y+1 (fin
 *  de año, S-9). 29/2 → 28/2 en años no bisiestos. Con ventanas de hasta 15 días y un año entre cumpleaños, a lo sumo una coincide. */
export function birthdayOccurrence(b: { day: number; month: number }, date: LocalDate, windowDays: number): LocalDate | null;
export const birthdayYear = (occ: LocalDate): number;        // año de `occ` (caso 14: el 31/12 usa el cumpleaños del año siguiente)
/** La ventana de un cumpleaños: `from = occ − w`, `to = occ + w` (último día, **inclusive**) y `expiresAt` = el instante en que
 *  empieza el día siguiente a `to` en hora local: `instantAt(addDays(to, 1), 0)` (las 00:00 de ese día, **exclusivo**: el último
 *  milisegundo de `to` todavía está dentro). El día que se muestra ("hasta el sábado 9") sale de `to`, nunca de `localDateOf(expiresAt)`. */
export function birthdayWindow(occ: LocalDate, windowDays: number): { from: LocalDate; to: LocalDate; expiresAt: Date };
/** Para el reloj (RF-35): los pares (día, mes) cuyo cumpleaños cae en [today − w, today + w]; suma (29, 2) si algún
 *  día del rango es 28/2 de un año no bisiesto. */
export function birthdayPairsInWindow(today: LocalDate, windowDays: number): { day: number; month: number }[];
export function isLeapYear(year: number): boolean;
/** RF-35, S-15: hora fija del aviso, las 10:00 locales. Una constante con nombre; no se configura (hacerlo exigiría una columna
 *  en la fila de ajustes, su validación, su campo en Ajustes y su auditoría: fuera de esta spec). */
export const BIRTHDAY_NOTICE_MINUTE: MinuteOfDay = 600;
```

No hay `birthdayNoticeDay`: el día de la corrida lo da `dailyJobDay(now, BIRTHDAY_NOTICE_MINUTE)` de Turnos (`deadlines.ts` ~146, ya exportada por `@/modules/appointments`), que usan los otros
avisos de día fijo; se llama en `src/server/birthday.ts` (§4.4), no se repite la lógica.

### 3.3 Textos de los avisos (en `notifications/domain/`, solo T1)

`NoticeKind` suma **`benefit_next_cut`** y **`birthday_week`**. `NoticeData` suma `percent?: number`, `benefits?:
{ kind: "nth_in_month" | "every_nth" | "birthday"; n: number | null; percent: number }[]` y **`windowEnd?: LocalDate`** (el último día de la ventana de cumpleaños;
**no** se usa `until`, que ya significa otra cosa). La unión de `kind` se **repite a propósito** (no se importa de Precios: el dominio de un módulo no ve a otro). Textos en
`renderNotice`, con las ayudas que ya existen (`first`, `yourTurn`, `from`) y `formatWeekdayDay` del kernel, y mayúscula solo al inicio:

| Tipo | Título | Cuerpo | `url`, `dedupeKey` |
|---|---|---|---|
| `benefit_next_cut` | "Tu próximo corte tiene {percent} % de descuento" (persona a cargo: "El próximo corte de {Nombre} tiene {percent} % de descuento") | "Por tu {motivo} y tu {motivo}. Tocá para reservar." Motivo: "4.º corte de enero (10 %)" o "corte n.º 10 (15 %)" (persona a cargo: "su") | `/reservar`; `benefit_next_cut:<turno>` |
| `birthday_week` | "Tu cumpleaños tiene descuento" (persona a cargo: "El cumpleaños de {Nombre} tiene descuento") | "Tu corte tiene {percent} % de descuento hasta el {día} {n}. Tocá para reservar." (persona a cargo: "El corte de {Nombre} tiene …"); `{día} {n}` = `formatWeekdayDay(windowEnd)`, por ejemplo "sábado 9" | `/reservar`; `birthday:<cliente>:<año>` (`appointmentId: null`); `expiresAt` = `birthdayWindow(...).expiresAt` |

(No dice "esta semana": con el margen editable de 0 a 7 días la ventana va de 1 a 15 días, S-9.) El mes sale de `start` del turno marcado: se agrega `monthName(date: LocalDate)` al kernel (`src/shared/kernel/labels.ts`, con
su test) si no existe (**verificado:** hoy hay `formatDayLong` y `formatWeekdayDay` pero no el mes solo; el arreglo `MONTHS` no se exporta). Título ≤ 80 y cuerpo ≤ 240 caracteres (constraints de `notifications`): un test arma el peor
caso (3 beneficios, nombre largo).

## 4. Puertos y casos de uso

**Un puerto por archivo nuevo** (`src/modules/pricing/application/ports.ts` ya existe y trae `ServiceCatalog`, `ServiceAdmin`, `ServiceAdminDeps`: no se toca):
`loyalty-ports.ts` (T3a: `LoyaltyData`, `BenefitRulesStore`, `BenefitsSnapshot` y tipos de apoyo) y `benefits-admin-ports.ts` (T5a: `BenefitsAdminDeps`, `BenefitsAdminTx`, auditoría).
`index.ts` los exporta (`export type * from …`).

### 4.1 Precios: lectura y liquidación (`pricing/application/loyalty.ts`, `loyalty-ports.ts`)

```ts
export type LoyaltyProfile = { customerId: string; earns: boolean; birthday: { day: number; month: number } | null };
export type VisitKey = { customerId: string; start: Date; monthStart: Date };

/** UN solo almacén de reglas: lo leen marcar, las pantallas y el reloj, y lo escribe Ajustes. Lo implementa T3b (real) y T3a (memoria); T5a lo reusa. */
export interface BenefitRulesStore {
  listActive(): Promise<BenefitRule[]>;
  listAll(): Promise<BenefitRule[]>;                                   // activos primero (Ajustes, RF-6)
  insert(draft: BenefitDraft, active: boolean, now: Date): Promise<string | "DUPLICATE">;
  update(id: string, edit: Omit<BenefitDraft, "kind">, now: Date): Promise<"ok" | "DUPLICATE" | "NOT_FOUND">;   // el tipo no cambia (RF-2)
  setActive(id: string, active: boolean, now: Date): Promise<"ok" | "DUPLICATE" | "NOT_FOUND">;
}                                                                      // "DUPLICATE" = lo frenó el índice único: las escrituras van en `guarded()` (MEMORY.md, 23505)

export interface LoyaltyData {            // lecturas; cada método = UNA consulta (RNF-4)
  activeRules(): Promise<BenefitRule[]>;
  /** Una consulta con `unnest`, alineada con `keys`. Ignora llaves que no son UUID. `currentMonthStart` y `monthStart` los calcula el kernel (nunca SQL con zona). */
  visitSummaries(keys: VisitKey[], currentMonthStart: Date): Promise<VisitSummary[]>;
  profiles(customerIds: string[]): Promise<LoyaltyProfile[]>;
}
export type LoyaltySettlement = Settled & { countsForBenefits: boolean; birthdayYear: number | null; nextCut: Applied[] };

/** RF-11 a RF-19, RF-33: dentro de la transacción de marcar. Lee reglas y perfil (2); el resumen (+1) solo si la persona acumula y el servicio suma. */
export function settleAttendance(data: LoyaltyData, q: { customerId: string; countsForBenefits: boolean; basePriceCents: number; start: Date; now: Date }): Promise<LoyaltySettlement>;
/** RF-23: estimado para varios turnos (agenda del día, ficha). Mismas 3 consultas sin importar cuántos. Quien no acumula, o con id vacío o inválido, no va a la consulta. */
export function estimateTurns(data: LoyaltyData, turns: { turnId: string; customerId: string; countsForBenefits: boolean; basePriceCents: number; start: Date }[], now: Date): Promise<Map<string, Settled & { counts: boolean }>>;
/** RF-24, RF-27 a RF-29: foto serializable para Inicio y Reservar. Las pantallas del cliente ya tienen quién es cada
 *  persona (`earns`, cumpleaños): 2 consultas (reglas y resumen). Las personas que no acumulan (invitado, `customerId: ""`) no van al resumen. */
export function benefitsSnapshot(data: Pick<LoyaltyData, "activeRules" | "visitSummaries">, people: { customerId: string; earns: boolean; birthday: { day: number; month: number } | null }[], now: Date): Promise<BenefitsSnapshot>;
export function estimateFromSnapshot(s: BenefitsSnapshot, customerId: string, q: { countsForBenefits: boolean; basePriceCents: number; date: LocalDate }): Settled | null;
export function progressFromSnapshot(s: BenefitsSnapshot, customerId: string, now: Date): BenefitProgress[];
```

`BenefitsSnapshot` = `{ asOf: number (ms); rules: BenefitRule[]; people: { customerId, earns, birthday, summary }[] }`: datos
planos, se pasa de la pantalla del servidor a la del cliente. Precios **no lee** tablas de otros módulos: `src/server/loyalty.ts`
arma `LoyaltyData` con `visitSummaries` del store de Turnos, `profiles` del store de Clientes (método nuevo
`loyaltyProfiles`, `earns` = no es invitado con `registered_by = 'self'`, S-7) y `activeRules` del `BenefitRulesStore` de Precios (DT-12).
**Verificado:** `CustomerRow` no trae `registered_by` (`customers/application/ports.ts` ~5-17), por eso la ficha y la agenda piden `loyaltyProfiles`; Inicio y Reservar no: ahí `earns` sale del tipo de actor (una cuenta con
sesión, el titular y sus personas a cargo, acumula; un invitado no).

**RF-6, mitad cliente.** Las pantallas del cliente arman `people` solo con `getOwnProfile` y `listDependents` del actor (`src/app/turnos/page.tsx` ~31-36, ~52-55: la cuenta de la sesión) y no hay ninguna acción ni parámetro de URL que reciba un `customerId`
para pedir progreso. T3b lo prueba con dos cuentas con visitas: el snapshot de A no contiene a nadie de B.

**Persona sin `customerId`.** Un invitado sin datos cargados aparece en `people` de Inicio con `customerId: ""` (`turnos/page.tsx` ~53: `actor.customerId ?? ""`). `visitSummaries` con `unnest(uuid[])` fallaría con
ese texto: por eso `benefitsSnapshot` y `estimateTurns` filtran **antes** a quien no acumula y a los ids que no son UUID (como `marksOf` con `isUuid`, `appointments-store.ts` ~489), y si no queda ninguna llave **no llaman a la base**.

### 4.2 Turnos: marcar y corregir (`appointments/application/attendance.ts`, `ports.ts`)

Firma nueva en `AppointmentsTx` (el servidor la implementa con `settleAttendance`; Turnos no importa Precios):

```ts
export type Settlement = { basePriceCents: number; discountCents: number; finalPriceCents: number;
  discounts: { ruleId: string; kind: string; n: number | null; percent: number; amountCents: number }[];
  countsForBenefits: boolean; birthdayYear: number | null; nextCut: { kind: string; n: number | null; percent: number }[] };
settle(q: { customerId: string; countsForBenefits: boolean; basePriceCents: number; start: Date; now: Date }): Promise<Settlement>;
setMark(id, m: { status: "attended"; markedAt: Date; settlement: Settlement; service?: { id: string; period: Interval; priceCents: number } }
             | { status: "no_show"; markedAt: Date }): Promise<void>;   // `service` como hoy (P-17)
```
`ServiceInfo` suma `countsForBenefits` (la consulta de `service()` ya lee la fila entera del servicio con `listAll()`). Tipos de lectura
(`Appointment.serviceCountsForBenefits?`, `Appointment.discountCents?`, `HistoryItem.discounts`, ítem de agenda) se suman como **campos opcionales** para no tocar los fixtures de tests de la 008 (si `tsc` obliga a lo contrario, se
actualiza el fixture).

```
mark / correctAttendance:                        // RF-11, RF-17 a RF-22; RNF-1
tx:  lockScheduleShared()                         // 009: nuevo, ANTES de get: el mismo orden que reservar/reprogramar/cancelar (DT-7)
     a = get(id)  (fila del turno bloqueada)      // 008
     canMark / canCorrect, SAME_MARK …            // 008, sin cambios
     a Asistió:
        elegido = serviceId distinto del del turno ? service(elegido) : null            // 008
        servicio = elegido ?? service(a.serviceId)                                       // 009: SIEMPRE se lee (countsForBenefits), +1 consulta; null → no suma
        base = attendanceBase(a, elegido)                                                // 008
        (choques y confirmOverlap igual que en la 008)
        s = settle({ customerId, countsForBenefits: servicio.countsForBenefits, basePriceCents: base, start: a.start, now })   // RF-18, RF-10
        setMark(id, { attended, markedAt, settlement: s, service? })   // update + delete/insert de settlement_discounts
        addEvent(...)                             // 008
        si s.nextCut no está vacío → tx.notify({ kind: "benefit_next_cut", recipient: customer, data: { personName, start: a.start,
             percent: Σ, benefits: s.nextCut }, dedupeKey: `benefit_next_cut:${a.id}`, url: "/reservar" })   // RF-33, RF-37 (vacío si hay visita posterior)
     a Faltó:  setMark(id, { no_show, markedAt })  // update con discount/counts/birthday_year = null + delete settlement_discounts (RF-19, RF-20)
               resto como la 008 (aviso de falta)
```

- **Corrección Asistió → Faltó** libera la liquidación y el año de cumpleaños en el mismo `update` (RF-20). **Faltó → Asistió**
  se liquida con las visitas previas al inicio de ese turno, sin importar cuándo se marcó (S-5). Los demás turnos no se
  recalculan (RF-22).
- **Visitas previas** = turnos de la misma persona, Asistió, `counts_for_benefits`, con `lower(period)` anterior al inicio
  de este; "del mes" = además con inicio desde `monthStart` (**inclusive**: `instantAt(monthStartOf(día local del turno), 0)`; así un turno a las 00:00 del 1.º es del mes nuevo, caso 35).
- **Sin bloqueo del cliente:** marcar solo lo hace Colo, un turno por vez; la base impide el único daño posible (el cumpleaños
  doble, `23505`). Si ocurriera, la transacción falla y Colo ve "No se pudo guardar. Probá de nuevo": al reintentar, el año
  ya figura como usado (R-3).
- El aviso `benefit_next_cut` sale en la misma transacción (`tx.notify` con `guarded()`, ya compuesto por el servidor, `src/server/appointments.ts` ~45-52); el
  servidor llama `deliverSoon()` después del commit, como con las faltas. Un cliente sin cuenta recibe `no_recipient` (`recipientDirectory`, `server/notifications.ts` ~31-56: un `guest` sin sesión que sacó el turno no tiene a quién avisar).
- **Resultado hacia la pantalla.** `MarkResult` (attended) suma `serviceName`, `discountCents` y `discounts`. `markAttendedAction` / `correctAttendanceAction` (`src/app/colo/attendance-actions.ts`) devuelven en el caso ok un
  `SettlementView = { turnoId, serviceName, baseCents, discountCents, finalCents, discounts: { label: string; percent: number; amountCents: number }[] }` (con `label = benefitLabel(kind, n)`). Hoy
  `view()` descarta el valor (`if (r.ok) return { ok: true }`, ~33): `MarkResultView` pasa a `{ ok: true; settlement?: SettlementView }`. **Es lo que alimenta el aviso "Cobrar $ X" de §6.1** (RF-25).

### 4.3 Beneficios de Ajustes (`pricing/application/benefits-admin.ts`, `benefits-admin-ports.ts`)

`listBenefits(deps, actor)`, `saveBenefit(deps, actor, { id?, kind, n, percent, windowDays }, now)`,
`setBenefitActive(deps, actor, id, active, now)`. Solo `actor.kind === "barber"` (RF-6; el demo es barber).

```ts
// benefits-admin-ports.ts (T5a)
export type BenefitsAdminTx = { rules: BenefitRulesStore; audit: BenefitsAudit };
export type BenefitsAdminDeps = {
  /** Solo lectura, SIN transacción y SIN bloqueo (MEMORY.md: `read` para `select`). La usa `listBenefits`. */
  read<T>(fn: (rules: BenefitRulesStore) => Promise<T>): Promise<T>;
  /** Escritura: empieza bloqueando la fila de ajustes (`schedule_settings … for update`). */
  transaction<T>(fn: (tx: BenefitsAdminTx) => Promise<T>): Promise<T>;
};
```

- **Leer no bloquea.** `listBenefits` va por `read`: una sentencia, sin `begin`/`commit` y **sin `for update`**. Si leyera dentro de la transacción de administración bloquearía reservas y marcas con solo abrir Ajustes
  (esa fila la toman en modo compartido `book`, `reschedule`, `cancel` y ahora `mark`).
- **Guardar, encender y apagar sí bloquean.** `saveBenefit` y `setBenefitActive` corren en una transacción que **empieza bloqueando la fila de ajustes** (`schedule_settings … for update`, como `serviceAdminDeps` y `noticeSettingsDeps` en
  `src/server/settings.ts` ~43-88): se ordenan con las demás ediciones de Ajustes y con las marcas (RF-4). Validan con `validateBenefit(draft, otherActive, willBeActive)`; al editar, un `kind` distinto del guardado es `KIND_CHANGE` y no se guarda (RF-2);
  escriben en `benefit_rules` (`updated_at`, `deactivated_at`) y auditan en `app.settings_changes` con `area = 'beneficios'` y detalle `{ accion, antes, despues }` (RF-5). El servidor arma `benefitsAdminDeps()` en `src/server/settings.ts`
  insertando la auditoría directo, como `noticeSettingsDeps` (no hace falta tocar `SettingsArea` del módulo Agenda; **verificado:** `settings_changes.area` es `string` en `types.ts`).

### 4.4 Aviso de cumpleaños y reloj (`pricing/application/birthday-notice.ts`, `src/server/birthday.ts`, `src/server/tick.ts`)

```
runBirthdayNoticesStep (src/server/birthday.ts, antes de abrir ninguna transacción):
  day = dailyJobDay(now, BIRTHDAY_NOTICE_MINUTE)            // de Turnos (deadlines.ts ~146); null antes de las 10:00 → { sent: 0 } sin tocar la base
  si day: runBirthdayNotices(deps, { day, now })

runBirthdayNotices(deps, { day, now }):                      // una transacción
  claimRun("birthday_week", day)  → false → { sent: 0 }      // un solo reclamo por día, como los de la 007
  rules = activeRules(); sin regla de cumpleaños activa → { sent: 0 }
  cands = candidates(birthdayPairsInWindow(day, w))           // 1 consulta: clientes con cuenta (titular o persona a cargo, no vinculados, no dados de baja) con (mes, día) en esos pares
  blocked = blockedAmong(cands.map(id))                       // 1 consulta para TODOS: bloqueo propio o del titular (RF-36, S-15)
  summaries = visitSummaries(los no bloqueados)               // 1 consulta (años de cumpleaños usados)
  para cada no bloqueado: occ = birthdayOccurrence(...); se saltea si el año ya se usó;
     { to, expiresAt } = birthdayWindow(occ, w)
     notify({ kind: "birthday_week", recipient: { to: "customer", customerId, appointmentId: null },
              data: { personName, percent, windowEnd: to }, url: "/reservar", dedupeKey: "birthday:<cliente>:<año>", expiresAt })
```

Idempotente por la clave. Un solo reclamo por día: si alguien carga su cumpleaños después de la corrida del día, el aviso sale al día siguiente (la ventana dura hasta 15 días; caso 27 de la spec); si a un bloqueado lo desbloquean, también al día siguiente.

**El bloqueo se mira con una consulta para todos, no una por persona.** **Verificado:** el reloj hoy **no** consulta bloqueos en ningún aviso (`clock.ts` solo usa `reachable`), y lo único que existe es `blockState(customerId)` de `createConductStore`
(`conduct-store.ts` ~46-61, **una consulta por persona**: propio o del titular si es persona a cargo) más la regla pura `eligibility({blocked, holderBlocked, …}) === "blocked"` (`conduct/domain/conduct.ts` ~30). Se agrega a Conducta **`blockStates(ids): Promise<Map<id, { blocked; holderBlocked }>>`**
(la misma consulta `exists (…)` de `blockState`, pero con `id = any($1)`), y el servidor decide con **la misma `eligibility`**: así reservar y avisar usan una sola definición de "bloqueado". Conducta lee `customer_blocks` (su tabla) y la unión con `customers` ya la hace `blockState`.

Paso nuevo `runBirthdayNoticesStep` en `TICK_STEPS` **antes** de `deliverPendingStep` (`tick.ts` ~54). Se arma en `src/server/birthday.ts` componiendo
el store de Turnos (`claimRun`: **verificado** que existe en `createAppointmentsStore`, `ports.ts` ~214), el de Clientes (`birthdayCandidates`, nuevo), el de Conducta (`blockStates`, nuevo), el de Precios y `notifierFor(trx)`. **Estoy asumiendo (verificar en T8)** que `createAppointmentsStore(trx)` se puede usar así
desde el servidor sin armar un `AppointmentsTx` completo (devuelve todo menos `lockScheduleShared`, `slotContext`, `service`, `addEvent`, `notify`, `reachable`, `settle` y `eligibilityOf`; `claimRun` queda). Costo por minuto: antes de las 10:00 ninguna consulta; después, el
`insert … on conflict do nothing` del reclamo (una sentencia, como los otros dos trabajos del día).

### 4.5 Lecturas compuestas (`src/server/loyalty.ts`)

`loyaltyData(db)` y `loyaltyDataFor(tx)` (la versión de una transacción, para `settle`). Se usa en: `appointmentsDeps().settle`, la agenda
del día (`src/app/colo/agenda-data.ts`, vía `estimateTurns`), `getCustomerFile` (`src/server/customer-file.ts`), `/turnos` y `/reservar`
(`benefitsSnapshot`, con las personas que esas pantallas ya cargaron) y `/colo/ajustes` (`listBenefits` por `read`).

## 5. Consultas por pantalla (el pool tiene UNA conexión)

Cada consulta es una ida y vuelta (MEMORY.md): no hay `Promise.all` paralelo. Presupuesto **agregado por la 009**; "cómo se mide" está en §7. Las cifras son **estimaciones de diseño: las fija y las verifica el ayudante de T3b**.

| Pantalla | Consultas nuevas | Cuáles | Por qué no más |
|---|---|---|---|
| Inicio `/turnos` | 2 (invitado: 1) | reglas; resumen de visitas de **todas** las personas que acumulan (un `unnest`). Un invitado: solo las reglas (para saber si mostrar la nota) | Perfil y cumpleaños ya los trae la pantalla (`getOwnProfile`, `listDependents`); `earns` sale del tipo de actor; el flag del servicio del turno sale del `base()` que ya une `services`: 0 |
| Reservar `/reservar` | 2 | iguales | La cuenta por día y servicio se hace en el dispositivo con la foto |
| Agenda de Colo `/colo` | 3 | reglas; resumen de visitas de los turnos activos del día; perfiles de esos clientes | El descuento ya cobrado de los Asistió viene en la consulta del día (join / `json_agg` de `settlement_discounts`: 0 consultas) |
| Ficha `/colo/clientes/[id]` | **3** | reglas; resumen de esa persona (incluye "descuentos otorgados": cantidad y monto de **todos** sus turnos, en la misma consulta); `loyaltyProfiles` de esa persona | Se corrige el "2" del borrador: `CustomerRow` no trae `registered_by`, hace falta el perfil (verificado). El detalle por turno va dentro de `customerHistory` (0); los totales **no** salen de esa lista (limitada a 200 turnos, `history.ts` ~8) |
| Ajustes | 1 | `listBenefits` por `read`: una sentencia, **sin transacción ni bloqueo** | No suma `begin`/`commit` ni `for update`; solo guardar/encender/apagar bloquean `schedule_settings` |
| Marcar / corregir | **+6 dentro de la transacción** (estimación) | bloqueo compartido de ajustes; lectura del servicio (`service()` hace `listAll()`, también si no cambió); reglas; resumen; perfil; `insert` del detalle (si hay descuentos); más `delete` del detalle al corregir a Faltó y lo de `notify` del aviso (solo si hay próximo corte con descuento) | Una sola vez por acción de Colo; objetivo < 1 s (RNF-4, **a medir**). Quien no acumula o con un servicio que no suma se ahorra el resumen |
| Reloj, cada minuto | 0 antes de las 10:00; 1 después | el reclamo | El trabajo del día (candidatos, bloqueos, resumen y avisos: 3 consultas más los `notify`) corre una vez |

T3b incluye un ayudante de tests que cuenta sentencias (no existe hoy: **verificado** que `createDatabase` no recibe opciones de log, `src/shared/db/client.ts`) y fija esos números con una prueba por pantalla. **Estoy asumiendo (verificar):** se puede
hacer envolviendo el `Kysely` con su opción `log`, aunque quizá no vea `begin`/`commit`; si no, con el log del servidor (`alter role app_server set log_statement='all'`, como en MEMORY.md). Decide T3b.

## 6. Interfaz (primero en 360 px, `DESIGN.md`)

Componentes existentes: `Plate`, `Button`, `StatusMark`, `Field`/`Switch`/`MoneyInput` (`src/ui/Field.tsx`), `SaveBar` (Ajustes). Los que **crea o mejora el agente de pulido A** y esta spec **consume**:
`BenefitProgress` (una fila de progreso por beneficio, con `Tally` mejorado) y `PriceBreakdown` (precio base, un renglón por descuento, total) en `src/ui/`. **Estoy asumiendo (verificar contra el archivo ya integrado)** que sus props siguen la propuesta de la
auditoría de diseño (estados `progress`, `next`, `used`, `birthday-*`; renglones `label`, `amount`); si falta algo, T6 lo pide al agente A y no lo reimplementa. **Mientras esos dos archivos no estén integrados, T6 y T7 no empiezan.**
En `src/app/_beneficios/` queda solo la composición: `BenefitsCard.tsx` (arma las filas por persona con los textos de la spec) y `estimate.ts` (el resumen de Reservar). Íconos: Gift para cumpleaños. Un solo botón rojo por pantalla;
estados con color, ícono y palabra; objetivos de 52 px; 17 px de cuerpo.

**Chip Activo/Apagado (Ajustes).** `StatusMark` es solo de estados de turno (`src/ui/StatusMark.tsx`: el tipo `AppointmentStatus`). Decisión: se usa el `Chip` de `src/ui/Chip.tsx` **si ya está integrado** (propuesta A7 de la auditoría); si no, T5b define un `StateChip` local de pocas líneas
con los mismos tonos que `StatusMark` (`bg-ok-fondo text-ok` con `Check` y "Activo"; `bg-neutro-fondo text-neutro` con `Minus` y "Apagado") y lo anota para que A7 lo reemplace. No se agrega una primitiva compartida nueva.

| Dónde | Qué | Estados | RF |
|---|---|---|---|
| `/colo/ajustes` → sección **Beneficios** (`#beneficios`, `BenefitsSection.tsx`, junto a Servicios) | Texto "Descuentos por fidelidad. Valen para los turnos que marques desde que guardás; lo ya cobrado no cambia." Una tarjeta por beneficio ("4.º corte del mes", "Corte n.º 10", "Cumpleaños") con chip **Activo**/**Apagado** (ícono y palabra), "10 % de descuento" (cumpleaños: "15 % · 3 días antes y 3 después"), "Editar" y "Apagar"/"Encender". Formulario: número de corte (1 a 20), descuento (1 a 100 %), días de margen (0 a 7, solo cumpleaños); **al editar el tipo no se puede cambiar**. "Agregar beneficio". Línea fija: "Los beneficios activos suman 40 %." y, debajo, **el peor caso**: "Si un mismo corte cumple todos a la vez, el descuento llega a 40 %: un Corte de $ 18.000 sale $ 10.800." (se calcula con `settle` sobre el precio del primer servicio activo que suma y todos los beneficios activos; con 18.000 × 40 % = 7.200 y 18.000 − 7.200 = 10.800). "Si un turno cumple varios, los descuentos se suman." | Vacío: "Todavía no hay beneficios. Agregá el primero." Guardando: "Guardando…". Errores junto al campo: "El número de corte tiene que estar entre 1 y 20.", "El descuento tiene que estar entre 1 y 100 %.", "Los días de margen van de 0 a 7.", "Ya hay un beneficio activo igual.", "Los beneficios activos no pueden sumar más de 100 %. Con este sumarían 110 %." (la suma de los otros activos más este: `TOTAL_OVER_100.total`); general: "No se pudo guardar. Probá de nuevo." | RF-1 a RF-6 |
| Inicio del cliente `/turnos` (tarjeta **Tus beneficios**, en escritorio al lado del turno) | Por persona de la cuenta (con el nombre si hay más de una): una fila `BenefitProgress` por beneficio de visitas ("3 de 4 cortes este mes · Tu próximo corte tiene 10 % de descuento", "7 de 10 cortes"); fila de cumpleaños con ícono y palabra (textos exactos en RF-29); el próximo turno muestra el precio tachado (con texto accesible "antes $ 18.000"), el final y "(estimado)" con el motivo | Sin cumpleaños: "Cargá tu cumpleaños en tu Perfil" (enlace de 52 px). Invitado **con** beneficios activos: "Como invitado no sumás cortes. Creá tu cuenta para empezar." **Sin** beneficios activos (invitado o no): no se muestra la tarjeta ni la nota. Si falla la lectura: Inicio sigue sin la tarjeta (no se pierde el turno) | RF-23, RF-27 a RF-31 |
| Reservar `/reservar` (resumen) | **Apenas hay persona, servicio y día elegidos** (el horario no hace falta, caso 40): "Descuento −$ 1.800 (4.º corte de enero, 10 %)", "Total estimado $ 16.200" y "El descuento se confirma cuando Colo marca tu turno." Servicio que no suma: "{Servicio} no suma para tus beneficios ni tiene descuento." Se recalcula en el dispositivo al cambiar persona, servicio o día; al **reprogramar**, con el precio congelado del turno y el día nuevo. Hoy el resumen no conoce el día elegido (`Summary` recibe solo `start`): T6 le pasa `selection.day` | Sin descuento: solo el precio. Sin día elegido (solo semana): sin estimado | RF-24 |
| Agenda de Colo `/colo` | Tarjeta del turno activo: "Estimado $ 16.200 · 10 % por 4.º corte del mes". Turno Asistió: base, descuento y final. Al marcar Asistió, el **aviso "Cobrar $ X"** de §6.1 | Falla la lectura del estimado: la tarjeta muestra solo el precio base | RF-23, RF-25, RF-26 |
| Ficha `/colo/clientes/[id]` | Sección **Beneficios** (las barras de la persona) y "Descuentos otorgados: 3 · $ 6.300" (de la consulta agregada, no del historial); cada turno Asistió del historial con base, descuento y final, y el detalle al abrirlo (`PriceBreakdown`) | Sin descuentos: "Todavía no recibió descuentos." | RF-26, RF-32 |
| `/t#token` y mensaje de WhatsApp | **Sin cambios**: precio base, sin descuentos ni progreso (S-21, RF-40). Un test de e2e lo confirma | — | RF-40 |

### 6.1 Aviso "Cobrar $ X": dónde vive y cuánto dura (RF-25)

**Problema que resuelve.** Hoy `useAct` (`AttendanceActions.tsx` ~29-40) llama `onChanged()` y **descarta** el resultado de la acción; `onChanged` es `refresh` de `AgendaScreen`, la agenda se vuelve a pedir y el turno pasa de la
pestaña "Próximos" a "Atendidos" (o de "Ahora" a ninguna): `MarkActions` se **desmonta** y con él cualquier estado local. Un panel que viviera en `MarkActions` desaparecería justo cuando hay que mirarlo.

**Diseño.**
- **El estado se sube a `AgendaDay`** (`useReducer(chargeReducer, null)`), que queda montado durante el `refresh` (**verificado:** `AgendaScreen` lo renderiza con `key={day}` y solo lo reemplaza por el cargador mientras espera un día **distinto**, `pendingDay`, ~200-218). Como el `key` es el día, **cambiar de día lo reinicia solo**; no hace falta un evento de "día cambió".
- `useAct(onChanged, onSettled?)`: si `r.ok` y trae `settlement`, llama `onSettled(settlement)` **antes** de `onChanged()`. `MarkActions` y `CorrectAction` (cuando corrige **a Asistió**) reciben `onSettled`; `TurnoItem` lo arma con el nombre de la persona y se lo pasa. Si `TurnoItem` se usa fuera de `AgendaDay` (en "Cargar turno", `LoadTurno.tsx` ~353, un turno futuro que no se puede marcar) `onSettled` no se pasa y no hay aviso.
- **Reducer puro** (`src/app/colo/charge-state.ts`): eventos `settled(charge)` (reemplaza: gana el último turno marcado), `closed` y `voided(turnoId)` (corregir a Faltó el turno del aviso lo cierra; el cobro se borró). `Charge = SettlementView & { personName: string }`.
- **Aviso** (`ChargePanel.tsx`): arriba de la sección "Ahora" y de las pestañas, con `role="status"`; título "Cobrar $ 16.200" (cifra grande), "Martín · Corte", el detalle con `PriceBreakdown` (base, un renglón por beneficio con su monto, total), "Descuento total 10 %" si lo hay, y un **único control**: "Listo" (`Button` variante `texto`, 52 px) que lo cierra. **Es información: no agrega un segundo botón rojo** (el único `principal` de la pantalla sigue siendo Asistió del turno "Ahora"). Con descuento total del 100 % dice "Cobrar $ 0" (caso 33).
- **Duración:** hasta "Listo", un nuevo `settled` (otro turno marcado) o cambiar de día. Sobrevive a cambiar de pestaña y a las actualizaciones de la agenda.
- **Textos de confirmación de la corrección** (`CorrectAction`, ~129): hoy dicen "¿No vino? Se borra el cobro y se le avisa la falta." y "¿Vino? Se cobra el servicio del turno." Con descuentos el segundo ya no es cierto. Pasan a **"¿No vino? Se borran el cobro y los descuentos, y se le avisa la falta."** y **"¿Vino? Se calcula el cobro con los descuentos que correspondan."**
- **Tests:** `charge-state.test.ts` (reducer: reemplaza, cierra, anula por turno, ignora otro turno); `ChargePanel.test.tsx` con `renderToStaticMarkup` (monto, detalle por beneficio, "Cobrar $ 0", ningún botón `principal`, "Listo" de 52 px); y el e2e de T9a (el aviso sigue visible después de que el turno cambia de pestaña). **El repo no tiene jsdom ni testing-library** (entorno `node`, `vitest.config.mts`): los tests de componentes
  son de marcado estático. Un test de ciclo de vida en un componente real exigiría una dependencia nueva (AGENTS.md: preguntar antes); por eso la lógica del ciclo de vida va en el reducer puro y el resto lo cubre el e2e.

## 7. Tests (Vitest; skill `fechas-locales`; tests primero, en rojo)

- **Dominio** (`benefits.test.ts`, `birthday.test.ts`; Buenos Aires, UTC y Tokio con `test:tz`): casos 1 a 5 (4.º, 5.º, n.º 10, 11.º a 19.º y 20.º, sumas con los precios de la spec), 6 y 7 (mes del turno con 23:30 del 31/1 y turno del 1/2
  reservado antes), 8 (cambio de mes y 00:00), 9 (servicio que no suma), 13 a 16 (29/2 en 2027 y 2028, ventana de fin de año, bordes exactos de 3 días con 00:00 y 23:30, dos turnos en la ventana), 19 y 20 (reglas apagadas, cambio del N: 2 visitas →
  "próximo corte", 3 → "completó"), 21 (validación y suma de 100), 33 (100 %), 35 (turno a las 00:00 del día 1.º), `settle` (suma exacta, recorte, monto 0 descartado, base 0), `benefitProgress` (todos los estados), `nextCutBenefits` (caso 26: mes distinto, 9
  visitas, dos a la vez, **y visita posterior ya marcada → []**, caso 38), `birthdayPairsInWindow` (cruce de año, 28/2 y 29/2) y **`birthdayWindow`**: `to` = cumpleaños + margen; `expiresAt` = las 00:00 locales del día siguiente a `to`; el último milisegundo (`expiresAt − 1`) cae en `to` y `expiresAt` cae en el día siguiente según `localDateOf`;
  igual en Buenos Aires, UTC y Tokio (el cálculo usa `instantAt`, no la zona de la máquina). `render.test.ts`: los dos textos con persona a cargo, uno y varios beneficios, **"hasta el sábado 9" sale de `windowEnd` (un `LocalDate`), no de un `Date`**, y el peor caso contra los límites de 80 y 240.
- **Casos de uso en memoria** (`memory-deps.ts` y `memory-loyalty.ts` con un doble de `settle` armado con la lógica pura): marcar con 0, 1 y 2 descuentos, **lectura del servicio aunque no cambie**, cambio de servicio (P-17) a uno que no suma y de uno que no suma a uno que sí (caso 9), servicio
  desactivado después de reservar (caso 34), corrección a Faltó y de nuevo a Asistió (casos 10 y 11), un aviso `benefit_next_cut` por turno (dedupe), sin aviso al invitado, cuando el servicio no suma o con visita posterior (caso 38), `benefits-admin` (solo barbero; los errores de RF-2; `KIND_CHANGE`; encender revalida; auditoría;
  `listBenefits` por `read` sin bloquear; dos guardados a la vez, caso 21), `runBirthdayNotices` (una vez por día; reloj caído; año ya usado; sin regla activa; 29/2; **bloqueado propio y por titular no recibe**, caso 37) y el paso del reloj (`dailyJobDay`: 09:59 → no corre y no toca la base; 10:00 → corre).
- **Integración** (base local, `npm run db:start` y `npm run test:integration`): migración sobre datos de la 008 (relleno, RF-39); **cada check nuevo rechaza su caso**: (a) descuento mayor que 0 en una visita que no cuenta, (b) `settlement_discounts` con porcentaje 0 o 101, `kind` inválido, `n` incoherente con el tipo,
  (c) `final ≠ price − descuento`; checks de `appointments` (no se puede Asistió sin liquidación, `birthday_year` solo en Asistió que cuenta); índice único del cumpleaños (dos turnos del mismo año → `23505`; Faltó lo libera); `benefit_rules` (semilla, un activo por tipo y N, formas inválidas, sin `delete`);
  `settlement_discounts` (cascada al borrar el turno, `delete` permitido, copia de valores: editar la regla no cambia lo guardado); `demo:purge`; marcar de punta a punta contra la base real (4.º corte, dos a la vez, cumpleaños, corrección);
  **Σ del detalle = `discount_cents`** (única forma de comprobarlo, §2); **conteo de sentencias** por pantalla (§5); `visitSummaries` en el borde del mes local y con una persona vinculada (005); **el snapshot de una cuenta no trae a nadie de otra** (RF-6); `blockStates`
  (propio, del titular, ninguno) y que el aviso de cumpleaños no use una consulta por persona; `forgetCustomer` con un aviso sin turno; dos ediciones de beneficios a la vez sobre la fila bloqueada (suma ≤ 100). **Los tests que editen beneficios restauran la semilla al terminar** (`afterEach`), también si fallan.
- **Componentes** (**`renderToStaticMarkup` en entorno `node`, como los de la 008; no hay jsdom en el repo**): `BenefitsSection`, `BenefitsCard` (estados), resumen de Reservar con y sin descuento (con día y sin horario), `ChargePanel` y `chargeReducer`, ficha con descuentos; barras con texto "3 de 4" (RNF-6); el precio tachado con "antes $ 18.000".
- **e2e** `tests/e2e/fidelizacion.py` (local, `playwright==1.63.0` con `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers`; turnos pasados cargados con SQL como `asistencia.py`; deja todo como estaba, incluidas las tres reglas): recorre los "Criterios de finalización" de la spec (incluido que el aviso "Cobrar" sigue a la vista al cambiar de pestaña
  y que `/t` no muestra descuentos) y saca capturas a 360 y 1440 px, en claro y oscuro.
- **Tests existentes que cambian** (T4a, T4b y T2; ninguno cambia lo que verifica): `appointments/application/attendance.test.ts` (5 `toEqual` de `MarkResult`: se suman `discountCents: 0`, `serviceName` y `discounts: []`); `tests/integration/attendance.test.ts` (los dos resultados de marcar);
  `tests/integration/attendance-schema.test.ts` (el `insert` de turnos Asistió suma las columnas nuevas). `tests/e2e/asistencia.py` no debería cambiar (el Completo del cliente de prueba 1 sin visitas previas no tiene descuento): **verificarlo** en T9a. Los fixtures de `AgendaDay.test.tsx`, `LoadTurno.test.tsx`,
  `CustomerFileView.test.tsx` y `history.test.ts` no cambian si los campos nuevos son opcionales.
- Calidad (`ub-mode`): el chequeo completo en cada tarea; `crapper src` y `dryer src`; `mutator` por archivo en `benefits.ts`, `birthday.ts`, `loyalty.ts` y `benefits-admin.ts` (si `tools/ub/` está disponible en el entorno; en la 008 no lo estaba: se corre la lista a mano y se anota).

## 8. Decisiones técnicas

| # | Decisión | Alternativa descartada |
|---|---|---|
| DT-1 | Beneficios en el módulo `pricing` (dominio.md §2); Turnos solo conoce el puerto `settle` | Módulo `loyalty` nuevo: dos módulos para la misma auditoría y la misma transacción de Ajustes; que Turnos importe Precios: capas |
| DT-2 | Visitas y progreso **calculados** contando turnos Asistió con `counts_for_benefits` (como las faltas, 008 DA-2) | Proyección `countable_visits` del diseño §3.5 y contadores: hay que mantenerlos con cada marca, corrección y vinculación (005 mueve turnos); un error los desincroniza en silencio. dominio.md §8 ya dice que el mes no se reinicia con una tarea |
| DT-3 | Liquidación en el turno (`discount_cents`, flags) + detalle en `settlement_discounts` con valores copiados | Un `jsonb` con el detalle: no se consulta ni se agrupa por regla (spec de estadísticas); solo `benefit_rule_id` sin copiar: editar la regla cambiaría el pasado (I-15) |
| DT-4 | `percent` entero 1 a 100 | `discount_bps` del diseño: no hay caso de decimales (S-3) y exige convertir en cada borde; si Colo lo pide, una migración |
| DT-5 | Reglas como filas con `deactivated_at`, tres tipos; el tipo no se edita | Columnas fijas en `schedule_settings`: no deja agregar ni cambiar el N y no guarda historia. Permitir cambiar `kind`: habría que revalidar N y margen contra otro tipo y la auditoría pierde sentido; apagar y crear otro es lo mismo con menos casos |
| DT-6 | Cada monto = `floor(base × percent / 100)` sobre el **base** y el total es la suma | Redondear el total una vez: el detalle por beneficio no sumaría al total (RNF-3). Con precios en pesos enteros no hay resto |
| DT-7 | Marcar toma `lockScheduleShared` **antes** de `get` del turno (mismo orden que reservar, reprogramar y cancelar); sin bloquear al cliente | Bloquear la fila del cliente después de `get`: orden turno → cliente contra cliente → turno de `book`, riesgo de bloqueo mutuo; no bloquear nada: RF-4 ("desde ese momento") no se garantiza |
| DT-8 | Cumpleaños una vez por año con índice único parcial `(customer_id, birthday_year)` en `appointments` | Tabla `birthday_uses` aparte: hay que borrarla a mano al corregir y puede desfasarse; solo código: no resiste dos marcas a la vez |
| DT-9 | El estimado usa la misma función pura en el servidor (agenda, ficha) y en el dispositivo (Reservar, con una foto) | Pedir al servidor en cada cambio de día o servicio: una ida y vuelta por toque con 4G lento (RNF-4 de la 001) |
| DT-10 | `benefit_next_cut` se manda en la transacción de marcar con `dedupeKey` por turno, y solo si no hay visita posterior | Paso del reloj que busca marcas recientes: otro paso y hasta un minuto de demora; hay que saber qué ya se avisó. Mandarlo siempre: un turno viejo corregido avisa un "próximo corte" que ya pasó |
| DT-11 | Aviso de cumpleaños como paso del reloj con `claimRun("birthday_week", día)` | Un job de Supabase Cron propio: otra pieza para operar; revisar sin reclamo cada minuto: 1.440 lecturas de clientes por día |
| DT-12 | Precios define `LoyaltyData` y `src/server/loyalty.ts` lo implementa con los stores de cada módulo | Precios leyendo `appointments` y `customers` con SQL: rompe "cada módulo lee solo sus tablas" y el test de arquitectura |
| DT-13 | Textos de avisos en `renderNotice` (006); la 009 solo pasa datos | Textos armados en Precios: dos lugares para los textos de avisos (como DT de la 008) |
| DT-14 | Relleno de los Asistió anteriores en la migración | Interpretar `null` como "descuento 0, cuenta" al leer: dos significados para un mismo valor y checks que no pueden ser estrictos |
| DT-15 | Beneficio "del mes" solo en la visita N exacta (S-1) y "n.º N" repetido (S-2) | `>= N` en el mes y una sola vez por vida: son las otras lecturas posibles; quedan en las decisiones pendientes |
| DT-16 | La base protege las reglas de dinero con checks de fila (`discount > 0` solo si cuenta; `final = base − descuento`; forma del detalle); Σ del detalle = total, con test de integración | Un trigger diferido que sume el detalle: lógica de negocio en la base, difícil de probar y de migrar, para un único camino de escritura |
| DT-17 | La hora del aviso de cumpleaños es la constante `BIRTHDAY_NOTICE_MINUTE` (10:00) y el día sale de `dailyJobDay` de Turnos, llamado desde `src/server` | Repetir `birthdayNoticeDay` en Precios (duplica lo que ya hacen los otros avisos de día fijo); hacerla configurable (columna, validación, campo en Ajustes y auditoría: otro alcance) |
| DT-18 | El estado del aviso "Cobrar" vive en `AgendaDay` (reducer puro, `key={day}` lo reinicia al cambiar de día) | En `MarkActions`: se desmonta con el `refresh` y el aviso desaparece justo cuando hay que verlo; en `AgendaScreen`: sobreviviría al cambio de día, que la spec no pide |
| DT-19 | "Descuentos otorgados" sale de la misma consulta agregada que el resumen de visitas (`visitSummaries`), sobre todos los turnos | Sumar `HistoryItem` de `customerHistory`: está limitado a 200 turnos (`history.ts` ~8) y daría un total falso para un cliente de muchos años; una consulta aparte: una ida y vuelta más para un dato que ya se está contando |
| DT-20 | Un solo `BenefitRulesStore` (dueño T3, con lectura y escritura) que reusa T5; puertos en archivos nuevos por tarea (`loyalty-ports.ts`, `benefits-admin-ports.ts`) | Dos stores (uno de lectura y otro de administración) o editar el `ports.ts` que ya existe: dos tareas en paralelo tocando los mismos archivos |
| DT-21 | Se acepta la ventana de despliegue (R-11): falla limpio y se despliega fuera del horario de marcar | Migración tolerante con trigger, o despliegue en dos pasos (§2.1) |

## 9. Cobertura (RF → dónde)

RF-1 → §2 semilla, §6 Ajustes · RF-2, RF-3 → §3.1 `validateBenefit`, §4.3 (incluye `KIND_CHANGE`), §2 índice único · RF-4 → DT-7, §4.2 `lockScheduleShared` + §4.3 bloqueo de ajustes ·
RF-5 → §4.3 auditoría · RF-6 → §4.3 autorización, §4.1 (mitad cliente), §6 · RF-7 a RF-10 → §3.1 `applicableDiscounts`, §2 `counts_for_benefits`, `loyaltyProfiles`, §4.2 (lee el servicio siempre) ·
RF-11 a RF-19 → §3.1 `applicableDiscounts` y `settle`, §4.2 · RF-20 a RF-22 → §4.2 correcciones, §2 índice del cumpleaños ·
RF-23 a RF-24 → §4.1 `estimateTurns` y `estimateFromSnapshot`, §6 · RF-25 → §4.2 (resultado), §6.1 · RF-26 → §6 · RF-27 a RF-32 → §3.1 `benefitProgress`, §4.1 `benefitsSnapshot`, DT-19, §6 ·
RF-33, RF-34 → §3.1 `nextCutBenefits`, §3.3, §4.2 · RF-35 a RF-37 → §3.2, §4.4, §3.3 · RF-38 → §2 arrastres, `forgetCustomer` · RF-39 → §2 relleno · RF-40 → §6 (`/t` sin cambios) ·
RNF-1 → §2 (checks, índice), DT-7, DT-8, §4.3 · RNF-2 → §3 y §7 · RNF-3 → §3.1 `settle`, DT-6 · RNF-4 → §5 · RNF-5 → §4.4 · RNF-6 → §6 · RNF-7 → §6 (`/t` no cambia), logs sin datos · RNF-8 → §2 `settlement_discounts` · RNF-9 → §2, DT-19.

## 10. Riesgos y pendientes

- **R-1. Marcar fuera de orden** puede perder un descuento (spec, caso 12): documentado, sin aviso en pantalla. Mitigación existente: "Turnos sin marcar" de la 008.
- **R-2. Corregir una visita no recalcula las demás** (S-6): puede dejar un descuento "de más" o "de menos" ya cobrado. Es una decisión de la spec, no un bug.
- **R-3. Cumpleaños doble por dos marcas simultáneas:** no puede pasar (índice único); el segundo guardado falla y se reintenta. Si Colo reclama por el mensaje, se agrega un mensaje propio.
- **R-4. Beneficios activos desde el primer deploy (S-12):** en cuanto se mergee, cada Asistió real puede salir con descuento. Antes del uso real, Colo revisa Ajustes → Beneficios (queda en la tarea persona).
- **R-5. Presupuesto de consultas:** se agregan 2 a 3 por pantalla sobre las 4 a 20 que ya hay; el ayudante de conteo de T3b lo mide. Si Reservar queda alto, se junta resumen y reglas en una consulta.
- **R-6. DESCARTADO (inalcanzable por la aplicación).** El borrador temía que vincular (005) dos clientes que usaron el cumpleaños del mismo año chocara con el índice único al mover los turnos. **Verificado el 2026-12-31:** `moveAppointments` solo mueve turnos de un cliente **sin cuenta** (`guest`, `linkable` en `linking.ts` ~32-36) a un titular o persona a cargo, y a ese cliente sin cuenta
  **nunca se le puede cargar un cumpleaños**: `birth_day`/`birth_month` solo se escriben en `updateProfile` (que `saveProfile` exige a un `holder`, `use-cases.ts` ~60), `createDependent` y `updateDependent` (personas a cargo), y se borran en `anonymize`; `createGuest` y la carga manual lo dejan en `null`. Sin cumpleaños no hay descuento de
  cumpleaños, así que los turnos que se mueven tienen `birthday_year = null` y no chocan. Solo se llegaría con SQL a mano. T3b **vuelve a comprobarlo con una búsqueda** (que esas son las únicas escrituras de `birth_day`) y, si ya no vale, reabre este riesgo; no hay escenario ni test de integración de R-6.
- **R-7. No se puede probar el 4.º corte en producción sin SQL:** la app no deja reservar en el pasado ni marcar un turno que no empezó, y producción no se toca con SQL a mano. La lógica queda probada en local (T1, T4, T9a con turnos cargados por SQL). En producción, T10 verifica el cableado (migración, Ajustes, barras en cero, "Cobrar $ 18.000" con un turno real sin
  visitas previas, cumpleaños con la fecha propia). Además, las cuentas de prueba se apagan antes del sábado (decisión del coordinador): si T10 se hace después, se usa la cuenta de Google de Colo y una de un allegado; si se hace antes, se pueden usar las de prueba.
- **R-8. La 008 T10 [persona] sigue pendiente** en producción (según MEMORY.md): la verificación de T10 de esta spec supone que marcar Asistió ya anda allá.
- **R-9. Tareas grandes:** el trabajo supera las 10 tareas que sugiere la skill; se partió en T3a/T3b, T4a/T4b, T5a/T5b y T9a/T9b y se mantiene **una sola spec** (nota en la spec y en `tasks.md`).
- **R-10. Tensión entre dos frases del análisis:** RNF-08 dice que el turno guarda el descuento "que se le mostraron al cliente" y RN-06b dice que los descuentos definitivos se calculan al marcar Asistió y que antes son "estimados". La spec sigue a RN-06b (se guarda lo calculado al marcar; es la decisión S-20). Consecuencia:
  puede haber una diferencia entre el estimado que vio el cliente y el cobrado (por ejemplo, si Colo cambió un beneficio en el medio). Gonzalo debe confirmarlo; si no, habría que congelar el estimado al reservar (otra spec).
- **R-11. Ventana de despliegue:** entre la migración y el código nuevo, marcar Asistió y corregir pueden fallar unos minutos (§2.1). **Riesgo aceptado.** Mitigación: mergear fuera del horario en que Colo marca (T10).
- **R-12. Relleno con el rol actual (S-17):** un invitado ya vinculado cuyos turnos pasaron al titular contaría como visita. Mitigación: T2 deja la consulta que cuenta los turnos Asistió en producción y T10 la pide antes del merge (solo hay datos de prueba según MEMORY.md; **no lo pude verificar desde acá**).
- **R-13. Aviso de próximo corte ya enviado:** si después el turno se corrige a Faltó, el aviso no se retira (RF-33): el cliente puede ver "Tu próximo corte tiene 10 %" cuando ya no le corresponde. Es raro (corrección dentro de 48 h) y el estimado real lo muestra Reservar al reservar.
