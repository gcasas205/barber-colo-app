# Tareas — Spec 006: App instalable y avisos (PWA y notificaciones)

Estado: borrador (2026-12-14), pendiente de aprobar la spec · Plan: [`plan.md`](plan.md)

**Orden de implementación: 005 → 006 → 007 → 008.** Requisito previo: la 005 en `main` (sus T7 y T8 ya están
hechas; faltan T9 y T10). Rama `spec/006-pwa-notificaciones`. La 007 y la 008 dependen de lo que deja esta spec:
el contrato de `plan.md` §4 (`Notifier`, `notifierFor`, `deliverSoon`, `NOTICE_ACTIONS`) y el reloj de T5
(`runTick`, `TICK_STEPS`). Una tarea por vez: tests en rojo, código, `npm run check` en verde y ub-mode
(CRAP < 10, duplicación < 0.8, sin mutantes sobrevivientes) en lo que toca.

- [ ] **T1. [agente] Dominio puro de avisos.** RF-2 a RF-8, RF-19, RF-21, RF-25 a RF-35, RF-38 a RF-40, RNF-6
  - Hecho cuando: hay tests en verde de `renderNotice`/`relativeDay` (casos 16 y 17 en Buenos Aires, UTC y Tokio),
    `noticesForAppointmentEvent` (cada fila de la tabla de textos del plan §2, RF-35, y `[]` para cualquier evento
    que no sea `booked`, `cancelled` o `rescheduled`), `nextAttempt`, `pushOutcome`, `isExpired` (borde exacto),
    `signActionToken`/`verifyActionToken`, `actionDeadline`, `ACTION_MODE`/`openActionUrl` y `pushSetupState`;
    mutator 100 % en `src/modules/notifications/domain`.
- [ ] **T2. [agente] Migración de avisos, tipos y variables.** RF-13, RF-20, RF-23, RF-40, RF-45
  - Hecho cuando: `supabase db reset` aplica `20261215100000_notifications.sql` (tablas, índices, grants y
    `avisos-retencion`; el reloj va en T5); `db:types` actualizado; tests de integración de grants, `check` de
    audiencia, `dedupe_key` y `endpoint` únicos y cascada al borrar un usuario de Auth; `supabase db advisors` sin
    avisos nuevos; `pushEnv()` y `cronEnv()` con sus tests y las cinco variables en `.env.example` (sin valores
    reales). Pedir aprobación antes de crear la migración (AGENTS.md: cambio de esquema).
- [ ] **T3. [agente] Casos de uso del módulo `notifications` (en memoria).** RF-6, RF-9 a RF-24, RF-42
  - Hecho cuando: tests en memoria con `PushSender` falso de `notify`, `deliverPending`, `subscribe`, `unsubscribe`,
    `sendTest`, bandeja y `useNoticeAction` cubren los casos 1, 2, 3, 11, 12, 13, 18 y el dedupe; `index.ts` exporta
    exactamente la interfaz del plan §4 (contrato de la 007 y la 008); `tests/architecture.test.ts` en verde.
- [ ] **T4. [agente] Infraestructura y conexión con Turnos y Clientes.** RF-22, RF-25 a RF-34, RF-44
  - Hecho cuando: `notifications-store.ts`, adaptador de `web-push` (dependencia nueva aprobada el 2026-12-14),
    `src/server/notifications.ts` (`notifierFor`, `RecipientDirectory`, `deliverSoon`) y `addEvent` de
    `src/server/appointments.ts` crean los avisos; integración en verde: reservar crea el aviso en la misma
    transacción, un `notify` que lanza no aborta la reserva, invitado de otro celular no recibe (caso 5), cliente sin
    cuenta no recibe (caso 6), persona a cargo al titular (caso 4), vinculación avisa a Colo, anonimizar y
    `demo:purge` borran avisos y suscripciones (caso 21).
- [ ] **T5. [agente] Reloj cada minuto (lo usan también la 007 y la 008).** RF-19, RF-24, RF-46, RNF-2
  - Hecho cuando: `src/server/tick.ts` (`runTick`, `TICK_STEPS` con `deliverPendingStep` último) y
    `POST /api/cron/tick` con tests (sin secreto o incorrecto → 401; `GET` → 405; con secreto → corre los pasos y
    responde solo contadores; un paso que lanza no frena `deliverPending`, caso 22; sin claves de push el reloj
    corre, caso 23); `/api/cron` fuera del `matcher` del proxy; migración `20261215100100_tick_cron.sql` con
    `pg_net` y la tarea `avisos-tic` (sin secretos en Vault no llama a nada); con la base local, un aviso pendiente
    sale en el tic siguiente; dos tics a la vez sin envíos duplicados (caso 13).
- [ ] **T6. [agente] Manifest, service worker, CSP y proxy.** RF-1, RF-16, RF-37 a RF-39, RF-41, RNF-4
  - Hecho cuando: `manifest.ts` con íconos 192/512/maskable, `public/sw.js` con tests en `vm` (push con `tag`, clic
    con acción `direct`, con acción `open` sin llamar al servidor y sin acción, `postMessage`), `worker-src 'self'`
    en `sessionCsp` con test, `matcher` del proxy y cabeceras de `/sw.js`; Chrome DevTools (Application → Manifest)
    no muestra errores de instalación en `next start` local.
- [ ] **T7. [agente] Acciones desde la notificación.** RF-38 a RF-40, RF-43
  - Hecho cuando: `POST /api/notifications/action` y `src/server/notice-actions.ts` (registro vacío de §4) con
    tests usando un handler falso: se ejecuta una sola vez (caso 7), misma respuesta para token inválido, usado,
    vencido o acción sin handler; "Cancelar turno" sale como acción `open` hacia `/turnos?cancelar=<id>` y nunca
    cancela con un toque (casos 8 a 10).
- [ ] **T8. [agente] Interfaz: tarjeta de avisos, campana, `/avisos`, `?cancelar=`, cerrar sesión y marca en la agenda.** RF-2 a RF-17, RF-36, RF-38
  - Hecho cuando: tests de componentes de cada estado de la tarjeta, de la campana (incluido "9+"), de `/avisos`
    (vacío, cargando, error, "No llegó al celular", "Vencido") y de `/turnos?cancelar=<id>` (abre la hoja de la 004,
    con advertencia si es tarde, sin cancelar al cargar; turno ajeno o empezado no abre nada); capturas en 360 px,
    claro y oscuro, de cliente y Colo; cerrar sesión borra la suscripción del celular; la agenda muestra "Recibe
    avisos" / "Sin avisos".
- [ ] **T9. [agente] e2e local y validación.** Criterios de finalización, casos 1 a 23
  - Hecho cuando: `tests/e2e/avisos.py` y los e2e anteriores pasan en local; la validación RF por RF (skill `sdd`)
    dice qué test cubre cada RF y cuáles quedan para la verificación manual de T10; `MEMORY.md` actualizado.
- [ ] **T10. [persona] Claves, secretos, despliegue y prueba en celulares reales.** RF-1, RF-2, RF-9, RF-18, RF-38, RF-46, RNF-1, RNF-5
  - Hecho cuando: Gonzalo (1) genera las claves VAPID con `npx web-push generate-vapid-keys` en su máquina y dos
    secretos de 32+ caracteres (`ACTION_TOKEN_SECRET`, `CRON_SECRET`); (2) carga en Vercel → Settings → Environment
    Variables (Production) `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:` con su correo),
    `ACTION_TOKEN_SECRET` y `CRON_SECRET`; (3) en Supabase → SQL Editor crea los secretos de Vault `cron_secret`
    (mismo valor) y `app_url` (`https://barber-colo.vercel.app`); (4) confirma en Supabase que `pg_cron` y `pg_net`
    están activos y revisa la política de pausa del plan gratis; (5) aprueba el deploy; (6) trae capturas de un
    Android (Chrome) y de un iPhone (iOS 16.4+, instalada) recibiendo "Probar aviso" y el aviso de una reserva, del
    Android tocando "Cancelar turno" en la notificación (se abre la cancelación, no se cancela solo), y de
    Supabase → Cron mostrando `avisos-tic` con ejecuciones correctas. Estos secretos sirven también para la 007 y
    la 008: no se vuelven a cargar.
