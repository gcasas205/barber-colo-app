# Tareas — Spec 009: Fidelización (beneficios, descuentos y progreso)

Estado: borrador (2026-12-30, pendiente de aprobación; escrito sin la entrevista de la spec: ver "Supuestos a confirmar
por Gonzalo" en [`spec.md`](spec.md)) · Plan: [`plan.md`](plan.md) · Rama: `spec/009-fidelizacion`

**Orden de implementación:** después de la 008 (que dejó el puerto `settle`) y antes de la 011 (estadísticas, que lee lo que
guarda esta spec). **Puerta antes de T1:** la 008 T1 a T9 tiene que estar en la rama base (`MarkResult`, `setMark`, `settle`,
`marked_at`, `final_price_cents`); si no coincide con lo que dice `plan.md` §1, se ajusta el plan antes de seguir.
**Cambio de esquema:** el usuario ya autorizó las migraciones y el PR sin mergear (respuesta registrada por el coordinador,
2026-12-30); igual, T2 lo deja anotado en el PR. Las migraciones las aplica el pipeline al mergear, nunca a mano.

## Olas (qué corre en paralelo)

Las tareas de una misma ola tocan **archivos distintos** y se pueden hacer en paralelo (una rama de trabajo cada una, unidas a
`spec/009-fidelizacion` al terminar la ola). Una ola no empieza hasta que terminó la anterior.

| Ola | Tareas | Por qué van juntas |
|---|---|---|
| 1 | **T1** lógica pura ∥ **T2** migración | T1 solo toca `pricing/domain`, `notifications/domain` y el kernel; T2 solo `supabase/`, `types.ts` y tests de integración de esquema |
| 2 | **T3** lecturas y puertos ∥ **T5** beneficios en Ajustes | T3 toca los stores de lectura, `src/server/loyalty.ts` y puertos; T5 la administración de reglas y `app/colo/ajustes` |
| 3 | **T4** liquidación al marcar ∥ **T6** pantallas del cliente ∥ **T8** aviso de cumpleaños y reloj | T4: módulo Turnos y `src/server/appointments.ts`; T6: `app/_beneficios`, `app/turnos`, `app/reservar`; T8: `birthday-notice`, `tick.ts`, clientes |
| 4 | **T7** agenda y ficha de Colo | Necesita el resultado de marcar (T4) y los componentes de barras (T6) |
| 5 | **T9** e2e, validación y documentos | Necesita todo lo anterior |
| 6 | **T10** [persona] despliegue y prueba | Necesita el PR aprobado |

Reglas para trabajar en paralelo:
- **`MEMORY.md` y los documentos de `docs/` los edita solo T9** (AGENTS.md pide actualizar `MEMORY.md` al terminar: cada tarea deja su aprendizaje en la
  "Nota" de su propia entrada de este archivo y T9 lo junta). Así no hay conflictos de unión entre tareas de la misma ola.
- **Puntos de edición compartidos** (cambios de una línea que se unen sin problema, pero conviene saber): `src/modules/pricing/index.ts` (T1 domina; T3, T5 y T8
  suman su línea de exportación) y `src/modules/appointments/application/ports.ts` (T3 solo agrega; T4 cambia `settle`, `setMark` y `MarkResult`).
- Orden de unión dentro de una ola: el orden numérico. Si dos ramas chocan en una línea de exportación, se conservan las dos.
- Cada tarea: tests primero (en rojo), después el código, `npm run check` en verde, un commit por tarea. Las que tocan lógica corren también
  `crapper src`, `dryer src` y `mutator` por archivo si `tools/ub/` está disponible (en la 008 no lo estaba: se anota lo que se hizo a mano).
- Varias tareas pasan los 30 minutos que sugiere la skill (T3, T4, T9 sobre todo): se mantiene el tope de 10 tareas.
- Las tareas siguen la numeración de esta lista; si se parte una, se llama T3b, T4b (como la 008).

## Tareas

- [ ] **T1. [agente] Lógica pura de beneficios y cumpleaños, y textos de los dos avisos.** RF-2, RF-7 a RF-9, RF-11 a RF-19, RF-27 a RF-29, RF-33 a RF-36 (textos), RNF-2, RNF-3
  - Archivos: crear `src/modules/pricing/domain/benefits.ts`, `benefits.test.ts`, `birthday.ts`, `birthday.test.ts`; editar `src/modules/pricing/index.ts`
    (exportar el dominio), `src/modules/notifications/domain/notice.ts`, `render.ts`, `render.test.ts`, y `src/shared/kernel/labels.ts` con su test (`monthName`, si no existe).
  - Depende de: nada (Ola 1).
  - Hecho cuando: existen las funciones con las firmas de `plan.md` §3 (`validateBenefit`, `applicableDiscounts`, `settle`, `benefitProgress`,
    `nextCutBenefits`, `monthStartOf`, `sameMonth`, `birthdayOccurrence`, `birthdayYear`, `birthdayPairsInWindow`, `birthdayNoticeDay`, `isLeapYear`);
    sus tests (primero en rojo) cubren los casos 1 a 9, 13 a 16, 19 a 21 y 26 de la spec con los precios y montos exactos de los ejemplos, los bordes
    de la ventana (00:00 y 23:30 locales), 29/2 en 2027 y 2028, el cruce de año, la suma de 100 % y el recorte de `settle`; los dos `NoticeKind` nuevos
    (`benefit_next_cut`, `birthday_week`) están en la unión con su texto en `renderNotice` (persona a cargo, uno y varios beneficios, mes, "hasta el
    sábado 9") y un test arma el peor caso contra los límites de 80 y 240 caracteres; pasan en Buenos Aires, UTC y Tokio (`npm test`);
    el test de arquitectura sigue en verde (el dominio de Precios solo importa el kernel; la unión de tipos de beneficio está repetida a propósito en `notice.ts`);
    mutator sin sobrevivientes en `benefits.ts` y `birthday.ts` (los equivalentes, anotados); `npm run check` en verde.

- [ ] **T2. [agente] Migración, tipos y pruebas del esquema.** RF-1, RF-2 (parte en la base), RF-10, RF-11, RF-14, RF-20, RF-38, RF-39, RNF-1, RNF-8, RNF-9
  - Archivos: crear `supabase/migrations/20261230100000_loyalty.sql`, `tests/integration/loyalty-schema.test.ts`; editar `src/shared/db/types.ts` (con `npm run db:types`),
    `tests/integration/attendance-schema.test.ts` (su `insert` de turnos Asistió suma `discount_cents` y `counts_for_benefits`) y `src/modules/appointments/infrastructure/appointments-store.ts`
    (**solo** `setMark`: escribe el valor transitorio `discount_cents = price − final`, `counts_for_benefits = false` y `birthday_year = null` en Asistió, y `null` en Faltó; T4 lo reemplaza).
  - Depende de: nada (Ola 1). Pedir aprobación antes de crear la migración (AGENTS.md): ya dada, anotarlo en el PR.
  - Hecho cuando: la migración de `plan.md` §2 corre con `npm run db:start` / `npx supabase db reset` y deja las tres reglas de la semilla activas; el relleno de los Asistió
    anteriores se comprobó insertando dos turnos Asistió con la base en la versión anterior (`supabase db reset --version 20261225100000`: estoy asumiendo que esa opción existe,
    verificar con `--help`) y aplicando la migración, y se anota el resultado; `npm run db:types` actualizado; `npx supabase db advisors` sin avisos nuevos; tests de integración en
    verde para: checks de `appointments` (Asistió sin liquidación falla, `final = price − descuento`, `birthday_year` solo en Asistió que cuenta), índice único del cumpleaños
    (dos turnos del mismo año → `23505`, Faltó lo libera), `benefit_rules` (semilla, un activo por tipo y N, formas inválidas, sin `delete`), `settlement_discounts` (cascada al borrar el turno,
    copia de valores, `delete` permitido), el check de `settings_changes.area` con `'beneficios'` y el de `scheduled_runs.job` con `'birthday_week'`, y `demo:purge` con turnos
    con descuento; **todos los tests de la 008 siguen en verde sin cambios** salvo el helper de `attendance-schema.test.ts`; `npm run check` en verde.

- [ ] **T3. [agente] Lecturas, puertos y composición de datos de fidelización.** RF-7 a RF-10, RF-23, RF-24, RF-27 a RF-29, RF-32, RNF-4
  - Archivos: crear `src/modules/pricing/application/ports.ts` (`LoyaltyData`, `BenefitRulesStore`), `loyalty.ts`, `loyalty.test.ts`, `src/modules/pricing/infrastructure/benefit-rules-store.ts`,
    `src/server/loyalty.ts`, `tests/integration/loyalty-reads.test.ts` y un ayudante `tests/integration/count-statements.ts`; editar `src/modules/pricing/index.ts`,
    `appointments/infrastructure/appointments-store.ts` (`visitSummaries`; `discount_cents` y `discounts` en `base()`, `customerHistory` y el día de la agenda) y
    `appointments/application/ports.ts` (**solo agregados**: `DailyJob` con `'birthday_week'`, campos opcionales `discountCents`/`discounts`, `ServiceInfo.countsForBenefits`),
    `customers/infrastructure/customers-store.ts`, `customers/application/{ports.ts,memory-store.ts}` (`loyaltyProfiles`), `customers/domain` (`accumulatesVisits`) y `customers/index.ts`.
  - Depende de: T1, T2 (Ola 2).
  - Hecho cuando: `settleAttendance`, `estimateTurns`, `benefitsSnapshot`, `estimateFromSnapshot` y `progressFromSnapshot` (`plan.md` §4.1) pasan sus tests con un `LoyaltyData`
    en memoria (casos 1, 4, 8, 22, 23 y 24 de la spec, incluyendo una persona a cargo, un invitado y un cliente cargado por Colo); `visitSummaries` (un `unnest`) devuelve
    `lifetimeBefore`, `inMonthBefore`, `lifetimeTotal`, `inMonthNow` y `birthdayYearsUsed` correctos con turnos en el borde del mes local (23:30 del 31/1 y 00:00 del 1/2) y con una
    persona vinculada (005); el ayudante cuenta las sentencias y fija el presupuesto de `plan.md` §5 (Inicio y Reservar 2, agenda 3, ficha 2, Ajustes 1) con una prueba cada uno;
    se mira el `explain` de `visitSummaries` y se anota si hizo falta un índice; el caso R-6 (vincular dos clientes con el mismo año de cumpleaños) está probado y falla como
    un rechazo entendible, no como una excepción sin manejar; `npm run check` en verde.

- [ ] **T4. [agente] Liquidación al marcar y corregir, y aviso del próximo corte.** RF-4, RF-7 a RF-22, RF-25 (resultado), RF-33, RF-34, RF-37, RNF-1, RNF-8
  - Archivos: editar `src/modules/appointments/application/{ports.ts,attendance.ts,memory-deps.ts,attendance.test.ts}`, `appointments/infrastructure/appointments-store.ts` (`setMark` real:
    update de la liquidación y delete/insert de `settlement_discounts`; se saca el valor transitorio de T2), `appointments/index.ts`, `src/server/appointments.ts` (`settle` con `settleAttendance`
    y `loyaltyDataFor(tx)`), `src/app/colo/attendance-actions.ts` (`MarkResultView` devuelve la liquidación), `tests/integration/attendance.test.ts`; crear `tests/integration/loyalty.test.ts`.
  - Depende de: T1, T3 (Ola 3).
  - Hecho cuando: con los tests primero en rojo, `markAttended` y `correctAttendance` hacen lo de `plan.md` §4.2: `lockScheduleShared` antes de `get`; arman la liquidación con `settle` (con el
    `countsForBenefits` del servicio elegido, P-17); `setMark` guarda la liquidación y su detalle; pasar a Faltó la borra y libera el cumpleaños; Faltó → Asistió se liquida con las visitas
    previas a ese turno; los demás turnos no se recalculan (casos 10 y 11); manda `benefit_next_cut` en la misma transacción con `dedupeKey` por turno y no manda si el servicio no suma,
    si es invitado o si el turno no es del mes en curso (caso 26); los casos 1 a 5, 9, 16, 17 y 25 de la spec pasan en memoria **y** contra la base real (cumpleaños doble: `23505`, y Σ del
    detalle = `discount_cents`); los 5 `toEqual` de `attendance.test.ts` y los 2 de `tests/integration/attendance.test.ts` se actualizan **solo en la forma del resultado** (`discountCents: 0`,
    `discounts: []`) y el resto de la suite de la 008 pasa sin cambios; el test de arquitectura sigue en verde (Turnos no importa Precios); `npm run check` en verde.

- [ ] **T5. [agente] Beneficios en Ajustes: casos de uso y pantalla.** RF-1 a RF-6, RNF-6
  - Archivos: crear `src/modules/pricing/application/benefits-admin.ts`, `benefits-admin.test.ts`, `src/modules/pricing/infrastructure/benefit-rules-admin.ts`, `src/app/colo/ajustes/BenefitsSection.tsx`,
    `BenefitsSection.test.tsx`, `tests/integration/benefits-admin.test.ts`; editar `src/modules/pricing/index.ts`, `src/server/settings.ts` (`benefitsAdminDeps`, con su auditoría directa como `noticeSettingsDeps`),
    `src/app/colo/ajustes/{page.tsx,actions.ts,messages.ts}`.
  - Depende de: T1, T2 (Ola 2, en paralelo con T3).
  - Hecho cuando: `listBenefits`, `saveBenefit` y `setBenefitActive` (`plan.md` §4.3) pasan sus tests en memoria (solo barbero; cada error de RF-2 con su mensaje; encender revalida suma y duplicado, RF-3;
    editar un apagado solo valida forma; auditoría `beneficios` con antes y después, RF-5) y de integración (la transacción empieza bloqueando `schedule_settings`; **dos guardados a la vez no dejan la
    suma de activos sobre 100 %**, caso 21; un beneficio apagado no se borra; editar una regla no cambia `settlement_discounts` ya guardados); la sección **Beneficios** (`#beneficios`, enlace en la barra de
    secciones) muestra las tarjetas con chip Activo/Apagado, el formulario con los límites, la línea de suma y los textos de `plan.md` §6 (vacío, "Guardando…", errores junto al campo, "No se pudo guardar. Probá de nuevo");
    360 px, objetivos de 52 px, un solo botón rojo; el cliente y el invitado no pueden llamar a las acciones (RF-6); `npm run check` en verde.

- [ ] **T6. [agente] Pantallas del cliente: Inicio y Reservar.** RF-23 (lado cliente), RF-24, RF-27 a RF-31, RNF-4, RNF-6
  - Archivos: crear `src/app/_beneficios/{BenefitsCard.tsx,BenefitProgressRow.tsx,estimate.ts}` y sus tests; editar `src/app/turnos/{page.tsx,InicioClient.tsx,turno-view.ts}` (y `InicioClient.test.tsx`),
    `src/app/reservar/{page.tsx,ReservarClient.tsx}`.
  - Depende de: T1, T3 (Ola 3, en paralelo con T4 y T8).
  - Hecho cuando: Inicio muestra **Tus beneficios** por persona con `Tally` y texto ("3 de 4 cortes este mes · Tu próximo corte tiene 10 % de descuento", "7 de 10 cortes"), la fila de cumpleaños con ícono y
    palabra (sin cumpleaños, esperando, en ventana, usado), la nota de invitado, y el precio estimado del próximo turno con el precio tachado; se oculta si no hay beneficios activos y, si falla la lectura,
    Inicio sigue sin la tarjeta; Reservar recalcula en el dispositivo el descuento y el total al cambiar persona, servicio o día (con la foto), muestra la nota de "no suma" y no agrega más de 2 consultas (medido con
    el ayudante de T3); tests de componentes para cada estado y para el resumen con y sin descuento; las barras se leen como texto (`aria-label` "3 de 4"); 360 px y 1440 px, claro y oscuro (capturas); `npm run check` en verde.
    **Estoy asumiendo (verificar):** el catálogo público de servicios ya trae `countsForBenefits` y el `TurnoView` puede llevar `serviceId`; si no, esta tarea lo agrega.

- [ ] **T7. [agente] Agenda y ficha de Colo: estimado, "Cobrar" y descuentos.** RF-23, RF-25, RF-26, RF-32, RNF-6
  - Archivos: editar `src/app/colo/{agenda-data.ts,AgendaDay.tsx,AttendanceActions.tsx,AgendaDay.test.tsx}` (y `AgendaScreen.tsx` si hace falta),
    `src/app/colo/clientes/{CustomerFileView.tsx,file-view.ts,CustomerFileView.test.tsx}`, `src/server/customer-file.ts`.
  - Depende de: T4, T6 (Ola 4).
  - Hecho cuando: la tarjeta de un turno activo muestra el estimado con su motivo (o solo el precio si no hay descuento o falla la lectura); al marcar Asistió aparece el panel **"Cobrar $ X"** con el detalle por beneficio
    (información, no un segundo botón rojo); los turnos Asistió muestran base, descuento y final en la agenda y en la ficha, y la ficha suma la sección **Beneficios** con las barras y "Descuentos otorgados: N · $ X" y el
    detalle por turno; la agenda no pasa de 3 consultas nuevas y la ficha de 2 (ayudante de T3) y sigue cargando en menos de 2 s (RNF-9 del análisis); los tests de la 008 de agenda y ficha pasan sin cambios; capturas a 360 y 1440 px,
    claro y oscuro; `npm run check` en verde.

- [ ] **T8. [agente] Aviso de cumpleaños y paso del reloj.** RF-35 a RF-38, RNF-5
  - Archivos: crear `src/modules/pricing/application/birthday-notice.ts`, `birthday-notice.test.ts`, `src/server/birthday.ts`, `tests/integration/birthday-notice.test.ts`; editar `src/server/tick.ts` (paso nuevo en `TICK_STEPS`,
    **antes** de `deliverPendingStep`; y su test si existe), `src/modules/pricing/index.ts`, `customers/infrastructure/customers-store.ts`, `customers/application/{ports.ts,memory-store.ts}` (`birthdayCandidates`).
  - Depende de: T1, T3 (Ola 3, en paralelo con T4 y T6).
  - Hecho cuando: `runBirthdayNotices` (`plan.md` §4.4) pasa sus tests en memoria con el reloj: a las 09:59 no hace nada y no toca la base; a las 10:00 avisa a las personas con cuenta cuya ventana contiene el día (incluido 29/2 en año no bisiesto
    y el cruce de año), con `appointmentId: null`, `dedupeKey` `birthday:<cliente>:<año>` y `expiresAt` al fin de la ventana; no avisa si ya usó el descuento, si no hay regla de cumpleaños activa, si no hay cumpleaños cargado o
    si no tiene cuenta (RF-37); corre una sola vez por día (`claimRun("birthday_week", día)`); un reloj que estuvo caído avisa en cuanto corre; la persona a cargo avisa al titular nombrándola; en integración, dos corridas el mismo día dejan un solo aviso y
    una baja de cliente borra su aviso de cumpleaños (se comprueba `forgetCustomer` con un aviso sin turno; si no lo borra, se corrige en `notifications` con su test, RF-38); el paso falla sin frenar a los siguientes (`runTick`); `npm run check` en verde.
    **Estoy asumiendo (verificar):** `createAppointmentsStore(trx).claimRun` se puede usar desde `src/server/birthday.ts` sin armar un `AppointmentsTx` completo; si no, se extrae un `claimRun` mínimo.

- [ ] **T9. [agente] e2e, validación RF por RF y documentos.** Todos los RF; RNF-4, RNF-7
  - Archivos: crear `tests/e2e/fidelizacion.py`; editar `MEMORY.md`, `docs/dominio.md` (cómo se redondea cada descuento, montos por beneficio, sin `countable_visits`), `docs/diseno/02-base-de-datos.md` (los desvíos de `plan.md` §2) y este archivo (notas y la tabla de validación).
  - Depende de: T4, T5, T6, T7, T8 (Ola 5).
  - Hecho cuando: `tests/e2e/fidelizacion.py <URL>` (local, `playwright==1.63.0`, turnos pasados cargados con SQL como `asistencia.py`) recorre los "Criterios de finalización" de la spec: Ajustes → Beneficios con los tres iniciales y el error de suma sobre 100 %;
    el 4.º corte del mes marcado con "Cobrar $ 16.200"; el cliente ve su barra y el aviso del próximo corte; la corrección a Faltó baja el progreso; con el cumpleaños dentro de la ventana, el aviso (el paso del reloj se invoca como en `avisos.py`) y el resumen de Reservar con descuento;
    deja todo como estaba, **incluidos los tres beneficios en sus valores iniciales**; `asistencia.py`, `turnos.py` y `avisos.py` siguen pasando (verificar que el beneficio activo no cambia sus precios); se confirma que `/t` no muestra descuentos (RNF-7); se mide marcar Asistió con 4G lento (objetivo < 1 s, RNF-4) y se anota el número real;
    tabla "RF → test que lo prueba" completa en este archivo y todos los RF con al menos un test; casos límite 1 a 30 cubiertos o con la razón por la que no; capturas a 360 y 1440 px, claro y oscuro; `MEMORY.md` actualizado (estado, decisiones, aprendizajes, máximo ~50 líneas) y los documentos con los desvíos;
    el pipeline de GitHub (`npm run check`) en verde en el PR.

- [ ] **T10. [persona] Merge, despliegue y prueba en producción.** RF-1, RF-11, RF-24, RF-25, RF-29, RF-35 (cableado); RNF-8
  - Depende de: T9 y la aprobación de Gonzalo sobre la spec.
  - Hecho cuando: el PR `spec/009-fidelizacion` está mergeado a `main`, el job `deploy` (entorno `production`, con aprobación) corrió la migración `20261230100000_loyalty.sql` sin errores y la app está desplegada; las comprobaciones del instructivo pasaron y están anotadas con fecha; los beneficios quedaron como Colo los quiere.
  - **Instructivo para Gonzalo** (nada de esto usa la base a mano ni las claves):
    1. **Antes del merge:** leé "Supuestos a confirmar por Gonzalo" en `spec.md` y confirmá con Colo, como mínimo, S-1 (descuento solo en el 4.º corte del mes), S-7 (los clientes que él carga acumulan), S-12 (los tres beneficios arrancan **activos**), S-18 (los clientes de siempre empiezan en "0 de 10") y S-20 (se cobra lo calculado al marcar, no lo mostrado al reservar). Si alguna respuesta cambia, avisá antes de mergear: se ajusta la spec, no el despliegue.
    2. **Merge:** aprobá el PR y mergealo (el pipeline corre `npm run check`, aplica la migración con `supabase db push` y despliega; el `deploy` pide tu aprobación en el entorno `production`). **No apliques la migración a mano**: si la tabla de historial no la registra, el deploy se corta (pasó con `20261225100000`, MEMORY.md).
    3. **Ajustes → Beneficios** (`/colo/ajustes#beneficios`, entrando como Colo): tienen que estar los tres: "4.º corte del mes · 10 %", "Corte n.º 10 · 15 %", "Cumpleaños · 15 % · 3 días antes y 3 después", todos Activos. Probá que cambiar "Corte n.º 10" a 95 % da el error "Los beneficios activos no pueden sumar más de 100 %. Con este sumarían 120 %" (95 % + 10 % + 15 % de los otros dos) y que no guardó; dejalo en 15 %.
    4. **Como cliente** (con la cuenta de Google de un allegado, o una de prueba si todavía están): en Inicio, la tarjeta **Tus beneficios** dice "0 de 4 cortes este mes" y "0 de 10 cortes"; en Reservar el resumen muestra el precio sin descuento.
    5. **Marcar un turno real como Asistió** (Colo): el panel dice "Cobrar $ 18.000" (un Corte, sin descuento) y la ficha del cliente lo muestra con base, descuento 0 y final. Si el turno es de Claritos, no suma y no mueve las barras.
    6. **Cumpleaños:** en Perfil de esa cuenta cargá **la fecha de hoy** como cumpleaños. Inicio tiene que decir "Esta semana tu corte tiene 15 % de descuento" y el resumen de Reservar (un día de la semana) "Descuento −$ 2.700". El aviso "Esta semana es tu cumpleaños" llega a la campana en la próxima revisión diaria (a partir de las 10:00; si ya pasó la de hoy, mañana). Después **borrá el cumpleaños de prueba** o dejá el real.
    7. **Interruptor de emergencia:** si algo sale mal con un cobro, apagá los tres beneficios desde Ajustes: la liquidación vuelve a ser el precio base, como antes de la 009 (los turnos ya marcados no cambian). No toques la base.
    8. **Qué no se puede probar acá:** el 4.º corte del mes en producción (la app no deja marcar turnos que no empezaron ni cargarlos en el pasado); está probado en el e2e local de T9. Dejá anotado qué se vio y las capturas en este archivo; si algo falla, no sigas: avisale al coordinador con la captura.
    9. Pendiente de otras specs que afecta esta prueba: la **T10 de la 008** (marcar Asistió en producción, según `MEMORY.md`) tiene que estar hecha antes de este paso 5; si no lo está, hacela primero.

## Validación RF por RF (se completa en T9)

| RF | Test que lo prueba |
|---|---|
| (T9 completa esta tabla con el nombre de cada test) | |
