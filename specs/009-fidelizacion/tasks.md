# Tareas — Spec 009: Fidelización (beneficios, descuentos y progreso)

Estado: **Borrador — implementada bajo supuestos, pendiente de aprobación** (escrito el 2026-12-30 sin la entrevista de la spec;
corregido el 2026-12-31 tras la revisión QA) · Spec: [`spec.md`](spec.md) · Plan: [`plan.md`](plan.md) · Rama: `spec/009-fidelizacion`

**Dudas abiertas: ocho, sin responder.** Gonzalo (dueño del producto) no estaba disponible: S-1, S-4, S-7, S-10, S-12, S-15, S-18 y S-20 son
`[NECESITA ACLARACIÓN]` (lista completa, con su valor por defecto y lo que cuesta cambiarla, en "Decisiones que necesita Gonzalo antes de mergear" de
`spec.md`). Las tareas de código avanzan con los valores por defecto; **el PR no se mergea ni se despliega sin esas respuestas** (T10).

**Cambio de esquema:** el 2026-12-30 Gonzalo eligió, en la pregunta "Migraciones y PR", la opción **"Sí: migraciones y PR sin mergear"** (ramas `spec/NNN-…`, un PR
por spec, sin mergear). T2 lo anota en el PR. Las migraciones las aplica el pipeline al mergear, nunca a mano.

**Una sola spec, más de diez tareas.** La skill sugiere hasta diez; acá hay **14 entradas** (T1, T2, T3a, T3b, T4a, T4b, T5a, T5b, T6, T7, T8, T9a, T9b, T10) y se mantiene **una sola spec**:
todo depende de las mismas reglas de beneficio y del mismo cambio en la base; dos specs obligarían a desplegar un esquema sin uso entre una y otra. Cada entrada sigue con sus tests
primero y su "Hecho cuando", y se parte para que ninguna sea de un día entero (aun así varias pasan los 30 minutos de la skill: se anota en la nota de la tarea si hace falta partirla otra vez).

## Puertas (antes de empezar cada ola)

- **Puerta 1 (antes de T1):** la 008 T1 a T9 está en la rama base (`MarkResult`, `setMark`, `settle`, `marked_at`, `final_price_cents`). Verificado el 2026-12-31 en esta rama: existe
  `supabase/migrations/20261217100100_attendance.sql` y el puerto `settle`. Si algo no coincide con `plan.md` §1, se ajusta el plan antes de seguir.
- **Puerta 2 (antes de T5b, T6 y T7, las que tocan pantallas):** los agentes de pulido B, C y D están **integrados** en la rama base (tocan `InicioClient`, `ReservarClient`, `AgendaDay`, `AttendanceActions`, `CustomerFileView` y Ajustes: sin esto hay
  choques de unión), **y** el agente A ya integró `src/ui/BenefitProgress` y `src/ui/PriceBreakdown` (y la mejora de `Tally`). T6 y T7 **consumen** esos componentes; no crean filas de progreso propias. Si falta alguno, la tarea espera (no lo reimplementa).
- **Puerta 3 (antes de T10):** PR aprobado por Gonzalo **y** las ocho decisiones respondidas (o confirmadas como están).

## Olas (qué corre en paralelo y qué toca cada tarea)

Las tareas de una misma ola tocan **archivos distintos** (si dos aparecen juntas en una celda, es un error de este cuadro: se corrige acá antes de empezar). Una ola no empieza hasta terminar la anterior. En una ola, cada tarea trabaja en su rama y se une a
`spec/009-fidelizacion` al terminar, en orden numérico.

| Ola | Tareas | Qué toca cada una (disjunto dentro de la ola) |
|---|---|---|
| **A** (sin pantallas) | **T1** ∥ **T2** | T1: `pricing/domain/*`, `notifications/domain/{notice,render}*`, `shared/kernel/labels*`, `pricing/index.ts` (solo exportar el dominio). T2: `supabase/migrations/20261230100000_loyalty.sql`, `shared/db/types.ts`, `tests/integration/{loyalty-schema,attendance-schema}.test.ts`, `appointments-store.ts` (solo `setMark` transitorio) |
| **B** (sin pantallas) | **T3a** → **T3b** | T3a: `pricing/application/{loyalty-ports,loyalty,memory-loyalty}*`, los tres archivos vacíos de reserva (`benefits-admin.ts`, `benefits-admin-ports.ts`, `birthday-notice.ts`) y **todas** las líneas de `pricing/index.ts`. T3b: `pricing/infrastructure/benefit-rules-store.ts`, `src/server/loyalty.ts`, `appointments/infrastructure/appointments-store.ts` (lecturas), `appointments/application/ports.ts` (**solo agregados**), `customers/*` (`loyaltyProfiles`, `accumulatesVisits`), `tests/integration/{loyalty-reads,loyalty-fixtures,count-statements}*` |
| **C** (sin pantallas) | **T4a** → **T4b** ∥ **T8** ∥ **T5a** | T4a: `appointments/application/{ports,attendance,memory-deps,attendance.test}.ts`, `appointments/index.ts`. T4b: `appointments-store.ts` (`setMark` real), `src/server/appointments.ts`, `src/app/colo/attendance-actions.ts` (campo opcional: no toca ninguna pantalla), `tests/integration/{attendance,loyalty}.test.ts`. T8: `pricing/application/birthday-notice*`, `src/server/{birthday,tick}.ts`, `customers/{infrastructure/customers-store,application/ports,application/memory-store}` (`birthdayCandidates`), `conduct/{infrastructure/conduct-store,application/ports,index}` (`blockStates`), `tests/integration/birthday-notice.test.ts`. T5a: `pricing/application/{benefits-admin,benefits-admin-ports}*`, `src/server/settings.ts` (`benefitsAdminDeps`), `tests/integration/benefits-admin.test.ts` |
| **D** (pantallas, tras la Puerta 2) | **T5b** ∥ **T6** | T5b: `src/app/colo/ajustes/{BenefitsSection,page,actions,messages}*`. T6: `src/app/_beneficios/{BenefitsCard,estimate}*`, `src/app/turnos/{page,InicioClient,turno-view}*`, `src/app/reservar/{page,ReservarClient}*` |
| **E** (pantallas) | **T7** | `src/app/colo/{agenda-data,AgendaDay,AttendanceActions,charge-state,ChargePanel}*`, `src/app/colo/clientes/{CustomerFileView,file-view}*`, `src/server/customer-file.ts` (usa `BenefitsCard` de T6) |
| **F** | **T9a** → **T9b** | T9a: `tests/e2e/fidelizacion.py` y las capturas. T9b: `MEMORY.md`, `docs/{analisis,dominio}.md`, `docs/diseno/02-base-de-datos.md` y la tabla de este archivo |
| **G** | **T10** [persona] | Merge, despliegue y prueba (Puerta 3) |

**Cómo se evitan los choques (verificado en el código el 2026-12-31).** `src/modules/pricing/application/ports.ts` **ya existe** (`ServiceCatalog`, `ServiceAdmin`, `ServiceAdminDeps`): ninguna tarea lo edita; los puertos nuevos van en archivos propios
(`loyalty-ports.ts` de T3a, `benefits-admin-ports.ts` de T5a). **T3a crea de antemano** los tres archivos de reserva (`export {}`) y **todas** las líneas de exportación de `pricing/index.ts`, así T5a y T8 solo llenan su archivo y no tocan el índice. El `BenefitRulesStore`
(lectura y escritura) es de **T3**; T5a lo reusa. Los cambios de `appointments/application/ports.ts` que **no** son de marcar (`DailyJob` con `'birthday_week'`, `ServiceInfo.countsForBenefits`, campos opcionales de lectura, `visitSummaries`) los hace **T3b**, en la ola B; T4a, en la ola C, solo cambia `settle`, `setMark` y `MarkResult`.

Reglas para trabajar en paralelo:
- **`MEMORY.md` y los documentos de `docs/` los edita solo T9b** (AGENTS.md pide actualizar `MEMORY.md` al terminar: cada tarea deja su aprendizaje en la "Nota" de su propia entrada y T9b lo junta).
- Cada tarea: tests primero (en rojo), después el código, `npm run check` en verde, un commit por tarea. Las que tocan lógica corren también `crapper src`, `dryer src` y `mutator` por archivo si `tools/ub/` está disponible (en la 008 no lo estaba: se anota lo que se hizo a mano).
- Todo test de integración que **edite beneficios restaura la semilla** (los tres iniciales, activos) al terminar, también si falla (`afterEach`), con el ayudante `restoreBenefitSeed` de T3b.
- Los componentes se prueban con `renderToStaticMarkup` en entorno `node`, como los de la 008 (**no hay jsdom ni testing-library**: usarlos exige una dependencia nueva y AGENTS.md manda preguntar antes).

## Tareas

- [x] **T1. [agente] Lógica pura de beneficios y cumpleaños, y textos de los dos avisos.** RF-2, RF-7 a RF-9, RF-11 a RF-19, RF-27 a RF-29, RF-33 a RF-36 (textos), RNF-2, RNF-3
  - Archivos: crear `src/modules/pricing/domain/benefits.ts`, `benefits.test.ts`, `birthday.ts`, `birthday.test.ts`; editar `src/modules/pricing/index.ts` (**solo** exportar el dominio), `src/modules/notifications/domain/notice.ts`, `render.ts`, `render.test.ts`, y `src/shared/kernel/labels.ts` con su test (`monthName`: **no existe**, verificado).
  - Depende de: Puerta 1 (Ola A).
  - Hecho cuando: existen las funciones con las firmas de `plan.md` §3 (`validateBenefit`, `benefitLabel`, `applicableDiscounts`, `settle`, `benefitProgress`, `nextCutBenefits`, `monthStartOf`, `sameMonth`, `birthdayOccurrence`, `birthdayYear`,
    `birthdayWindow`, `birthdayPairsInWindow`, `isLeapYear` y la constante `BIRTHDAY_NOTICE_MINUTE` = 10:00; **no** existe `birthdayNoticeDay`); sus tests (primero en rojo) cubren los casos 1 a 9, 13 a 16, 19 a 21, 26, 33, 35 y 38 (la parte de `nextCutBenefits`) con los precios y montos exactos de los ejemplos, los bordes de la ventana
    (00:00 y 23:30 locales), 29/2 en 2027 y 2028, el cruce de año, la suma de 100 %, el recorte de `settle`, y el caso 20 con **2 visitas → "próximo corte" y 3 → "completó"**; `nextCutBenefits` devuelve `[]` si `lifetimeTotal − lifetimeBefore > 0`; **`birthdayWindow` devuelve `{ from, to, expiresAt }` donde `to` es el último día inclusive y `expiresAt` las 00:00 locales del día siguiente (`instantAt(addDays(to, 1), 0)`): el test verifica que
    `localDateOf(new Date(expiresAt.getTime() − 1))` es `to`, que `localDateOf(expiresAt)` es el día siguiente, y que el texto "hasta el sábado 9" sale de `to` (nunca se deriva el día de `expiresAt`), en Buenos Aires, UTC y Tokio**; los dos `NoticeKind` nuevos
    (`benefit_next_cut`, `birthday_week`) están en la unión con su texto en `renderNotice` (persona a cargo, uno y varios beneficios, mes, `windowEnd` como `LocalDate`; **`until` no se toca**: ya significa otra cosa) y un test arma el peor caso contra los límites de 80 y 240 caracteres; pasan en Buenos Aires, UTC y Tokio (`npm test`);
    el test de arquitectura sigue en verde (el dominio de Precios solo importa el kernel; la unión de tipos de beneficio está repetida a propósito en `notice.ts`); mutator sin sobrevivientes en `benefits.ts` y `birthday.ts` (los equivalentes, anotados); `npm run check` en verde.
  - Nota (2026-12-31): hecha. El agente anterior dejó el código en el commit `616ec54` ("wip", sin verificar); esta pasada lo revisó RF por RF
    contra la spec y el plan sin encontrar defectos, así que **no cambió código de producción**; la evidencia es esta. (1) Rojo: los 18 tests nuevos de `render.test.ts` y
    `labels.test.ts` fallan contra las versiones anteriores de `render.ts`, `notice.ts` y `labels.ts` (`git checkout 5d40a5f -- …`), y pasan con las actuales; `benefits.ts`
    y `birthday.ts` no existían antes. (2) Verde, en este orden: `npm run lint` y `npm run typecheck` sin errores; `npx vitest run` 153 archivos / 1867 tests; `npm run test:tz`
    (UTC y Asia/Tokyo) 144 archivos / 1787 tests cada una, con `tests/architecture.test.ts` incluido (el dominio de Precios solo importa el kernel y `./birthday`; el de Avisos, el kernel).
    (3) **ub-mode no se corrió: `tools/ub/` no existe en la nube** (no hay crapper, dryer ni mutator). En su lugar se hizo a mano, **sin sustituirlo**: 69 mutaciones puntuales
    (`<=` por `<`, `floor` por `round`, `+1` de las visitas previas, bordes de la ventana, `expiresAt`, 29/2, topes de `BENEFIT_LIMITS`, orden de los tipos, textos) sobre
    `benefits.ts`, `birthday.ts`, `render.ts` y `labels.ts`: las suites mataron 67 (uno de los scripts tuvo además 1 mutación sin coincidencia, no contada) y sobrevivieron 2,
    **equivalentes**: `inMonthNow === rule.n − 1` contra `>=` (el `completed` de `inMonthNow >= n` se evalúa antes) y `done === rule.n − 1` contra `>=` (`done = total % n` nunca pasa de n − 1).
    Sigue pendiente el mutator real y `crapper`/`dryer` en una máquina con `tools/ub/`. (4) No corrió `npm run build` (no pedido en esta pasada; lo corre `npm run check` en T2 y el CI).
    Asumido, sin decidir nada de producto: `nextCutBenefits` recibe `thisCounts` y el llamador (T4a) debe ya incluir "la persona acumula" (el invitado no avisa); `render` toma `percent` tal cual
    (T4a pasa el total de `benefits`); `NoticeBenefit` no se exporta desde `notifications/index.ts` (T1 no lo pedía; si T4a lo necesita, se agrega ahí).
    Pregunta para Gonzalo (sin decidir, rige la spec): terminada la ventana de cumpleaños, `benefitProgress` devuelve `upcoming` con las fechas del **año siguiente** ("Pronto"), por
    RF-29 literal; la spec no dice si conviene mostrar "Pronto" faltando casi un año.

- [ ] **T2. [agente] Migración, tipos y pruebas del esquema.** RF-1, RF-2 (parte en la base), RF-10, RF-11, RF-14, RF-18, RF-20, RF-38, RF-39, RNF-1, RNF-3, RNF-8, RNF-9
  - Archivos: crear `supabase/migrations/20261230100000_loyalty.sql`, `tests/integration/loyalty-schema.test.ts`; editar `src/shared/db/types.ts` (con `npm run db:types`), `tests/integration/attendance-schema.test.ts` (su `insert` de turnos Asistió suma `discount_cents` y `counts_for_benefits`)
    y `src/modules/appointments/infrastructure/appointments-store.ts` (**solo** `setMark`: escribe el valor transitorio `discount_cents = price − final`, `counts_for_benefits = false` y `birthday_year = null` en Asistió, y `null` en Faltó; T4b lo reemplaza).
  - Depende de: Puerta 1 (Ola A). El cambio de esquema está autorizado (cita arriba): anotarlo en la descripción del PR.
  - Hecho cuando: la migración de `plan.md` §2 corre con `npm run db:start` / `npx supabase db reset` y deja las tres reglas de la semilla activas; **los checks protegen el dinero** y cada uno tiene su test que lo rechaza: `appointments_discount_counts` (descuento > 0 en una visita que no cuenta),
    `appointments_discount_amount` (`final_price_cents ≠ price_cents − discount_cents`, con `final_price_cents` nulo explícito), `appointments_settlement_detail`, `appointments_birthday_year`, y en `settlement_discounts`: `percent` 0 y 101, `kind` inválido, `n` incoherente con el tipo (cumpleaños con `n`, o "del mes" sin `n`), `amount_cents` 0 o negativo; todos con `is not null` explícito
    (MEMORY.md: un `null` pasa un `check`); índice único del cumpleaños (dos turnos del mismo año → `23505`, Faltó lo libera); `benefit_rules` (semilla, un activo por tipo y N, formas inválidas, sin `delete`); `settlement_discounts` (cascada al borrar el turno, copia de valores: editar la regla no cambia lo guardado, `delete` permitido); el check de `settings_changes.area` con `'beneficios'` y el de `scheduled_runs.job` con
    `'birthday_week'` (se confirma el nombre de ese check con `\d` antes del `drop constraint`); `demo:purge` con turnos con descuento. **Se deja anotado por qué Σ del detalle = `discount_cents` no es un check** (una fila no suma otras filas): la prueba la hace T4b.
    **Relleno (RF-39, S-17):** se comprobó insertando dos turnos Asistió con la base en la versión anterior (`supabase db reset --version 20261225100000`: **estoy asumiendo que esa opción existe, verificar con `--help`**) y aplicando la migración, y se anota el resultado.
    **Verificación previa al despliegue (riesgo R-12):** el relleno calcula `counts_for_benefits` con el rol **actual** del cliente, así que un invitado ya vinculado cuyos turnos pasaron al titular contaría. T2 deja en la descripción del PR una **consulta de solo lectura** que cuenta los turnos Asistió y cuántos son de clientes que hoy son invitados
    (algo como `select count(*) as total, count(*) filter (where c.role = 'guest') as de_invitados from app.appointments a join app.customers c on c.id = a.customer_id where a.status = 'attended'`; **estoy asumiendo los nombres de columna, T2 los confirma contra la migración de clientes**) y qué hacer con la respuesta; T10 la pide antes del merge. Un test fija la conducta documentada.
    `npm run db:types` actualizado; `npx supabase db advisors` sin avisos nuevos; **todos los tests de la 008 siguen en verde sin cambios** salvo el helper de `attendance-schema.test.ts`; `npm run check` en verde.

- [ ] **T3a. [agente] Puertos y casos de uso de lectura con almacén en memoria.** RF-7 a RF-9, RF-23, RF-24, RF-27 a RF-31 (cálculo), RF-6 (mitad cliente, nivel foto), RNF-2, RNF-4
  - Archivos: crear `src/modules/pricing/application/loyalty-ports.ts` (`LoyaltyData`, `BenefitRulesStore`, `BenefitsSnapshot`, tipos de apoyo), `loyalty.ts`, `loyalty.test.ts`, `memory-loyalty.ts` (doble en memoria de `LoyaltyData` y `BenefitRulesStore`, para los tests de T4a, T5a y T8);
    crear tres **archivos de reserva** (`export {}`): `benefits-admin.ts`, `benefits-admin-ports.ts`, `birthday-notice.ts`; editar `src/modules/pricing/index.ts` (**todas** las líneas de exportación de la capa de aplicación, incluidas las de los archivos de reserva, y `export type * from` de los dos archivos de puertos nuevos).
  - Depende de: T1 (Ola B).
  - Hecho cuando: `settleAttendance`, `estimateTurns`, `benefitsSnapshot`, `estimateFromSnapshot` y `progressFromSnapshot` (`plan.md` §4.1) pasan sus tests con el doble en memoria (casos 1, 4, 8, 22, 23 y 24 de la spec, incluyendo una persona a cargo, un invitado y un cliente cargado por Colo); `benefitsSnapshot` y `estimateTurns`
    **no incluyen ni consultan** a quien no acumula ni a un `customerId` vacío o que no es UUID (el invitado sin datos aparece con `customerId: ""` en `people`, `turnos/page.tsx` ~53: el test lo cubre y verifica que **no se llama a la base** si no queda ninguna llave); un test de que la foto de una cuenta
    **solo trae a las personas que se le pasaron** (RF-6, mitad cliente); `progressFromSnapshot` deja `inMonthNow` en 0 si el mes de `now` es posterior al de `asOf`; los archivos de reserva compilan y `pricing/index.ts` ya exporta todo lo que van a llenar T5a y T8; el test de arquitectura sigue en verde (la aplicación de Precios no importa `kysely` ni `next`); `npm run check` en verde.

- [ ] **T3b. [agente] Lecturas reales, composición y conteo de consultas.** RF-7 a RF-10, RF-23, RF-24, RF-27 a RF-29, RF-32, RF-6 (mitad cliente), RNF-4
  - Archivos: crear `src/modules/pricing/infrastructure/benefit-rules-store.ts` (el `BenefitRulesStore` real, de **lectura y escritura**: lo reusa T5a; las escrituras de `insert`/`update`/`setActive` van en `guarded()` para que el `23505` del índice único se devuelva como `"DUPLICATE"`),
    `src/server/loyalty.ts` (`loyaltyData(db)` y `loyaltyDataFor(tx)`), `tests/integration/loyalty-reads.test.ts`, `tests/integration/count-statements.ts` (ayudante que cuenta sentencias), `tests/integration/loyalty-fixtures.ts` (`restoreBenefitSeed`, carga de visitas por SQL);
    editar `appointments/infrastructure/appointments-store.ts` (`visitSummaries`: un `unnest`, ignora llaves que no son UUID como `marksOf`; `s.counts_for_benefits` en `base()` —cero consultas—; `discount_cents` y `discounts` en `base()`, `customerHistory` y el día de la agenda),
    `appointments/application/ports.ts` (**solo agregados**: `DailyJob` con `'birthday_week'`, `ServiceInfo.countsForBenefits`, `Appointment.serviceCountsForBenefits?` y campos opcionales `discountCents?`/`discounts?`, `visitSummaries`),
    `customers/infrastructure/customers-store.ts`, `customers/application/{ports.ts,memory-store.ts}` (`loyaltyProfiles`), `customers/domain` (`accumulatesVisits`: acumula todo menos el invitado que se registró solo, S-7) y `customers/index.ts`.
  - Depende de: T2, T3a (Ola B).
  - Hecho cuando: `visitSummaries` devuelve `lifetimeBefore`, `inMonthBefore`, `lifetimeTotal`, `inMonthNow`, `birthdayYearsUsed` y los **descuentos otorgados (cantidad y monto, sobre todos los turnos)** correctos con turnos en el borde del mes local (23:30 del 31/1 y 00:00 del 1/2) y con una persona vinculada (005); ignora los ids inválidos;
    el ayudante cuenta las sentencias y **fija el presupuesto de `plan.md` §5** (Inicio 2 —invitado: 1—, Reservar 2, agenda 3, ficha **3**, Ajustes 1 por `read`) con una prueba cada uno, y deja escrito el número real de la marca (el "+6" del plan es una estimación); se mira el `explain` de `visitSummaries` y se anota si hizo falta un índice
    (solo se agrega si hace falta); **RF-6, mitad cliente, contra la base:** con dos cuentas con visitas, la foto de A no contiene a nadie de B; **R-6 (confirmación de una línea):** una búsqueda en el código confirma que `birth_day`/`birth_month` solo se escriben en `updateProfile`, `createDependent` y `updateDependent` (ninguna acepta un cliente sin cuenta) y en `anonymize`;
    si es así, se anota "R-6 inalcanzable" en la nota de la tarea **y no se agrega ningún escenario ni test de vinculación**; si ya no vale, se reabre el riesgo y se avisa; `customers`: `loyaltyProfiles` y `accumulatesVisits` con sus tests (el invitado que se registró solo no acumula; el cargado por Colo, sí); `npm run check` en verde.

- [ ] **T4a. [agente] Liquidación al marcar y corregir, en memoria.** RF-4, RF-7 a RF-22, RF-25 (resultado), RF-33, RF-34, RF-37, RNF-1
  - Archivos: editar `src/modules/appointments/application/{ports.ts,attendance.ts,memory-deps.ts,attendance.test.ts}` y `appointments/index.ts` (exportar `Settlement`). Los puertos de Precios no se importan: Turnos solo ve `settle` (`plan.md` §4.2).
  - Depende de: T1, T3b (Ola C).
  - Hecho cuando: con los tests primero en rojo, `markAttended` y `correctAttendance` hacen lo de `plan.md` §4.2: `lockScheduleShared` **antes** de `get` (un test del orden de llamadas; hoy la 008 no lo toma); **lee `tx.service(a.serviceId)` aunque el servicio no cambie** (un doble que cuenta llamadas) y usa su `countsForBenefits`;
    arman la liquidación con `settle` (con el `countsForBenefits` del servicio elegido, P-17); `setMark` recibe la liquidación; pasar a Faltó la borra y libera el cumpleaños; Faltó → Asistió se liquida con las visitas previas a ese turno; los demás turnos no se recalculan (casos 10 y 11); manda `benefit_next_cut` en la misma transacción con `dedupeKey` por turno y **no** manda si el servicio no suma,
    si es invitado, si el turno no es del mes en curso (caso 26) **o si ya hay una visita posterior al turno** (`nextCut` vacío, caso 38); un aviso ya enviado no se retira al corregir a Faltó; los casos 9, 10, 11, 16, 17, 25, 34 y 38 pasan en memoria; el resultado `MarkResult` lleva `serviceName`, `discountCents` y `discounts`;
    los 5 `toEqual` de `attendance.test.ts` se actualizan **solo en la forma del resultado** (`discountCents: 0`, `serviceName`, `discounts: []`) y el resto de la suite de la 008 pasa sin cambios; el test de arquitectura sigue en verde (Turnos no importa Precios); `npm run check` en verde.

- [ ] **T4b. [agente] Liquidación al marcar y corregir, contra la base y el servidor.** RF-4, RF-11, RF-14, RF-17, RF-20 a RF-22, RF-25 (resultado), RNF-1, RNF-3, RNF-8
  - Archivos: editar `src/modules/appointments/infrastructure/appointments-store.ts` (`setMark` real: update de la liquidación y `delete`/`insert` de `settlement_discounts`; `birthday_year` solo si el descuento de cumpleaños quedó en el detalle; se saca el valor transitorio de T2),
    `src/server/appointments.ts` (`settle` con `settleAttendance(loyaltyDataFor(tx))`; `service()` devuelve `countsForBenefits`), `src/app/colo/attendance-actions.ts` (`MarkResultView` pasa a `{ ok: true; settlement?: SettlementView }`: **campo opcional**, así ninguna pantalla cambia en esta ola; `SettlementView` en `plan.md` §4.2),
    `tests/integration/attendance.test.ts`; crear `tests/integration/loyalty.test.ts`.
  - Depende de: T4a (Ola C).
  - Hecho cuando: con los tests primero en rojo, los casos 1 a 5, 9, 16, 17, 25 y 34 de la spec pasan **contra la base real**: cumpleaños doble → `23505` (el segundo guardado falla limpio y al reintentar el año ya figura usado, R-3), **Σ del detalle = `discount_cents`** en cada turno de la prueba (la única forma de comprobarlo, `plan.md` §2), `final = base − descuento`
    y la copia de valores (editar la regla después no cambia lo guardado); corregir a Faltó borra el detalle y libera el año; se mide con el ayudante de T3b cuántas sentencias hace marcar y se anota el número real (**el "+6" del plan es una estimación**); los 2 resultados de `tests/integration/attendance.test.ts` se actualizan solo en la forma;
    los tests de integración que editan beneficios **restauran la semilla**; si `tests/integration/settings.test.ts` tiene un patrón de dos conexiones, se prueba que marcar espera una edición de Ajustes en curso (**estoy asumiendo que existe: verificar; si no, el orden queda probado en memoria por T4a y se anota**); `npm run check` en verde.

- [ ] **T5a. [agente] Beneficios en Ajustes: casos de uso y composición.** RF-1 a RF-6, RNF-1
  - Archivos: llenar (eran de reserva) `src/modules/pricing/application/benefits-admin.ts` y `benefits-admin-ports.ts`; crear `benefits-admin.test.ts`; editar `src/server/settings.ts` (`benefitsAdminDeps`, con su auditoría directa como `noticeSettingsDeps`; reusa el `BenefitRulesStore` real de T3b, **no crea otro**);
    crear `tests/integration/benefits-admin.test.ts`. No toca `pricing/index.ts` (T3a ya lo dejó completo) ni `pricing/application/ports.ts`.
  - Depende de: T3b (Ola C, en paralelo con T4 y T8).
  - Hecho cuando: `listBenefits`, `saveBenefit` y `setBenefitActive` (`plan.md` §4.3) pasan sus tests en memoria (solo barbero; cada error de RF-2 con su código; **cambiar el tipo al editar da `KIND_CHANGE`**; encender revalida suma y duplicado, RF-3; editar un apagado solo valida forma; auditoría `beneficios` con antes y después, RF-5) y de integración:
    **`listBenefits` va por `read`: una sentencia, sin transacción y sin `for update`** (se comprueba con el ayudante de T3b y que una lectura **no espera** a una reserva ni a una marca en curso); `saveBenefit`/`setBenefitActive` corren en una transacción que **empieza bloqueando `schedule_settings … for update`**; **dos guardados a la vez no dejan la suma de activos sobre 100 %** (caso 21);
    un beneficio apagado no se borra; editar una regla no cambia `settlement_discounts` ya guardados; el cliente y el invitado no pueden usar los casos de uso (RF-6); los tests **restauran la semilla**; `npm run check` en verde.

- [ ] **T5b. [agente] Beneficios en Ajustes: pantalla.** RF-1 a RF-6, RNF-6
  - Archivos: crear `src/app/colo/ajustes/BenefitsSection.tsx`, `BenefitsSection.test.tsx`; editar `src/app/colo/ajustes/{page.tsx,actions.ts,messages.ts}`.
  - Depende de: T5a y la **Puerta 2** (Ola D, en paralelo con T6).
  - Hecho cuando: la sección **Beneficios** (`#beneficios`, enlace en la barra de secciones) muestra las tarjetas con el chip **Activo/Apagado** (ícono y palabra), el formulario con los límites, **el tipo no editable al editar**, la línea fija de suma y **el peor caso** ("Si un mismo corte cumple todos a la vez, el descuento llega a 40 %: un Corte de $ 18.000 sale $ 10.800.",
    calculado con `settle` y no escrito a mano) y los textos de `plan.md` §6 (vacío, "Guardando…", errores junto al campo, el de suma pasada de 100 % con el total, "No se pudo guardar. Probá de nuevo."); **chip:** se usa `src/ui/Chip.tsx` si ya está integrado; si no, un `StateChip` local de pocas líneas con los tonos de `StatusMark` (**no** se usa `StatusMark`: es de estados de turno) y una nota para reemplazarlo; 360 px, objetivos de 52 px, un solo botón rojo;
    tests de marcado estático de cada estado; capturas a 360 y 1440 px, claro y oscuro; `npm run check` en verde.

- [ ] **T6. [agente] Pantallas del cliente: Inicio y Reservar.** RF-23 (lado cliente), RF-24, RF-27 a RF-31, RF-6 (mitad cliente, pantalla), RF-30, RNF-4, RNF-6
  - Archivos: crear `src/app/_beneficios/{BenefitsCard.tsx,estimate.ts}` y sus tests (**solo la composición**; las filas son `src/ui/BenefitProgress` y el desglose `src/ui/PriceBreakdown`: **no** se crea `BenefitProgressRow`); editar `src/app/turnos/{page.tsx,InicioClient.tsx,turno-view.ts}` (y `InicioClient.test.tsx`), `src/app/reservar/{page.tsx,ReservarClient.tsx}`.
  - Depende de: T3b y la **Puerta 2** (Ola D, en paralelo con T5b).
  - Hecho cuando: Inicio muestra **Tus beneficios** por persona con `BenefitProgress` y el texto de la spec ("3 de 4 cortes este mes · Tu próximo corte tiene 10 % de descuento", "7 de 10 cortes"), la fila de cumpleaños con ícono y palabra y **los textos exactos de RF-29** (sin cargar con el enlace "Cargá tu cumpleaños en tu Perfil" de **52 px**, esperando con las fechas, en ventana "hasta el sábado 9", usado); **el invitado con beneficios activos ve solo la nota; sin beneficios activos nadie ve tarjeta ni nota (caso 32)**; el próximo turno
    muestra el precio base tachado con texto accesible ("antes $ 18.000"), el final y "estimado", **con el flag del servicio que ya trae `base()`** (`TurnoView` suma `countsForBenefits`; `serviceId` ya está, verificado); **`BenefitsCard` usa el `now` que Inicio ya renueva cada 30 s (`InicioClient.tsx` ~66-72)**: un test con `now` pasado el 1.º del mes siguiente muestra "0 de 4" sin pedir nada al servidor (RF-30);
    si falla la lectura, Inicio sigue sin la tarjeta; **Reservar muestra el estimado apenas hay persona, servicio y día, sin horario** (hoy `Summary` no recibe el día: se le pasa), también al **reprogramar** (precio congelado del turno y día nuevo), con la nota de "no suma", y no agrega más de 2 consultas (medido con el ayudante de T3b);
    la página arma `people` **solo** con el perfil del actor y sus personas a cargo y no hay parámetro que reciba un `customerId` ajeno (RF-6, mitad cliente: test del armado de `people` y paso del e2e de T9a); tests de marcado estático de cada estado y del resumen con y sin descuento; barras con texto "3 de 4" (`aria-label`); 360 px y 1440 px, claro y oscuro (capturas); `npm run check` en verde.

- [ ] **T7. [agente] Agenda y ficha de Colo: estimado, aviso "Cobrar" y descuentos.** RF-23, RF-25, RF-26, RF-30, RF-32, RNF-6
  - Archivos: editar `src/app/colo/{agenda-data.ts,AgendaDay.tsx,AttendanceActions.tsx,AgendaDay.test.tsx}` (y `AgendaScreen.tsx` solo si hace falta), `src/app/colo/clientes/{CustomerFileView.tsx,file-view.ts,CustomerFileView.test.tsx}`, `src/server/customer-file.ts`;
    crear `src/app/colo/{charge-state.ts,charge-state.test.ts,ChargePanel.tsx,ChargePanel.test.tsx}`.
  - Depende de: T4b, T6 y la **Puerta 2** (Ola E).
  - Hecho cuando: la tarjeta de un turno activo muestra el estimado con su motivo (o solo el precio base si no hay descuento o falla la lectura); **el aviso "Cobrar $ X" (RF-25, `plan.md` §6.1):** el estado vive en `AgendaDay` (`useReducer(chargeReducer)`), no en `MarkActions` (que se desmonta al cambiar el turno de pestaña);
    `useAct(onChanged, onSettled?)` llama `onSettled(settlement)` antes de `onChanged()` y `MarkActions` y `CorrectAction` (al corregir **a Asistió**) lo reciben; **el aviso sigue a la vista al cambiar de pestaña y al actualizarse la agenda** y desaparece con "Listo", con otro turno marcado (gana el último), con una corrección a Faltó de ese turno o al cambiar de día (`key={day}`);
    muestra "Cobrar $ X", el detalle por beneficio con `PriceBreakdown` y el descuento total; **"Cobrar $ 0"** con descuento del 100 % (caso 33); es información: ningún segundo botón `principal`; tests: `charge-state.test.ts` (el reducer: reemplaza, cierra, anula por turno, ignora otro) y `ChargePanel.test.tsx` (marcado estático: monto, detalle, "Cobrar $ 0", sin botón `principal`, "Listo" de 52 px)
    (el ciclo de vida del componente lo cubre el e2e de T9a: **no hay jsdom**); **los textos de `CorrectAction` pasan a "¿No vino? Se borran el cobro y los descuentos, y se le avisa la falta." y "¿Vino? Se calcula el cobro con los descuentos que correspondan."** (con su test); los turnos Asistió muestran base, descuento y final en la agenda y en la ficha;
    la ficha suma **Beneficios** (barras con `BenefitsCard`), "Descuentos otorgados: N · $ X" **desde la consulta agregada de T3b (todos los turnos, no los 200 del historial)**, y el detalle por turno con `PriceBreakdown`; la agenda no pasa de 3 consultas nuevas y la ficha de 3 (ayudante de T3b) y sigue cargando en menos de 2 s (RNF-9 del análisis);
    los tests de la 008 de agenda y ficha pasan sin cambios; capturas a 360 y 1440 px, claro y oscuro; `npm run check` en verde.

- [ ] **T8. [agente] Aviso de cumpleaños y paso del reloj.** RF-35 a RF-38, RNF-5
  - Archivos: llenar (era de reserva) `src/modules/pricing/application/birthday-notice.ts`; crear `birthday-notice.test.ts`, `src/server/birthday.ts`, `tests/integration/birthday-notice.test.ts`; editar `src/server/tick.ts` (paso nuevo en `TICK_STEPS`, **antes** de `deliverPendingStep`; y su test si existe),
    `customers/infrastructure/customers-store.ts`, `customers/application/{ports.ts,memory-store.ts}` (`birthdayCandidates`), `conduct/infrastructure/conduct-store.ts`, `conduct/application/ports.ts` y `conduct/index.ts` (`blockStates(ids)`).
    No toca `pricing/index.ts`.
  - Depende de: T1, T3b (Ola C, en paralelo con T4 y T5a).
  - Hecho cuando: `src/server/birthday.ts` calcula `day = dailyJobDay(now, BIRTHDAY_NOTICE_MINUTE)` (de Turnos: **no** se repite la lógica) y le pasa **`day`** a `runBirthdayNotices(deps, { day, now })`; a las 09:59 `day` es `null` y **no se toca la base**; a las 10:00 corre (un test con el reloj, también en UTC y Tokio);
    avisa a las personas con cuenta cuya ventana contiene el día (incluido 29/2 en año no bisiesto y el cruce de año), con `appointmentId: null`, `dedupeKey` `birthday:<cliente>:<año>`, `data.windowEnd = to` y `expiresAt` = las 00:00 del día siguiente a `to`; no avisa si ya usó el descuento, si no hay regla de cumpleaños activa, si no hay cumpleaños cargado ni si no tiene cuenta (RF-37);
    **no avisa a una persona bloqueada, propia o de su titular (S-15, RF-36, caso 37)**: se agrega a Conducta **`blockStates(ids)`** (**una consulta para todos los candidatos**, con la misma forma que `blockState` y la regla pura `eligibility`; **hoy el reloj no consulta bloqueos y no existe una consulta en lote**, verificado) y el test de integración cuenta las sentencias para confirmar que **no hay una consulta por persona**;
    corre una sola vez por día (`claimRun("birthday_week", día)`); un reloj que estuvo caído avisa en cuanto corre; la persona a cargo avisa al titular nombrándola; en integración, dos corridas el mismo día dejan un solo aviso y una baja de cliente borra su aviso de cumpleaños (se comprueba `forgetCustomer` con un aviso sin turno: **verificado** que cubre `customer_id`; el test lo fija, RF-38);
    el paso falla sin frenar a los siguientes (`runTick`); los tests de integración restauran la semilla; `npm run check` en verde.
    **Estoy asumiendo (verificar):** `createAppointmentsStore(trx).claimRun` se puede usar desde `src/server/birthday.ts` sin armar un `AppointmentsTx` completo; si no, se extrae un `claimRun` mínimo.

- [ ] **T9a. [agente] Prueba e2e de punta a punta y capturas.** Todos los RF de pantalla; RF-6, RF-25, RF-40; RNF-4, RNF-7
  - Archivos: crear `tests/e2e/fidelizacion.py`; capturas en la carpeta que usan los otros e2e.
  - Depende de: T5b, T6, T7, T8 (Ola F).
  - Hecho cuando: `tests/e2e/fidelizacion.py <URL>` (local, `playwright==1.63.0` con `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers`, turnos pasados cargados con SQL como `asistencia.py`) recorre los "Criterios de finalización" de la spec: Ajustes → Beneficios con los tres iniciales y el error de suma sobre 100 %; el 4.º corte del mes marcado con "Cobrar $ 16.200" **que sigue a la vista al cambiar de pestaña y al actualizarse la agenda**, y que desaparece con "Listo";
    el cliente ve su barra y el aviso del próximo corte; **una segunda cuenta de prueba no ve nada de la primera (RF-6)**; la corrección a Faltó baja el progreso; con el cumpleaños dentro de la ventana, el aviso (el paso del reloj se invoca como en `avisos.py`) y el resumen de Reservar con descuento **sin elegir horario**; un invitado con beneficios activos ve solo la nota; **`/t#token` y el mensaje de WhatsApp muestran solo el precio base (RF-40)**;
    deja todo como estaba, **incluidos los tres beneficios en sus valores iniciales**; `asistencia.py`, `turnos.py` y `avisos.py` siguen pasando (**verificar** que el beneficio activo no cambia sus precios: el Completo del cliente de prueba 1 sin visitas previas no tiene descuento); se mide marcar Asistió con 4G lento (objetivo < 1 s, RNF-4) y se anota el número real; capturas a 360 y 1440 px, claro y oscuro.

- [ ] **T9b. [agente] Validación RF por RF y documentos.** Todos los RF
  - Archivos: editar `MEMORY.md` (estado, decisiones, aprendizajes; máximo ~50 líneas), `docs/analisis.md` (los **cuatro desvíos** de "Cambios respecto del análisis" de la spec: RN-21 y §9 con el piso de 100 %, RN-23 y RF-32 con el cumpleaños como estado, RF-08 con el estimado en el resumen, RNF-08 con "calculado al marcar"; y renombrar la spec de estadísticas, "011" ya es `specs/011-ingreso-google`),
    `docs/dominio.md` (cómo se redondea cada descuento, montos por beneficio, sin `countable_visits`), `docs/diseno/02-base-de-datos.md` (los desvíos de `plan.md` §2) y este archivo (notas y la tabla de validación).
  - Depende de: T9a (Ola F).
  - Hecho cuando: la tabla "RF → test que lo prueba" de abajo está completa con el nombre real de cada test y **todos los RF tienen al menos un test**; casos límite 1 a 41 cubiertos o con la razón por la que no; `docs/analisis.md` dice lo mismo que la spec en los cuatro puntos; `MEMORY.md` actualizado; las "Notas" de las tareas juntadas; el pipeline de GitHub (`npm run check`) en verde en el PR.

- [ ] **T10. [persona] Merge, despliegue y prueba en producción.** RF-1, RF-11, RF-24, RF-25, RF-29, RF-35 (cableado); RNF-8
  - Depende de: T9b y la **Puerta 3** (aprobación de Gonzalo y las ocho decisiones respondidas).
  - Hecho cuando: el PR `spec/009-fidelizacion` está mergeado a `main`, el job `deploy` (entorno `production`, con aprobación) corrió la migración `20261230100000_loyalty.sql` sin errores y la app está desplegada; las comprobaciones del instructivo pasaron y están anotadas con fecha; los beneficios quedaron como Colo los quiere.
  - **Instructivo para Gonzalo** (nada de esto usa la base a mano ni las claves):
    1. **Antes del merge, las ocho decisiones.** Leé "Decisiones que necesita Gonzalo antes de mergear" en `spec.md` (S-1, S-4, S-7, S-10, S-12, S-15, S-18 y S-20) y respondé cada una; para S-12 y S-18 conviene hablarlo antes con Colo. Si una respuesta cambia, avisá **antes** de mergear: se ajusta la spec y el código afectado, no el despliegue. Sin las respuestas no se mergea.
    2. **Antes del merge, contá los turnos ya marcados.** La migración rellena los Asistió anteriores con descuento 0 y los cuenta como visitas según el rol **actual** del cliente (R-12). Pedí a quien tenga acceso de lectura que corra la consulta que dejó T2 en la descripción del PR (o preguntale a Colo cuántos turnos marcó Asistió hasta hoy). MEMORY.md dice que en producción solo hay datos de prueba: **no lo pude verificar**.
       Si hay turnos reales de invitados que después se vincularon, avisá antes de mergear.
    3. **Cuándo mergear.** El pipeline migra **antes** de desplegar: durante unos minutos (**no medidos; verificar en este despliegue**) la versión vieja de la app corre contra la base nueva y **marcar Asistió o corregir una marca falla** ("No se pudo guardar. Probá de nuevo."; no queda nada a medias). **Mergeá cuando Colo no esté marcando turnos** y avisale.
    4. **Merge:** aprobá el PR y mergealo (el pipeline corre `npm run check`, aplica la migración con `supabase db push` y despliega; el `deploy` pide tu aprobación en el entorno `production`). **No apliques la migración a mano**: si la tabla de historial no la registra, el deploy se corta (pasó con `20261225100000`, MEMORY.md).
    5. **Ajustes → Beneficios** (`/colo/ajustes#beneficios`, entrando como Colo): tienen que estar los tres, todos Activos: "4.º corte del mes · 10 %", "Corte n.º 10 · 15 %", "Cumpleaños · 15 % · 3 días antes y 3 después". Probá que cambiar "Corte n.º 10" a 95 % da el error "Los beneficios activos no pueden sumar más de 100 %. Con este sumarían 120 %" (95 + 10 + 15) y que no guardó; **dejalo en 15 %**.
    6. **Como cliente** (con la cuenta de Google de un allegado; las cuentas de prueba se apagan antes del sábado): en Inicio, la tarjeta **Tus beneficios** dice "0 de 4 cortes este mes" y "0 de 10 cortes"; en Reservar, con persona, servicio y día elegidos (sin horario), el resumen muestra el precio sin descuento.
    7. **Marcar un turno real como Asistió** (Colo): el aviso dice "Cobrar $ 18.000" (un Corte sin descuento) y sigue a la vista al cambiar de pestaña; la ficha lo muestra con base, descuento 0 y final. Si el turno es de Claritos, no suma y no mueve las barras.
       **Ojo:** si esa persona ya tiene visitas anteriores (por ejemplo un cliente de prueba que ya vino), **"Cobrar $ 16.200" puede ser correcto**: es el 4.º corte del mes o el corte n.º 10 con su descuento. Mirá el detalle antes de dar por roto el cálculo.
    8. **Cumpleaños, con cuidado.** En Perfil de **tu propia cuenta** o de una cuenta de prueba cargá **la fecha de hoy** como cumpleaños. Inicio tiene que decir "Tu corte tiene 15 % de descuento hasta el …" (con el día en que termina la ventana) y el resumen de Reservar (un día dentro de la ventana) "Descuento −$ 2.700". El aviso "Tu cumpleaños tiene descuento" llega a la campana en la próxima revisión diaria
       (a partir de las 10:00; si ya pasó la de hoy, mañana). **No lo hagas en la cuenta de un familiar o cliente real:** el aviso es un **push de verdad** a su celular, y si Colo marca Asistió un turno suyo dentro de la ventana, **se gasta el descuento de cumpleaños de ese año** (uno por cumpleaños) con un cumpleaños inventado. Después **borrá el cumpleaños de prueba** o dejá el real.
    9. **Interruptor de emergencia:** si algo sale mal con un cobro, apagá los tres beneficios desde Ajustes: la liquidación vuelve a ser el precio base, como antes de la 009 (los turnos ya marcados no cambian). No toques la base.
    10. **Qué no se puede probar acá:** el 4.º corte del mes en producción (la app no deja marcar turnos que no empezaron ni cargarlos en el pasado); está probado en el e2e local de T9a. Dejá anotado qué se vio y las capturas en este archivo; si algo falla, no sigas: avisale al coordinador con la captura.
    11. Pendiente de otras specs que afecta esta prueba: la **T10 de la 008** (marcar Asistió en producción, según `MEMORY.md`) tiene que estar hecha antes del paso 7; si no lo está, hacela primero.

## Validación RF por RF (la completa T9b)

"Prueba prevista" es el archivo donde lo prueba cada tarea; T9b la reemplaza por el nombre real de cada test.

| RF | Prueba prevista |
|---|---|
| RF-1 | T2 `loyalty-schema.test.ts` (semilla); T5b pantalla |
| RF-2, RF-3 | T1 `benefits.test.ts` (`validateBenefit`); T5a `benefits-admin.test.ts` (incluye `KIND_CHANGE`) |
| RF-4 | T4a (orden del bloqueo); T4b `loyalty.test.ts` |
| RF-5 | T5a `benefits-admin.test.ts` (auditoría) |
| RF-6 | T5a (solo barbero); T3a y T3b (foto de una cuenta no trae a otra); T6 (armado de `people`); T9a (segunda cuenta) |
| RF-7 a RF-10 | T1 `benefits.test.ts`; T3a `loyalty.test.ts`; T3b `customers` (`accumulatesVisits`); T4a (lee el servicio siempre) |
| RF-11 a RF-19 | T1 `benefits.test.ts`; T4a `attendance.test.ts`; T4b `loyalty.test.ts` (base real, Σ del detalle) |
| RF-20 a RF-22 | T4a; T4b `loyalty.test.ts` |
| RF-23, RF-24 | T3a `estimateFromSnapshot`; T6 `estimate.test.ts`; T7 `AgendaDay.test.tsx` |
| RF-25 | T4a/T4b (resultado); T7 `charge-state.test.ts` y `ChargePanel.test.tsx`; T9a (persiste al cambiar de pestaña) |
| RF-26 | T7 `AgendaDay.test.tsx` y `CustomerFileView.test.tsx` |
| RF-27 a RF-29 | T1 `benefitProgress`; T6 `BenefitsCard.test.tsx` |
| RF-30 | T3a `loyalty.test.ts` (`inMonthNow` en 0 con otro mes); T6 (`now` posterior al 1.º) |
| RF-31 | T6 `BenefitsCard.test.tsx` (invitado; sin beneficios activos) |
| RF-32 | T3b `loyalty-reads.test.ts` (descuentos otorgados); T7 `CustomerFileView.test.tsx` |
| RF-33, RF-34 | T1 `nextCutBenefits`; T4a `attendance.test.ts` |
| RF-35 a RF-37 | T1 `birthdayWindow`/`render.test.ts`; T8 `birthday-notice.test.ts` e integración (bloqueados) |
| RF-38 | T2 `demo:purge`; T8 (`forgetCustomer` con aviso sin turno) |
| RF-39 | T2 `loyalty-schema.test.ts` (relleno) |
| RF-40 | T9a (`/t` y WhatsApp) |
| RNF-1 a RNF-9 | T2 (checks), T3b (conteo de sentencias), T4b (Σ del detalle, tiempo), T1 (husos), T9a (4G lento, capturas) |
