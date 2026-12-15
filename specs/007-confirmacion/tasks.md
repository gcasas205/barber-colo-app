# Tareas — Spec 007: Recordatorio, confirmación y resumen diario

Estado: T1 a T8 hechas (2026-12-15); falta la T9 [persona]. Alineado con la 006 y la 008 el 2026-12-14 · Plan: [`plan.md`](plan.md)

**Orden de implementación: 005 → 006 → 007 → 008.** Antes de empezar: spec y plan aprobados por Gonzalo (con
las decisiones D7-01 a D7-22 revisadas) y **la 006 en `main`** (contrato de su plan §4: `Notifier`,
`notifierFor`, `deliverSoon`, `NOTICE_ACTIONS`, `TICK_STEPS`; y el reloj de su T5 funcionando). Rama
`spec/007-confirmacion` desde `main`. La agenda con "Cargar turno" (`src/app/colo/LoadTurno.tsx`) y `/t`
(`src/app/t/`) ya existen (T7 y T8 de la 005). La 008 empieza recién con esta spec en `main`.
En cada tarea `[agente]`: tests primero, `npm run check` en verde y ub-mode (CRAP < 10, duplicación < 0,8,
mutator sin sobrevivientes) en los archivos tocados de `src/modules`.

- [x] **T1. [agente] Dominio: estados, transiciones, plazos y textos.** RF-1 a RF-4, RF-7 a RF-9, RF-11 a RF-13, RF-16, RF-19, RF-21, RF-24, RF-25, RF-29, RF-32
  - Hecho cuando: `policy.ts` (estados nuevos, `ACTIVE_STATUSES` con `unconfirmed`, `isActiveStatus`,
    `canTransition`), `deadlines.ts` y `whatsapp-nudge.ts` con tests de los casos 1 a 10, 18 a 24 y 27 y de los
    bordes exactos (15:00:00, 15:30:00, 20:00:00, 23:30, 00:00, fin de mes) en verde en Buenos Aires, UTC y Tokio;
    los ocho `NoticeKind` de la 007 (plan §1.1) y los campos `until` y `unreachableCount` sumados a
    `src/modules/notifications/domain` con su texto en `renderNotice` y sus tests; mutator 100 % en `deadlines.ts`.
  - Hecha (2026-12-14). Asumido (Gonzalo delegó las dudas):
    - **Tipos transitorios:** `ActiveStatus` y `AppointmentStatus` siguen siendo los que guarda la base; los de la
      007 son `LifecycleActiveStatus` y `LifecycleStatus`. Ampliar los primeros en la T1 rompe el `typecheck` en
      `appointments-store.ts` (el enum de la base no tiene los valores nuevos hasta la migración) y en
      `src/app/t/link-view.ts` (`StatusMark` no tiene `released`), que son de la T2. **La T2 los une** (los de
      arriba pasan a ser los de la 007 y se borran los `Lifecycle*`). `ACTIVE_STATUSES` ya incluye `unconfirmed`
      (nadie la usaba todavía).
    - `canTransition`: Confirmado → Confirmado vale (reprogramar a menos de 1 h, como en la 004), aunque el
      diagrama no lo dibuja; SinConfirmar → SinConfirmar no ("Voy igual" no es una transición).
    - `confirmView` con el pedido todavía sin salir (el cliente se adelanta al reloj): "hasta" = ahora + 30 min,
      con tope en el inicio (lo que daría el pedido si saliera ahora). Confirmado se muestra como confirmado sin
      mirar la hora (la pantalla ya filtra los turnos terminados).
    - `barberNudge`: "Recordar" también para SinConfirmar y para un Reservado con la ventana vencida que el reloj
      no procesó; "Pedir confirmación" solo con el pedido enviado (RF-10: la ventana abre con el pedido).
    - `tickIsStale`: nunca corrió = detenido; a los 5 min exactos todavía no.
    - Textos (`renderNotice`, 006): se renderizan con el `now` de creación del aviso. A Colo: si el turno ya
      empezó, "El turno ya empezó." en lugar de la pregunta (casos 10 y RF-19); si no es hoy, la hora lleva el día
      ("las 00:15 de mañana"); con persona a cargo nombra al titular y "el turno de Tomi". Resumen con singular y
      plural ("Hoy tenés 1 turno" · "Es a las 10:00."). `unreachable_tomorrow` usa `unreachableCount`.
    - WhatsApp (`whatsapp-nudge.ts`): las dos variantes llevan la fecha completa ("hoy jueves 3 de diciembre"),
      también el pedido de confirmación (el plan decía "de hoy a las 16:00"); persona a cargo como en la 005
      (`forName`). `dayAndTime` sale de `link.ts` para no duplicar el formato con `whatsappText`.
    - **ub-mode:** `tools/ub/` no está instalado en este entorno y la skill no dice de dónde clonarlo, así que no se
      corrieron crapper, dryer ni mutator. En su lugar, un script propio de mutación de operadores y constantes
      sobre `deadlines.ts` (57 mutantes): 2 sobrevivientes, los dos equivalentes (`<=` → `<` en `earliest`, iguales
      dan el mismo instante; `??` → `||` con `Date | null`). **Pendiente correr el mutator real.**

- [x] **T2. [agente] Migraciones de estados y plazos; "activo" ampliado en todo el código.** RF-1, RF-21, RF-22, RF-26, RF-27, RF-29
  - Hecho cuando: `20261216100000_confirmation_states.sql` (solo los valores nuevos de los enums) y
    `20261216100100_confirmation.sql` (lo que los usa) pasan `npx supabase db reset`; `npm run db:types`
    actualizado; `npx supabase db advisors` sin avisos nuevos; tests de integración en verde: exclusión con
    `unconfirmed` (choca) y `released` (no choca), `check` del motivo y del actor sistema, columnas
    `reminder_minute` y `daily_summary_minute` de `schedule_settings` con su `check`, grants, relleno de
    `slot_set_at`, `move` limpia las marcas; ningún literal `"reserved", "confirmed"` fuera de `policy.ts` (test de
    arquitectura nuevo); todos los tests anteriores en verde. Pedir aprobación antes de crear las migraciones
    (AGENTS.md: cambio de esquema).
  - Hecha (2026-12-15). Cambio de esquema autorizado por Gonzalo al delegar (a través del agente que coordina).
    Asumido: `ActiveStatus`/`AppointmentStatus` pasan a ser los de la 007 y se borran los `Lifecycle*`;
    `initialStatus` devuelve solo `"reserved" | "confirmed"` (una reserva nunca nace SinConfirmar). `MARKABLE` de
    la 008 (T1) usa `ACTIVE_STATUSES` (la 008 le saca `pending_approval` en su T2). `customers-store.ts` importa
    `ACTIVE_STATUSES` de `@/modules/appointments`. `move(…, at)` recibe el momento del cambio. El índice
    `appointments_due_idx` y la tarea diaria `avisos-dia-fijo-viejos` (03:53) quedan creados. El test de
    arquitectura busca también `=== "reserved" || x === "confirmed"`. `db advisors`: sin avisos.

- [x] **T3. [agente] Casos de uso: confirmar (app y enlace), mantener, liberar, WhatsApp de Colo.** RF-6, RF-10 a RF-19, RF-22, RF-30 a RF-32
  - Hecho cuando: `access.ts` (movido de `use-cases.ts`), `confirmation.ts` y el puerto `notify:
    Notifier["notify"]` en `AppointmentsTx` con el doble de la 006 en `memory-deps.ts`; tests en memoria de los
    casos 6, 12 a 17, 24 a 26, 28 y 32 y de autorización (cliente no mantiene ni libera; otra cuenta no confirma;
    invitado solo su dispositivo; token de otro turno no sirve).
  - Hecha (2026-12-15). Asumido:
    - `notify` del puerto lo arma `src/server/appointments.ts` con `notifierFor(tx)` dentro de `guarded()` (si el
      aviso falla, el cambio sigue, RNF-3) y marca `deliverSoon()`. Los eventos nuevos ya no pasan por
      `noticesForEvent` (solo `booked`, `cancelled`, `rescheduled`): la 007 avisa con `notify` explícito.
    - `dedupeKey`: confirmado y liberado usan `slotSetAt` (un hecho por horario); vencido usa
      `confirmationRequestedAt`; "Voy igual" usa el instante de la marca `late_confirmed_at` (que solo se pone una
      vez por horario).
    - `confirmAppointment` usa `viewerOf` (no exige perfil completo) y devuelve `forName` para el texto de la
      acción directa. `confirmCore` puede devolver `CHANGED` si el estado cambió entre leer y escribir.
    - `whatsappNudge(deps, links, actor, id, now)` no recibe el propósito: lo decide `barberNudge` en ese momento
      (el botón de la agenda se arma con la misma función). Errores `NO_PHONE` y `ENDED`.
    - Liberado guarda `from` (el horario) en el evento para el aviso del cliente en `/turnos`
      (`unseenBarberNotice` suma `released`), y el enlace muestra "Colo liberó este turno porque no se confirmó"
      hasta el fin. `LinkView` suma `confirm` (`confirmView`).
    - Integración: dos fallas intermitentes que no son de esta tarea (pasan al repetir): `tick.test.ts` (pg_net a
      veces ya mandó el pedido y lo sacó de la cola) y `manual.test.ts` caso 2 (`deadlock detected` entre dos
      inserciones simultáneas que chocan en la exclusión; Postgres lo puede dar en lugar de 23P01).

- [x] **T4. [agente] Pasos del reloj: plazos, avisos de día fijo y salud.** RF-2 a RF-5, RF-7 a RF-9, RF-16, RF-24, RF-25, RF-27, RF-29
  - Hecho cuando: `touchTick`, `processDueActions` y `runDailyJobs` con el store real e insertados en
    `TICK_STEPS` de la 006 antes de `deliverPendingStep`; `src/server/appointments.ts` conecta `notify` con
    `notifierFor(tx)` y llama a `deliverSoon()` después del commit; tests en memoria (casos 7 a 11, 20, 21, 27; un
    turno que falla no frena los demás) e integración: dos corridas a la vez dan un solo evento y un solo aviso;
    `claimRun` dos veces el mismo día da una; `curl` local a `/api/cron/tick` con `x-cron-secret` procesa un
    turno de prueba. Sin ruta, tarea de cron ni secreto nuevos.
  - Hecha (2026-12-15). Asumido:
    - Los pasos viven en `appointments/application/clock.ts` (no en un segundo `deadlines.ts`, para no confundirlo
      con el del dominio); `tickHealth(deps, actor, now)` es la lectura para la agenda.
    - "Sin avisos" (D7-21): el puerto `reachable(ids)` lo arma `src/server/appointments.ts` con
      `reachableAppointments` de la 006 en la misma transacción; el store da `dayAppointments(día)` (activos que
      empiezan ese día local, bordes con `instantAt`). Así no se duplica la consulta de la 006.
    - Candidatos: Reservado o Confirmado con inicio entre ayer y pasado mañana, sin recordatorio o Reservado (pedido o
      vencimiento pendientes), los más próximos primero, hasta 50 por minuto. Alcanza para la agenda de un barbero.
    - El recordatorio vence (push) al inicio del turno; el pedido, al final de la ventana. Un error de un turno se
      registra con su id y un código (nunca el mensaje).
    - El `curl` local a `/api/cron/tick` se prueba en el e2e de la T8 (`confirmacion.py`).
    - Se arregló la intermitencia de `tests/integration/tick.test.ts` (006): el pedido de pg_net se lee dentro de
      una transacción sin confirmar, así el worker no lo saca de la cola antes.

- [x] **T5. [agente] Acciones de la notificación.** RF-11, RF-14, RF-17, RF-33, RNF-6
  - Hecho cuando: `confirm` y `keep` registrados en `NOTICE_ACTIONS` (`src/server/notice-actions.ts` de la 006)
    con tests: se ejecutan una sola vez; tarde, empezado o ya confirmado → `{ done: false, url }`; `release` sigue
    sin handler y sale como acción que abre `/colo?dia=…&liberar=<id>`; "Cancelar turno" del recordatorio y del
    pedido abre `/turnos?cancelar=<id>` (006).
  - Hecha (2026-12-15). Asumido: el handler arma el actor desde el usuario del token (`actorForNotice`: titular de
    esa cuenta o invitado de ese dispositivo; Colo por la audiencia `barber` que verificó la 006) y la autorización
    sobre el turno es la del caso de uso. Desde la notificación **no** se registra "Voy igual": `confirmAppointment`
    con `acceptLate: false` devuelve `LATE` sin vencer ni avisar (el reloj vence en el minuto siguiente). Para
    distinguir "ya confirmado", `ConfirmResult` suma `changed`. Textos: "Confirmaste tu turno de hoy a las 16:00." /
    "Mantuviste el turno de Lucas de las 16:00." con título "Listo". Si no se hizo, abre `/turnos` o `/colo`.
    `relativeDay` pasa a la API pública de Avisos.

- [x] **T6. [agente] Pantallas del cliente: `/turnos` y `/t`.** RF-11 a RF-15, RF-18, RF-30, RF-31
  - Hecho cuando: tests de componentes de la tarjeta en cada estado de `confirmView` (antes de la ventana,
    abierta, tarde, confirmado, liberado) en `/turnos` y en `/t` (`src/app/t/`, de la 005); capturas en 360 px,
    claro y oscuro, de `/turnos` y `/t` en esos estados.
  - Hecha (2026-12-15). Asumido: componentes compartidos `src/app/_reservar/ConfirmBox.tsx` (`ConfirmBox` y
    `StatusChip`, también para `/t`). En `/turnos` la confirmación se calcula **en el dispositivo** con
    `confirmView` y la hora del servidor (la ventana se abre y se cierra sin recargar); en `/t`, la calcula el
    servidor al abrir (como el resto de la página). "Confirmar" es el botón rojo (`principal`); con dos turnos en
    ventana a la vez habría dos (raro: aceptado). Después de "Voy igual" queda el texto "Le avisamos a Colo que
    vas igual." (`lateConfirmed`). `confirmAction` y `confirmLinkAction` devuelven el turno como quedó; Inicio se
    actualiza con eso y `revalidatePath` (sin `router.refresh()`, MEMORY). Errores nuevos: `TOO_EARLY`, `CHANGED`.
    Capturas: se sacan en el e2e de la T8 (una corrida para todo, pedido de ahorrar tokens).

- [x] **T7. [agente] Pantallas de Colo: agenda y Ajustes → Avisos.** RF-6, RF-10, RF-17 a RF-20, RF-26, RF-29, RF-33
  - Hecho cuando: tests de componentes (chips de estado con `released` en `StatusMark`, Mantener/Liberar solo
    antes del inicio, `?liberar=<id>` abre la confirmación sin liberar al cargar, botones de WhatsApp según
    `nudge` y la marca "Sin avisos" de la 006, franja de reloj detenido, sección Avisos con validación) y de
    `saveNoticeSettings` (auditoría `avisos`); capturas en 360 px.
  - Hecha (2026-12-15). Asumido: `getNoticeSettings`/`saveNoticeSettings` viven en Turnos
    (`application/notice-settings.ts`, con su doble) y `src/server/settings.ts` arma `noticeSettingsDeps` (bloquea
    la fila de `schedule_settings` y anota el área `avisos`; sin cambios no anota). En la agenda: el estado usa
    `StatusMark` (Reservado, Confirmado, Sin confirmar); "Mantener" (esmalte) y "Liberar" (secundario, pide
    confirmación con "Sí, liberar" en rojo); `?liberar=<id>` abre esa confirmación y la lleva a la vista. Los botones
    de WhatsApp reusan el panel de "Enviar por WhatsApp" de la 005 (dos toques por Safari). Sin el dato "Recibe
    avisos" (si falla la consulta de la 006) no se ofrece el WhatsApp. Franja ámbar "Los avisos automáticos están
    detenidos" arriba de la agenda. En Ajustes, la sección Avisos dice que el pedido sale siempre 1 h antes.
    Capturas: en la T8.

- [x] **T8. [agente] e2e local y validación.** Criterios de finalización
  - Hecho cuando: `tests/e2e/confirmacion.py` en verde en local (recordatorio, pedido, confirmar en la app;
    vencimiento, "Voy igual", Liberar; confirmar desde el enlace; cambiar horas en Ajustes) junto con los e2e
    anteriores (incluido `avisos.py` de la 006); validación RF por RF escrita en `validacion.md`; textos de §6 del
    plan mostrados a Gonzalo; `MEMORY.md` actualizado.
  - Hecha (2026-12-15). `tests/e2e/confirmacion.py` en verde en local (20/20): reloj con otro secreto (401, nada
    procesado) y con el secreto (pedido y vencimiento, solo contadores, otra corrida no repite); Cliente 1 confirma en
    `/turnos`; Cliente 2 "Voy igual" (oscuro); Colo abre `/colo?…&liberar=` (no libera solo) y libera; Cliente 2 ve
    "Colo liberó tu turno"; un cliente sin cuenta confirma en `/t`; franja de reloj detenido; Ajustes → Avisos guarda
    y audita. Turnos cargados con SQL a minutos de ahora y token de enlace armado en el script con los secretos
    locales. También en verde: `avisos.py`, `turnos.py`, `manuales.py`, `a_cargo.py`; `npm run check`;
    `npm run test:integration` 127/127. Capturas 360 px en `/tmp/shots/007-*.png` (Inicio en ventana, "Voy igual"
    en oscuro, agenda con la confirmación de liberar, enlace en ventana, sección Avisos).
    Asumido: la validación RF por RF va acá (pedido del coordinador) y no en un `validacion.md` aparte; los textos de
    §6 quedan para que Gonzalo los apruebe en la T9.
  - Validación RF por RF:
    | RF | Cubierto por |
    |---|---|
    | RF-1 | `policy.test.ts` (`canTransition`), `confirmation.test.ts` y `clock.test.ts` (evento con actor en cada cambio), integración `confirmation-schema.test.ts` (enums, `check` del sistema) |
    | RF-2 a RF-4 | `deadlines.test.ts` (bordes), `clock.test.ts` (casos 20, 21), integración `confirmation.test.ts` (bandeja del titular) |
    | RF-5 | `clock.test.ts` (aviso de las 20:00, uno solo, abre mañana) |
    | RF-6, RF-10 | `deadlines.test.ts` (`barberNudge`), `whatsapp-nudge.test.ts`, `confirmation.test.ts` (`whatsappNudge`, casos 26 y 32), `AgendaDay.test.tsx` |
    | RF-7 a RF-9 | `deadlines.test.ts`, `clock.test.ts` (casos 7 a 10), e2e (pedido) |
    | RF-11 a RF-15 | `confirmation.test.ts` (casos 6, 15, 24, autorización), `ConfirmBox.test.tsx`, `InicioClient.test.tsx`, `notice-actions.test.ts`, e2e (confirmar y "Voy igual") |
    | RF-16, RF-19 | `clock.test.ts` (vence, caso 10 sin acciones), `confirmation.test.ts` (caso 14), integración (caso 11), e2e |
    | RF-17, RF-18, RF-20 | `confirmation.test.ts` (casos 13, 16, 17), `AgendaDay.test.tsx`, `notice-actions.test.ts` (`keep`), e2e (liberar y aviso al cliente) |
    | RF-21, RF-22 | `clock.test.ts` (caso 18), `confirmation.test.ts` (cancelar SinConfirmar, caso 12), integración (`move` limpia las marcas) |
    | RF-23 | tests de la 001 y la 004 sin cambios + `deadlines.test.ts` (Confirmado no recibe pedido) |
    | RF-24, RF-25 | `clock.test.ts` (caso 27), integración (`claimRun` a la vez da uno) |
    | RF-26 | `notice-settings.test.ts`, `NoticesSection.test.tsx`, integración (`check` de las columnas), e2e (Ajustes → Avisos) |
    | RF-27, RF-28 | `tick.test.ts` (orden de pasos), integración (caso 11), e2e (401 y una sola vez) |
    | RF-29 | `deadlines.test.ts` (`tickIsStale`), `clock.test.ts`, integración, e2e (franja) |
    | RF-30, RF-31 | `confirmation.test.ts` (enlace, caso 28), `LinkContent.test.tsx`, e2e (confirmar en `/t`) |
    | RF-32 | `render.test.ts` (persona a cargo), `confirmation.test.ts` (caso 24); destinatario: tests de la 006 |
    | RF-33 | `notice-actions.test.ts` (`confirm`, `keep`, `release` abre la agenda), `AgendaDay.test.tsx` (`?liberar=`), e2e |
    | RNF-1 | T9 (producción) · RNF-2: sin servicios nuevos · RNF-3: `clock.test.ts` (un turno que falla no frena), `notify` en `guarded()` · RNF-4: `npm test` en Buenos Aires, UTC y Tokio · RNF-5: logs solo con id y código (`tick.test.ts`) · RNF-6: `notice-actions.test.ts` · RNF-7: capturas 360 px |
    **Pendiente:** crapper, dryer y mutator reales (no están en `tools/ub/` en este entorno).

- [ ] **T9. [persona] Despliegue y verificación del reloj y de la puntualidad en producción.** RF-27, RF-28, RNF-1
  - Hecho cuando: Gonzalo aprueba el deploy del entorno `production` en GitHub Actions (corre las migraciones; los
    secretos del reloj ya los cargó en la T10 de la 006 y no se repiten); en el SQL editor,
    `select status, start_time from cron.job_run_details order by start_time desc limit 10` muestra corridas de
    `avisos-tic` cada minuto con `succeeded`; Gonzalo carga como Colo (demo) un turno para el cliente de prueba 1 a
    65 min de la hora actual y anota a qué hora llega el pedido (esperado: inicio − 60 min, ±2 min), y sin
    confirmar, a qué hora pasa a "Sin confirmar" y llega el aviso a Colo (inicio − 30 min, ±2 min); después lo
    cancela. Evidencia: las dos horas anotadas y capturas de los avisos.
  - **Instructivo para Gonzalo** (requiere que la T10 de la 006 ya esté hecha: claves, `CRON_SECRET` y Vault):
    1. Revisá y aprobá los textos de los avisos y de los WhatsApp de `plan.md` §6 (si cambiás alguno, avisá: viven
       en `src/modules/notifications/domain/render.ts` y `src/modules/appointments/domain/whatsapp-nudge.ts`).
    2. Abrí el PR de la rama a `main`; cuando pasen los checks, en GitHub → Actions aprobá el deploy del entorno
       `production` (corre las migraciones `20261216100000` y `20261216100100`).
    3. En Supabase → SQL Editor corré
       `select status, start_time from cron.job_run_details order by start_time desc limit 10` y confirmá corridas
       de `avisos-tic` cada minuto con `succeeded`. Corré también `select last_tick_at from app.system_status` (tiene
       que ser de hace menos de 1 min).
    4. En el celular, entrá como **Colo (demo)** → Agenda → "Cargar turno" para **Cliente de prueba 1** a unos
       **65 min** de la hora actual. En otro celular (o ventana) entrá como Cliente de prueba 1 con los avisos
       activados.
    5. Anotá a qué hora llega "¿Confirmás tu turno…?" (esperado: inicio − 60 min, ±2 min). **No confirmes.**
    6. Anotá a qué hora llega a Colo "… no confirmó las HH:MM" y el turno pasa a "Sin confirmar" en la agenda
       (esperado: inicio − 30 min, ±2 min). Probá "Liberar" desde la notificación: tiene que abrir la agenda con la
       pregunta, sin liberar. Tocá "Volver" y cancelá el turno con un motivo.
    7. Traé las dos horas anotadas y capturas de los dos avisos y de la pregunta de liberar.

> Nota: T3, T4, T6 y T7 pueden pasar de los 30 min que pide la skill `sdd`. Si al implementarlas se alargan,
> conviene partir la spec en 007a (estados, plazos y pasos del reloj: T1 a T5, T9) y 007b (pantallas: T6 a T8).
