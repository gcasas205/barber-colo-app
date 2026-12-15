# Tareas — Spec 008: Asistencia, faltas seguidas, aprobación, bloqueo e historial

Estado: borrador (2026-12-14, pendiente de aprobación; alineado con la 006 y la 007 el 2026-12-14) · Plan:
[`plan.md`](plan.md) · Rama: `spec/008-asistencia-faltas`

**Orden de implementación: 005 → 006 → 007 → 008.** **Puerta antes de T1:** la 006 y la 007 están en `main` y la
rama sale de ahí. Esta spec usa de la 006 el contrato de su plan §4 (`Notifier`, `NoticeKind`, `NOTICE_ACTIONS`,
`TICK_STEPS`) y de la 007 los estados `unconfirmed`/`released`, el actor `system`, la regla del motivo,
`ACTIVE_STATUSES`, `canTransition` y `setStatusIf` (`plan.md` §1). Si algo no coincide con lo que quedó en `main`,
se ajusta el plan antes de seguir.

- [x] **T1. [agente] Lógica pura: conducta, asistencia, aprobación, pestañas y textos de avisos.** RF-1, RF-6, RF-7, RF-8, RF-11 a RF-15, RF-22, RF-25, RF-26, RNF-2
  - Hecho cuando: existen `src/modules/conduct/domain/conduct.ts` (+ `index.ts`) y
    `src/modules/appointments/domain/attendance.ts` con las firmas de `plan.md` §3; los cinco `NoticeKind` de la
    008 están en la unión de la 006 con su texto en `renderNotice`; sus tests cubren los casos 1 a 7, 15 y 18 con
    los bordes exactos (inicio, 48 h, 2 h, 1 h) y los textos (persona a cargo, con y sin motivo, 1, 2 y 3 faltas), y
    pasan en Buenos Aires, UTC y Tokio (`npm test`); mutator sin sobrevivientes en `conduct.ts` y `attendance.ts`;
    `npm run check` en verde.
  - Nota (2026-12-14): hecha en paralelo con la 006 (T2 a T4) y la T1 de la 007, antes de la puerta (Gonzalo delegó
    y dio las specs por aprobadas). `conduct.ts` + `conduct/index.ts`, `attendance.ts`, con sus tests (casos 1 a 7,
    9, 10, 15, 17 y 18; bordes exactos de inicio, 48 h, 2 h y 1 h). Asumido:
    - **Los cinco `NoticeKind` pasan a T1b** (abajo): `notice.ts` y `render.ts` los modifica también la T1 de la
      007 y tocarlos ahora choca al unir.
    - **Estados de la 007 y la 008 declarados en `attendance.ts`** (`AttendanceStatus` = `AppointmentStatus` +
      `unconfirmed`, `released`, `pending_approval`, `rejected`, `attended`, `no_show`) para no tocar `policy.ts`
      mientras la 007 lo cambia; las firmas usan `AttendanceStatus` en lugar de `AppointmentStatus`. Cuando T2 sume
      los estados a `policy.ts`, `AttendanceStatus` pasa a ser un alias (o se borra).
    - `attendance.ts` no se exporta todavía desde `appointments/index.ts` (lo edita la 007): lo suma T3, que lo usa.
    - `earliestStart` recibe `Exclude<Eligibility, "blocked">`: un bloqueado no tiene primer horario (`book` lo frena
      antes). Con aprobación usa la **mayor** de las dos anticipaciones de los ajustes (nunca antes que la común).
    - Nuevo `attendanceBase(turn, chosen)` (la "liquidación con P-17" del pedido): mismo servicio → precio congelado
      aunque hoy valga otro; otro servicio → precio de hoy del nuevo; falla si no son centavos enteros ≥ 0. El precio
      final lo sigue dando el puerto `settle` (T3).
    - `currentAppointment` y `unmarkedByDay` cuentan solo los que se pueden marcar (Reservado, Confirmado, Sin
      confirmar): un Por aprobar en curso ya venció (RF-15). `overlapping` no filtra por estado (los activos los trae
      `activeOverlapping`), excluye tocarse en el borde y ordena por inicio. `validateBlockNote` junta espacios como
      `validateBarberReason`.
    - **Pendiente:** crapper, dryer y mutator no están en `tools/ub/` en este entorno (como en la 006 T1). Se corrió
      a mano una lista de 31 mutantes de bordes, condiciones y orden: murieron todos menos dos equivalentes en
      `consecutiveNoShows` (el `-Infinity` y el filtro por `no_show`), que se borraron por código muerto.
- [x] **T1b. [agente] Textos de los cinco avisos de la 008** (separada de T1 el 2026-12-14). RF-7, RF-12 a RF-15
  - Hecho cuando: con la T1 de la 007 ya unida, `no_show_recorded`, `approval_requested`, `booking_approved`,
    `booking_rejected` y `booking_expired` están en `NoticeKind` con su texto en `renderNotice` (`plan.md` §3.3) y
    sus tests en `render.test.ts` (persona a cargo, mayúsculas, con y sin motivo, `count` 1, 2 y 3); `npm run check`
    en verde. Va antes de T3.
  - Nota (2026-12-15): hecha. Asumido: los textos de `plan.md` §3.3 con título propio ("Faltaste a tu turno", "Tus
    reservas las aprueba Colo", "Turno por aprobar", "Colo aprobó tu turno", "Colo no pudo aceptar tu turno", "Colo no
    llegó a aprobar tu turno"); con 2 o más faltas el texto dice "(van N seguidas)"; con persona a cargo, en tercera
    persona ("Si llega a 3 faltas seguidas, sus…"). Rechazado dice "no quedó reservado" (no "se canceló": nunca estuvo
    reservado).
- [x] **T2. [agente] Migraciones, tipos y `pending_approval` en la lista de activos.** RF-2, RF-5, RF-10, RF-11, RF-18, RNF-1
  - Hecho cuando: `20261217100000_attendance_enums.sql` (solo los valores nuevos de la 008, sin repetir los de la
    007) y `20261217100100_attendance.sql` corren con `npx supabase db reset`; `npm run db:types` actualizado;
    `npx supabase db advisors` sin avisos nuevos; tests de integración en verde para: exclusión con un Por aprobar,
    `check` de liquidación y `marked_at`, índice único del bloqueo abierto y grants sin `delete`; `ACTIVE_STATUSES`
    suma `pending_approval` y el test de arquitectura de la 007 sigue en verde; `canTransition` suma las
    transiciones de la 008; `demo:purge` y `anonymize` contemplan `customer_blocks`. Pedir aprobación antes de crear
    las migraciones (AGENTS.md: cambio de esquema).
  - Nota (2026-12-15): hecha (cambio de esquema autorizado por Gonzalo al delegar). Migraciones
    `20261217100000_attendance_enums.sql` y `20261217100100_attendance.sql` como `plan.md` §2, más
    `customer_blocks_order` (desbloqueo después del bloqueo) e índices de las FK de servicio del historial (advisors
    sin avisos). Tests en `tests/integration/attendance-schema.test.ts`. Asumido:
    - `AttendanceStatus` se borró: `policy.ts` tiene `AppointmentStatus` completo y `MarkStatus`; `attendance.ts` se
      exporta desde `appointments/index.ts` (con `isMarkable`, que excluye Por aprobar).
    - Transiciones de la 008: Por aprobar → Por aprobar (reprogramar), Reservado/Confirmado (aprobar), Rechazado y
      Cancelado (nunca tarde, DA-15); activos sin Por aprobar → Asistió/Faltó; Asistió ↔ Faltó (corrección).
    - `initialStatus(start, now, eligibility)` devuelve `pending_approval` si requiere aprobación (aunque falte < 1 h).
    - `StatusMark` suma `rejected` ya en T2 (el tipo lo exige al compilar).
    - La baja borra la nota con `createConductStore(trx).forgetBlockNotes` dentro de `customersStore` (server);
      `demo:purge` borra los bloqueos de prueba antes que los clientes.
- [x] **T3. [agente] Marcar Asistió / No vino y corregir (casos de uso).** RF-1 a RF-10, RF-31
  - Hecho cuando: `appointments/application/attendance.ts` con `markAttended`, `markNoShow` y `correctAttendance`;
    puerto `settle` (devuelve el precio base) cableado en `src/server/appointments.ts` y `notify` usado como lo dejó
    la 007 (`notifierFor(tx)`); tests en memoria de los casos 9, 10, 16, 17, 19 y 20, avisos mandados (cuenta,
    invitado, persona a cargo → titular) y `no_recipient` (sin cuenta); integración: dos marcas a la vez dejan una
    sola; `npm run check` en verde.
  - Nota (2026-12-15): hecha. `application/attendance.ts` (tests en memoria) y `tests/integration/attendance.test.ts`
    (caso 16, aviso solo con cuenta, caso 9 con corrección). Asumido:
    - Puertos nuevos `marksOf`, `setMark`, `activeOverlapping` y `settle` (`settle` lo arma `src/server/appointments.ts`
      con precio final = base). `Appointment` suma `markedAt` y `finalPriceCents` (en `FRESH_MARKS`); el evento suma
      `serviceChange` opcional (los cuatro datos del cambio de servicio).
    - Las faltas seguidas para el aviso se cuentan con `consecutiveNoShows` de `@/modules/conduct` (dentro de la misma
      transacción, después de guardar la marca).
    - `dedupeKey` del aviso de falta = `no_show_recorded:<id>:<hora de la marca o corrección>` (el puerto `addEvent`
      no devuelve el id del evento).
    - Corregir a la misma marca devuelve `SAME_MARK` (no cambia nada); para cambiar solo el servicio de un Asistió hay
      que pasar por Faltó (caso raro, no está en la spec).
    - Con el servicio cambiado también cambian la hora de fin y el precio base del turno (DA-13); la base no frena el
      choque porque el turno ya no está activo al quedar Asistió.
    - crapper, dryer y mutator siguen sin estar en `tools/ub/` en este entorno: no se corrieron.
- [x] **T4. [agente] Reservas con habilitación, aprobar, rechazar, acción Aprobar y vencimiento automático.** RF-11 a RF-17, RF-19, RF-21, RF-31, RF-32
  - Hecho cuando: `book`, `rescheduleCore`, `cancelCore` y `bookByBarber` usan `eligibilityOf` y
    `approval_min_notice_minutes`; `approval.ts` con `approveBooking` (rechaza si ya venció), `rejectBooking` y
    `expirePendingApprovals` (una transacción por reserva) insertado en `TICK_STEPS` de la 006 antes de
    `deliverPendingStep`; `approve` registrado en `NOTICE_ACTIONS` y `reject` sin handler; `AppointmentFact` con
    `status` para que un `booked` Por aprobar no avise `appointment_booked`; tests en memoria de los casos 6, 7, 8,
    11, 12, 21, 23, 24 y 25; integración: dos corridas superpuestas del paso no rechazan ni avisan dos veces;
    `npm run check` en verde.
  - Nota (2026-12-15): hecha. `application/approval.ts` (tests en memoria con los casos 6, 7, 8, 11, 12, 21, 24 y 25,
    RF-16, RF-21 y RF-31), `approveHandler` en `NOTICE_ACTIONS` y `expirePendingApprovalsStep` en `TICK_STEPS` (antes de
    `deliverPending`); integración: dos corridas del vencimiento a la vez (un solo evento y un solo aviso) y
    habilitación con faltas y bloqueo. Asumido:
    - Puertos `eligibilityOf` (lo arma `src/server/appointments.ts` con `createConductStore(tx).blockState` y
      `consecutiveNoShows` de las marcas), `bookingNotice`, `pendingApprovalCandidates` y `lockPendingApproval`.
    - `getBookingEligibility` devuelve `minNoticeMinutes` ya resuelto (la mayor de las dos si requiere aprobación); un
      bloqueado usa la común. `book` responde `BLOCKED` (texto en `turno-text.ts`) y `SLOT_TAKEN` si el horario
      está antes de la anticipación que le toca.
    - Por aprobar nunca es tarde: ni al cancelar (DA-15) ni al reprogramar (por coherencia). Reprogramar exige la
      anticipación de aprobación y conserva el estado.
    - `AppointmentFact.status` (opcional) y `appointmentFact` lo lee: un `booked` Por aprobar no avisa
      `appointment_booked`. Los demás avisos de la 006 (cancelar o mover un Por aprobar) siguen igual.
    - `dedupeKey` de `approval_requested` = `approval_requested:<id>:<slotSetAt>` (reprogramar no vuelve a pedir:
      el `notify` se hace solo al reservar).
    - Aprobar desde la notificación con error (vencida, ya decidida) abre `/colo?dia=<día del turno>`.
- [x] **T5. [agente] Conducta: bloquear y desbloquear, y ficha del cliente (casos de uso).** RF-18 a RF-20, RF-27, RF-31
  - Hecho cuando: `conduct/application/blocks.ts`, `conduct/infrastructure/conduct-store.ts` y
    `src/server/customer-file.ts` (`getCustomerFile`); tests en memoria de los casos 12, 13 y 14 y de los conteos de la
    ficha (asistencias, faltas, cancelaciones y reprogramaciones tarde, faltas seguidas); integración del bloqueo con
    titular y persona a cargo; `tests/architecture.test.ts` en verde con el módulo nuevo.
  - Nota (2026-12-15): hecha. `conduct/application/{ports,blocks,memory-store}.ts`, `conduct-store.ts` completo,
    `src/server/conduct.ts` (`conductDeps`), `appointments/application/history.ts` (`getCustomerHistory`, con
    `historyCounts` puro en `attendance.ts`) y `src/server/customer-file.ts`; integración en
    `tests/integration/conduct.test.ts`. Asumido:
    - `blockCustomer` no devuelve el turno futuro (Conducta no lee Turnos): la ficha trae `upcoming` y la pantalla lo
      muestra después de bloquear (RF-20). Errores: `ALREADY_BLOCKED`, `NOT_BLOCKED`, `NOTE_LENGTH`, `NOT_FOUND`.
    - La ficha se arma con lecturas en orden, no en una sola transacción (solo lee; el pool tiene una conexión).
    - El historial trae hasta 200 turnos. Caso 13: las faltas siguen porque la vinculación de la 005 mueve los
      turnos a la cuenta (test en memoria).
- [x] **T6. [agente] Agenda: pestañas con número, tarjetas, chips y aviso de días sin marcar (solo lectura).** RF-22, RF-23, RF-26, RF-28
  - Hecho cuando: `getDayAgenda` devuelve todos los turnos del día con su pestaña y números; `/colo` muestra las tres
    pestañas accesibles (`tablist`, flechas del teclado), tarjetas con `StatusMark` (suma `rejected`) y enlace a la
    ficha, conservando las marcas y botones de la 006 y la 007, y el aviso "Turnos sin marcar"; tests de
    componentes (pestaña vacía, caso 22, caso 15); capturas a 360 px y 1440 px, claro y oscuro.
  - Nota (2026-12-15): hecha. `getDayAgenda` devuelve `items` (todos los del día local, con `tab`), `counts`,
    `current` y `unmarkedDays` (puerto `unmarkedBefore`, con `MARKABLE_STATUSES` de `attendance.ts`); `AgendaDay` con
    `tablist` (flechas, Inicio y Fin), `TurnoItem` con "Ver ficha", precio final y sin Mover/Cancelar fuera de
    Próximos; aviso "Turnos sin marcar" en `AgendaScreen`. El caso 15 lo cubre `unmarkedByDay`/`localDateOf` (T1) y
    el filtro por día local de `getDayAgenda`. Asumido: las capturas se hacen una sola vez con la T7 y el e2e (pedido de
    Gonzalo de ahorrar); `StatusMark` ya tenía `rejected` desde T2.
- [x] **T7. [agente] Agenda: "Ahora" y acciones (Asistió, No vino, otro servicio, corregir, aprobar, rechazar).** RF-1 a RF-5, RF-8, RF-12 a RF-14, RF-24, RF-25, RF-32
  - Hecho cuando: acciones del servidor conectadas a T3 y T4; chapa "Ahora" con un solo botón rojo (Asistió); hoja de
    cambio de servicio con el aviso de choque y "Marcar igual"; "Corregir" solo dentro de las 48 h;
    `?rechazar=<id>` abre la hoja de rechazo sin rechazar al cargar; sin "Eliminar"; tests de componentes; marcar
    tarda menos de 1 s con 4G lento en local (RNF-4); capturas a 360 px.
  - Nota (2026-12-15): hecha. `attendance-actions.ts` (acciones del servidor) y `AttendanceActions.tsx`
    (`MarkActions`, `CorrectAction`, `ApprovalActions`, contexto `AgendaServices` con los servicios de "Cargar
    turno"); `AgendaDay` muestra la chapa "Ahora" (borde y barra roja, Asistió `principal`) arriba de las pestañas;
    `/colo?rechazar=<id>` abre el rechazo. Asumido:
    - El turno de "Ahora" también queda en Próximos (los números no cambian), ahí con botones secundarios y sin
      Mover/Cancelar en la chapa.
    - "Corregir" pasa a la marca contraria con una confirmación; corregir a Asistió usa el servicio del turno (para
      otro servicio, P-17 al marcar).
    - "Rechazar la reserva" es secundario (no rojo: el rojo es de "Ahora", DA-12).
    - Capturas y la medición con 4G lento quedan para la T9 (una sola corrida, pedido de ahorrar de Gonzalo).
- [x] **T8. [agente] Ficha del cliente y pantallas del cliente (Por aprobar y bloqueado).** RF-11, RF-18 a RF-21, RF-27 a RF-30
  - Hecho cuando: `/colo/clientes/[id]` con cifras, habilitación, bloquear (nota opcional y turno futuro a la vista) y
    desbloquear, e historial; `/colo/clientes` enlaza a la ficha; aviso en "Cargar turno" (`LoadTurno.tsx` de la
    005); Inicio con el chip "Por aprobar" y sin "Reservar turno" para una persona bloqueada; Reservar con el aviso
    de aprobación y horarios desde ahora + `approval_min_notice_minutes`, o el mensaje de bloqueo con WhatsApp;
    tests de componentes y capturas a 360 px.
  - Nota (2026-12-15): hecha. `/colo/clientes/[id]` (`CustomerFileView.tsx`, `file-view.ts`, `file-actions.ts`:
    bloquear y desbloquear devuelven la ficha nueva, sin `router.refresh()`), "Ver ficha" en `CustomerCard`,
    advertencia en "Cargar turno" (`customerWarningAction` → `customerEligibility`), `ConductNotice.tsx`
    (`ApprovalNotice`, `BlockedNotice`) en Reservar e Inicio, `StatusChip` con "Por aprobar" y la explicación
    (RF-29); `_reservar/eligibility.ts` calcula la habilitación de cada persona de la cuenta. Asumido:
    - RF-20: con un turno futuro, la ficha lo muestra al bloquear con "Verlo en la agenda" (se cancela ahí, con
      motivo); no se repite el formulario de cancelar en la ficha.
    - Reservar calcula los horarios en el dispositivo con `minNoticeMinutes` de esa persona (la mayor de las dos
      anticipaciones); al cambiar un turno Por aprobar usa la misma.
    - La advertencia de "Cargar turno" sale al elegir el cliente (no frena el paso siguiente).
    - Capturas en la T9.
- [ ] **T9. [agente] e2e local y validación RF por RF.** Criterios de finalización, RNF-4
  - Hecho cuando: `tests/e2e/asistencia.py` (turnos pasados cargados con SQL en el `setup`) y los e2e anteriores
    (`turnos.py`, `a_cargo.py`, `manuales.py`, `ajustes.py`, `avisos.py`, `confirmacion.py`) en verde en local;
    `specs/008-asistencia-faltas/validacion.md` con cada RF y su test o verificación; `MEMORY.md` actualizado.
- [ ] **T10. [persona] Despliegue y prueba en producción.** Criterios de finalización
  - Hecho cuando: Gonzalo aprueba el job de deploy en el entorno `production` de GitHub (corre las migraciones; el
    reloj y sus secretos ya están desde la 006) y, como Colo (demo), carga un turno para el cliente de prueba 1 en el
    próximo horario libre, espera a que empiece, lo marca "No vino" (el cliente ve el aviso en su bandeja) y lo
    corrige a "Asistió"; bloquea y desbloquea al cliente de prueba 2 y comprueba el mensaje al querer reservar.
    Evidencia: capturas de la agenda con pestañas, del aviso del cliente y de la ficha, y el cliente de prueba 1
    termina con 0 faltas seguidas.
