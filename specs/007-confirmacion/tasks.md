# Tareas — Spec 007: Recordatorio, confirmación y resumen diario

Estado: borrador (2026-12-14) · Plan: [`plan.md`](plan.md)

Antes de empezar: spec y plan aprobados por Gonzalo (con las decisiones D7-01 a D7-17 revisadas), rama
`spec/007-confirmacion`. T1 a T4 no dependen de otras specs. T5 necesita el `Notifier` de la 006
(plan §1.1). T6 y T7 necesitan terminadas las tareas T7 a T10 de la 005 (agenda "Cargar turno" y `/t`).
En cada tarea `[agente]`: tests primero, `npm run check` en verde y ub-mode (CRAP < 10, duplicación < 0,8,
mutator sin sobrevivientes) en los archivos tocados de `src/modules`.

- [ ] **T1. [agente] Dominio: estados, transiciones, plazos y textos.** RF-1 a RF-4, RF-7 a RF-9, RF-11 a RF-13, RF-16, RF-19, RF-21, RF-24, RF-25, RF-29, RF-32
  - Hecho cuando: `policy.ts` (estados nuevos, `canTransition`, `canMark`, `MARKABLE_STATUSES`),
    `deadlines.ts` y `messages.ts` con tests de los casos 1 a 10, 18 a 24 y 27 y de los bordes exactos
    (15:00:00, 15:30:00, 20:00:00, 23:30, 00:00, fin de mes) en verde en Buenos Aires, UTC y Tokio; mutator
    100 % en `deadlines.ts`.

- [ ] **T2. [agente] Migraciones de estados y plazos; "activo" ampliado en todo el código.** RF-1, RF-21, RF-22, RF-26, RF-27, RF-29
  - Hecho cuando: las migraciones `…100000_confirmation_states.sql` y `…100100_confirmation.sql` pasan
    `npx supabase db reset`; `npm run db:types` actualizado; `npx supabase db advisors` sin avisos nuevos; tests
    de integración en verde: exclusión con `unconfirmed` (choca) y `released` (no choca), `check` del motivo y del
    actor sistema, grants, relleno de `slot_set_at`, `move` limpia las marcas; ningún literal
    `"reserved", "confirmed"` fuera de `policy.ts` (test de arquitectura); todos los tests anteriores en verde.

- [ ] **T3. [agente] Casos de uso: confirmar (app y enlace), mantener, liberar, WhatsApp de Colo.** RF-6, RF-10 a RF-19, RF-22, RF-30 a RF-32
  - Hecho cuando: `access.ts` (movido de `use-cases.ts`), `confirmation.ts` y el puerto `notify` con su doble en
    `memory-deps.ts`; tests en memoria de los casos 6, 12 a 17, 24 a 26 y 28 y de autorización (cliente no
    mantiene ni libera; otra cuenta no confirma; invitado solo su dispositivo; token de otro turno no sirve).

- [ ] **T4. [agente] Proceso de plazos y avisos de día fijo.** RF-2 a RF-5, RF-7 a RF-9, RF-16, RF-24, RF-25, RF-27
  - Hecho cuando: `processDeadlines` y `runDailyJobs` con el store real; tests en memoria (casos 7 a 11, 20,
    21, 27; un turno que falla no frena los demás) e integración: dos corridas a la vez dan un solo evento y un
    solo aviso; `claimRun` dos veces el mismo día da una.

- [ ] **T5. [agente] Ruta del reloj, secreto, adaptador a la 006 y job de Supabase Cron.** RF-27, RF-28, RF-29, RNF-6
  - Hecho cuando: `POST /api/cron/tick` con `cronEnv()` (`CRON_SECRET` en `.env.example`), excluida del
    `proxy.ts`; adaptador de `tx.notify` al `Notifier` de la 006 y `handleAppointmentAction` conectado a su ruta
    de acciones; migración `…100200_tick_cron.sql` aplicada en local (el job existe en `cron.job` y sin
    secretos en Vault no llama a nada); tests de la ruta: 401 sin secreto y con otro, 405 con `GET`, 200 con el
    secreto; `curl` local con el secreto procesa un turno de prueba.

- [ ] **T6. [agente] Pantallas del cliente: `/turnos` y `/t`.** RF-11 a RF-15, RF-18, RF-30, RF-31
  - Hecho cuando: tests de componentes de la tarjeta en cada estado de `confirmView` (antes de la ventana,
    abierta, tarde, confirmado, liberado) y de `?cancelar=`; capturas en 360 px, claro y oscuro, de `/turnos`
    y `/t` en esos estados.

- [ ] **T7. [agente] Pantallas de Colo: agenda y Ajustes → Avisos.** RF-6, RF-10, RF-17 a RF-20, RF-26, RF-29
  - Hecho cuando: tests de componentes (chips de estado, Mantener/Liberar solo antes del inicio, botones de
    WhatsApp según `nudge`, franja de reloj detenido, sección Avisos con validación) y de `saveNoticeSettings`
    (auditoría `avisos`); capturas en 360 px.

- [ ] **T8. [agente] e2e local y validación.** Criterios de finalización
  - Hecho cuando: `tests/e2e/confirmacion.py` en verde en local (recordatorio, pedido, confirmar en la app;
    vencimiento, "Voy igual", Liberar; confirmar desde el enlace; cambiar horas en Ajustes) junto con los e2e
    anteriores; validación RF por RF escrita en `validacion.md`; textos de §6 del plan mostrados a Gonzalo.

- [ ] **T9. [persona] Secretos en producción y despliegue.** RF-28
  - Hecho cuando: `CRON_SECRET` (32+ caracteres al azar) cargado en Vercel → Production; en Supabase → SQL
    editor del proyecto de producción, `select vault.create_secret('<mismo secreto>', 'cron_secret')` y
    `select vault.create_secret('https://<dominio>/api/cron/tick', 'tick_url')`; Gonzalo aprueba el deploy del
    entorno `production` en GitHub Actions. Evidencia: captura de la lista de secretos de Vault (sin valores) y
    del deploy en verde.

- [ ] **T10. [persona] Verificación del reloj y de la puntualidad en producción.** RF-27, RNF-1
  - Hecho cuando: en el SQL editor, `select status, start_time from cron.job_run_details order by start_time
    desc limit 10` muestra corridas cada minuto con `succeeded`; Gonzalo carga como Colo (demo) un turno para
    el cliente de prueba 1 a 65 min de la hora actual y anota a qué hora llega el pedido (esperado: inicio −
    60 min, ±2 min), y sin confirmar, a qué hora pasa a "Sin confirmar" y llega el aviso a Colo (inicio − 30
    min, ±2 min); después lo cancela. Evidencia: las dos horas anotadas y capturas de los avisos.

> Nota: T3, T4, T6 y T7 pueden pasar de los 30 min que pide la skill `sdd`. Si al implementarlas se alargan,
> conviene partir la spec en 007a (estados, plazos y reloj: T1 a T5, T9, T10) y 007b (pantallas: T6 a T8).
