# Tareas — Spec 006: App instalable y avisos (PWA y notificaciones)

Estado: borrador (2026-12-14), pendiente de aprobar la spec · Plan: [`plan.md`](plan.md)

**Orden de implementación: 005 → 006 → 007 → 008.** Requisito previo: la 005 en `main` (sus T7 y T8 ya están
hechas; faltan T9 y T10). Rama `spec/006-pwa-notificaciones`. La 007 y la 008 dependen de lo que deja esta spec:
el contrato de `plan.md` §4 (`Notifier`, `notifierFor`, `deliverSoon`, `NOTICE_ACTIONS`) y el reloj de T5
(`runTick`, `TICK_STEPS`). Una tarea por vez: tests en rojo, código, `npm run check` en verde y ub-mode
(CRAP < 10, duplicación < 0.8, sin mutantes sobrevivientes) en lo que toca.

- [x] **T1. [agente] Dominio puro de avisos.** RF-2 a RF-8, RF-19, RF-21, RF-25 a RF-35, RF-38 a RF-40, RNF-6
  - Hecho cuando: hay tests en verde de `renderNotice`/`relativeDay` (casos 16 y 17 en Buenos Aires, UTC y Tokio),
    `noticesForAppointmentEvent` (cada fila de la tabla de textos del plan §2, RF-35, y `[]` para cualquier evento
    que no sea `booked`, `cancelled` o `rescheduled`), `nextAttempt`, `pushOutcome`, `isExpired` (borde exacto),
    `signActionToken`/`verifyActionToken`, `actionDeadline`, `ACTION_MODE`/`openActionUrl` y `pushSetupState`;
    mutator 100 % en `src/modules/notifications/domain`.
  - Nota (2026-12-14): `src/modules/notifications/domain/` (`notice.ts`, `render.ts`, `from-appointment-event.ts`,
    `delivery.ts`, `action-token.ts`, `setup-state.ts`, con sus tests), `src/shared/security/action-token.ts` y
    `formatWeekdayDay` en el kernel ("jueves 17"). Sin `index.ts` todavía (T3). Tests en verde en Buenos Aires, UTC
    y Tokio. **Asumido:** (a) la firma del token (`signActionToken`/`verifyActionToken`) va en
    `src/shared/security/action-token.ts`, como `link-token`: el dominio no puede importar `node:crypto`
    (`tests/architecture.test.ts`); en el dominio queda `actionDeadline`. El token es `base64url(JSON).HMAC`, `e` en
    milisegundos, y la acción vuelve como texto: quien la usa la valida con `isNoticeAction`; (b) `NoticeData` suma
    `holderName` (titular que reservó, canceló o cambió por una persona a cargo, para "Juan reservó Corte para
    Tomi") y `resultText` (texto del handler para `action_result`, plan §2); `AppointmentFact` suma `holderName`
    (obligatorio, lo completa T4) y acepta otros `kind` (dan `[]`); (c) `pushOutcome`: cualquier 2xx es "sent"
    (el plan decía 201); (d) `nextAttempt(retries)` recibe los reintentos ya programados (0 a 5, la columna
    `attempts`): 0 → +1 min … 4 → +60 min, 5 → null; (e) `openActionUrl` con una acción directa devuelve la pantalla
    del turno (`/turnos` o `/colo?dia=`), para el caso de RF-39; (f) `url` de cada aviso: a Colo la agenda del día
    local del turno (el nuevo, si se cambió), "Colo canceló" → `/reservar`, el resto del cliente → `/turnos`;
    (g) textos: precio con `formatPesos` ("$ 18.000", como el resto de la app), sin motivo "…se canceló." / "Ahora
    es … .", cambio tarde "(cambio tarde)", persona a cargo en el título ("Colo cambió el turno de Tomi", "Colo le
    anotó un turno a Tomi"), "Probar aviso" igual para Colo; primera letra en mayúscula y recorte a 80/240
    caracteres con "…" (los `check` de la base); si falta un dato que el texto necesita, `renderNotice` lanza;
    (h) `pushSetupState`: sin claves → "off" antes que todo; permiso dado sin suscripción → "can_activate".
    **Pendiente:** crapper, dryer y mutator no se corrieron (no están clonados en `tools/ub/` en este entorno);
    se revisaron a mano los mutantes de bordes y condiciones, y se sacó el código que ningún test distinguía.
- [x] **T2. [agente] Migración de avisos, tipos y variables.** RF-13, RF-20, RF-23, RF-40, RF-45
  - Hecho cuando: `supabase db reset` aplica `20261215100000_notifications.sql` (tablas, índices, grants y
    `avisos-retencion`; el reloj va en T5); `db:types` actualizado; tests de integración de grants, `check` de
    audiencia, `dedupe_key` y `endpoint` únicos y cascada al borrar un usuario de Auth; `supabase db advisors` sin
    avisos nuevos; `pushEnv()` y `cronEnv()` con sus tests y las cinco variables en `.env.example` (sin valores
    reales). Pedir aprobación antes de crear la migración (AGENTS.md: cambio de esquema).
  - Nota (2026-12-14): cambio de esquema aprobado por Gonzalo. `db reset` aplica la migración; `db:types`
    actualizado; `tests/integration/notifications-schema.test.ts`; `db advisors` sin avisos de nivel WARN (solo
    "índice sin usar", INFO, por ser tablas nuevas). **Asumido:** (a) `customer_id` con `on delete cascade` (el plan
    no lo decía): si se borra un cliente (tests, `demo:purge`), sus avisos no sirven; (b) checks extra: `url` no
    puede empezar con `//` (sería otro sitio) y hasta 300 caracteres, `dedupe_key` hasta 200, `p256dh` y
    `auth_secret` con largo máximo, y un `pending` siempre tiene `next_attempt_at`; (c) `pushEnv()` devuelve `null`
    si no hay ninguna de las cuatro variables (caso 18) y falla nombrando las variables si están a medio cargar o
    son inválidas; `VAPID_SUBJECT` acepta `mailto:` o `https://`.
- [x] **T3. [agente] Casos de uso del módulo `notifications` (en memoria).** RF-6, RF-9 a RF-24, RF-42
  - Hecho cuando: tests en memoria con `PushSender` falso de `notify`, `deliverPending`, `subscribe`, `unsubscribe`,
    `sendTest`, bandeja y `useNoticeAction` cubren los casos 1, 2, 3, 11, 12, 13, 18 y el dedupe; `index.ts` exporta
    exactamente la interfaz del plan §4 (contrato de la 007 y la 008); `tests/architecture.test.ts` en verde.
  - Nota (2026-12-14): `src/modules/notifications/application/` (`ports.ts`, `notify.ts`, `delivery.ts`,
    `subscriptions.ts`, `inbox.ts`, `actions.ts`, `mailbox.ts`, doble `memory-deps.ts`) e `index.ts`, con
    `index.test.ts` que fija la forma de los tipos del §4. **Asumido:** (a) "exactamente la interfaz del §4" =
    esos nombres con esas firmas; `index.ts` exporta además los casos de uso, puertos y funciones que usan
    `src/server` y la interfaz; (b) `takeDue(now, limit, leaseUntil)`: toma con `for update skip locked` y corre
    `next_attempt_at` 60 s (reserva) en una transacción corta, y el push sale **fuera** de la transacción (el pool
    tiene una conexión: no se puede tenerla abierta mientras se espera al servicio de push). Dos envíos a la vez no
    toman el mismo aviso (caso 13); si uno se corta, el aviso se retoma al vencer la reserva. Tandas de 10; el
    presupuesto se mira entre tandas; (c) en el envío: sin suscripciones (las desactivó) → `skipped`; si un celular
    lo recibe y otro no → `sent`; 400/413 → `failed` sin reintento; sin claves de push no hace nada (quedan
    `pending`; no puede haber suscripciones nuevas sin claves); (d) "Probar aviso" va a la bandeja propia y a
    todos sus celulares (a Colo, a todos los de Colo), uno por minuto, con url `/perfil` (cliente) o `/colo`;
    (e) url por defecto: `/colo` o `/turnos`; (f) botones del push: los `open` solo con turno; los directos solo
    con turno y secreto, token con `u` = usuario de **cada** celular y vencimiento `actionDeadline`; (g)
    `useAction` no marca nada si el aviso no tiene turno; `markRead` solo marca los de la propia bandeja e ignora
    ids que no son números; (h) `customerId` de los avisos a Colo va null y la base pone el cliente del turno (T4);
    (i) `reachableCustomers` (RF-36) queda para T8. **Pendiente:** crapper, dryer y mutator (no están en
    `tools/ub/` en este entorno).
- [x] **T4. [agente] Infraestructura y conexión con Turnos y Clientes.** RF-22, RF-25 a RF-34, RF-44
  - Hecho cuando: `notifications-store.ts`, adaptador de `web-push` (dependencia nueva aprobada el 2026-12-14),
    `src/server/notifications.ts` (`notifierFor`, `RecipientDirectory`, `deliverSoon`) y `addEvent` de
    `src/server/appointments.ts` crean los avisos; integración en verde: reservar crea el aviso en la misma
    transacción, un `notify` que lanza no aborta la reserva, invitado de otro celular no recibe (caso 5), cliente sin
    cuenta no recibe (caso 6), persona a cargo al titular (caso 4), vinculación avisa a Colo, anonimizar y
    `demo:purge` borran avisos y suscripciones (caso 21).
  - Nota (2026-12-14): `notifications/infrastructure/` (`notifications-store.ts`, `web-push-sender.ts`),
    `src/server/notifications.ts` (`recipientDirectory`, `notifierFor`, `notificationsDeps`, `deliverSoon`,
    `noticesForEvent`, `noticeForLinking`), `appointmentsDeps` (el `addEvent` del store devuelve el id y crea los
    avisos dentro de `guarded()`; `deliverSoon()` después del commit), `customersStore(db)` en `src/server/customers.ts`
    (baja → `forgetCustomer`; vinculación del sistema → aviso) y `scripts/purge-demo.mts`. Integración en
    `tests/integration/notifications.test.ts` (11 tests, incluidos dos envíos a la vez desde dos conexiones).
    **Asumido:** (a) **`web-push` 3.6.7** (fijo) + `@types/web-push` 3.6.4: la 4.0.0 es un major reciente sin tipos
    publicados; **la licencia es MPL-2.0, no MIT** como dice el plan §8 (Gonzalo: confirmar que está bien; se usa
    sin modificar); (b) contenido cifrado con `aes128gcm` (RFC 8291), 5 s de tiempo máximo por envío; (c) el aviso de
    vinculación nombra al cliente que cargó Colo ("Fede creó su cuenta…"), lleva a `/colo/clientes` y su clave
    incluye los dos ids (`customer_linked:<cuenta>:<manual>:<ms>`) para que `forgetCustomer` lo encuentre: los
    avisos a Colo no tienen `customer_id` propio en el contrato; (d) `forgetCustomer` borra los avisos con ese
    `customer_id`, los de sus turnos y el de su vinculación; (e) `demo:purge` borra avisos y suscripciones de las
    sesiones de prueba (cuentas demo y celulares de invitados demo); los "Probar aviso" de Colo demo quedan en la
    bandeja compartida de Colo (no se sabe de qué sesión salieron) hasta los 90 días; (f) `holderName` sale solo
    si el turno es de una persona a cargo y el cambio lo hizo el cliente; (g) los errores de avisos se registran
    solo con un código (`console.warn("[avisos] …", code)`), nunca el mensaje; (h) `appointmentsDeps(db, { notifier })`
    acepta otro `Notifier` solo para los tests. `npm audit --omit=dev`: 0 vulnerabilidades (las 2 de `npm audit`
    son de dependencias de desarrollo que ya estaban).
- [x] **T5. [agente] Reloj cada minuto (lo usan también la 007 y la 008).** RF-19, RF-24, RF-46, RNF-2
  - Hecho cuando: `src/server/tick.ts` (`runTick`, `TICK_STEPS` con `deliverPendingStep` último) y
    `POST /api/cron/tick` con tests (sin secreto o incorrecto → 401; `GET` → 405; con secreto → corre los pasos y
    responde solo contadores; un paso que lanza no frena `deliverPending`, caso 22; sin claves de push el reloj
    corre, caso 23); `/api/cron` fuera del `matcher` del proxy; migración `20261215100100_tick_cron.sql` con
    `pg_net` y la tarea `avisos-tic` (sin secretos en Vault no llama a nada); con la base local, un aviso pendiente
    sale en el tic siguiente; dos tics a la vez sin envíos duplicados (caso 13).
  - Nota (2026-12-15): `src/server/tick.ts` (`TickStep`, `deliverPendingStep`, `TICK_STEPS`, `runTick`),
    `src/app/api/cron/tick/route.ts`, `src/shared/security/cron-secret.ts` (`sameSecret`), matcher del proxy sin
    `api/cron/` (`src/proxy.test.ts`) y `supabase/migrations/20261215100100_tick_cron.sql`. Integración en
    `tests/integration/tick.test.ts` (sin secretos no encola nada; con secretos encola el POST con la cabecera; un
    aviso pendiente sale aunque otro paso falle); el caso 13 ya lo cubre `notifications.test.ts` (T4).
    **Asumido:** (a) `runTick(now, steps, budgetMs = 8000, reloj)`: cada paso recibe lo que queda del presupuesto
    (nunca negativo); un paso que lanza responde `{ error: 1 }` y se registra solo el código; (b) la ruta lee
    `cronEnv()`; si falta o es inválido (menos de 32), 401 a todo; responde con `Cache-Control: no-store`; no
    exporta `GET` (Next responde 405 solo); (c) `app_url` en Vault con o sin `/` al final (`rtrim`); (d) no se
    verificó si `pg_net` borra solo `net._http_response` (riesgo 5 del plan): queda para T10. **Pendiente:**
    crapper, dryer y mutator (no están en `tools/ub/` en este entorno).
- [x] **T6. [agente] Manifest, service worker, CSP y proxy.** RF-1, RF-16, RF-37 a RF-39, RF-41, RNF-4
  - Hecho cuando: `manifest.ts` con íconos 192/512/maskable, `public/sw.js` con tests en `vm` (push con `tag`, clic
    con acción `direct`, con acción `open` sin llamar al servidor y sin acción, `postMessage`), `worker-src 'self'`
    en `sessionCsp` con test, `matcher` del proxy y cabeceras de `/sw.js`; Chrome DevTools (Application → Manifest)
    no muestra errores de instalación en `next start` local.
  - Nota (2026-12-15): `src/app/manifest.ts` (con test), íconos en `public/icons/` (192, 512 y maskable 512 con
    fondo esmalte azul, generados desde `src/app/icon.svg` con Chromium), `public/sw.js` (tests en
    `tests/sw/sw.test.ts`), `worker-src 'self'` en `sessionCsp`, matcher del proxy sin `sw.js`,
    `manifest.webmanifest` e `icons/`, cabeceras de `/sw.js` en `next.config.ts`, `appleWebApp` en el layout y
    `src/app/_sesion/ServiceWorker.tsx` (registro, en el layout raíz). Verificado en `next start` local con Chromium:
    service worker `activated`, `Page.getInstallabilityErrors` vacío y sin errores de consola. **Asumido:** (a) el
    registro va en el layout raíz (desde la 004 todas las pantallas tienen sesión); (b) `/sw.js` lleva su propia
    CSP mínima (no pasa por el proxy); (c) `pushsubscriptionchange` solo vuelve a suscribir con las mismas opciones:
    la tarjeta (T8) guarda la suscripción en el servidor cada vez que se abre la app, así que no hace falta una ruta
    con sesión para el service worker; (d) el clic sin acción enfoca una ventana abierta y la lleva a la url (o abre
    una); una url que no sea de la app lleva a `/`; (e) las acciones directas mandan el `endpoint` de la suscripción
    actual (`pushManager.getSubscription()`).
- [x] **T7. [agente] Acciones desde la notificación.** RF-38 a RF-40, RF-43
  - Hecho cuando: `POST /api/notifications/action` y `src/server/notice-actions.ts` (registro vacío de §4) con
    tests usando un handler falso: se ejecuta una sola vez (caso 7), misma respuesta para token inválido, usado,
    vencido o acción sin handler; "Cancelar turno" sale como acción `open` hacia `/turnos?cancelar=<id>` y nunca
    cancela con un toque (casos 8 a 10).
  - Nota (2026-12-15): `src/server/notice-actions.ts` (`ActionContext`, `ActionOutcome`, `ActionHandler`,
    `NOTICE_ACTIONS` vacío, `REJECTED`, `runNoticeAction`) y `src/app/api/notifications/action/route.ts` (Zod), con
    tests. **Asumido:** (a) todo rechazo responde `{ done: false }` **sin url** (200): así es idéntico para cualquier
    motivo y el service worker abre la url del propio aviso, que es la pantalla del turno (RF-39); un handler que
    devuelve `{ done: false, url }` sí manda su url; (b) la acción queda usada antes de correr el handler: si el
    handler lanza, se registra solo el código y responde como rechazo (no se puede reintentar desde la notificación;
    la persona lo hace en la app); (c) la notificación de resultado la muestra el service worker; no se crea un aviso
    `action_result` en la bandeja (si la 007 lo quiere, lo agrega en su handler con `notify`); (d) la ruta pasa por
    el proxy (refresca la sesión si la hay; no la usa).
- [x] **T8. [agente] Interfaz: tarjeta de avisos, campana, `/avisos`, `?cancelar=`, cerrar sesión y marca en la agenda.** RF-2 a RF-17, RF-36, RF-38
  - Hecho cuando: tests de componentes de cada estado de la tarjeta, de la campana (incluido "9+"), de `/avisos`
    (vacío, cargando, error, "No llegó al celular", "Vencido") y de `/turnos?cancelar=<id>` (abre la hoja de la 004,
    con advertencia si es tarde, sin cancelar al cargar; turno ajeno o empezado no abre nada); capturas en 360 px,
    claro y oscuro, de cliente y Colo; cerrar sesión borra la suscripción del celular; la agenda muestra "Recibe
    avisos" / "Sin avisos".
  - Nota (2026-12-15): `src/app/avisos/` (`AvisosCard.tsx`, `Bell.tsx`, `BellSlot.tsx`, `AvisosList.tsx`,
    `page.tsx`, `actions.ts`, `push-client.ts`, con tests), campana en `AppFrame` (`current` acepta `"/avisos"`),
    `SignOutForm.tsx` (perfil, Colo y la franja de prueba), `signOut(form)`/`signOutEverywhere` en
    `ingresar/actions.ts` (test `signout.test.ts`), `?cancelar=` en `InicioClient` (`cancelId`, casos 8 a 10 en
    `InicioClient.test.tsx`), `reachableAppointments` en `src/server/notifications.ts` (integración en
    `notifications.test.ts`) y la marca en `AgendaDay` (`AgendaDay.test.tsx`). Capturas 360 px de cliente (claro) y
    Colo (oscuro) en el e2e de T9 (`/tmp/shots/avisos-*.png`). **Asumido:** (a) `/avisos` es bloqueante como las
    demás pantallas con sesión (MEMORY: un fallback de carga solo suma demora), así que no hay estado "cargando":
    hay vacío, lista y error con "Reintentar"; (b) la campana trae la cantidad del servidor al armar el marco
    (`BellSlot`, una consulta) y se pone al día con el mensaje del service worker, al leer la bandeja (evento
    `avisos-cambiaron`), al volver a la pestaña y al volver a mostrarse si pasaron más de 5 s; (c) en Inicio y en
    la agenda la tarjeta solo aparece para activar (o instalar en iPhone, o si están bloqueados); "activados" y "no
    soportado" se ven solo en Mi perfil; en Inicio aparece con al menos un turno de la cuenta; (d) con el permiso
    dado y una suscripción, la tarjeta vuelve a guardarla en el servidor cada vez que se muestra (cubre RF-12 y
    `pushsubscriptionchange`); (e) "Salir de todos los dispositivos" (solo Colo) borra **todas** las suscripciones
    de ese usuario (`forgetUser`; los avisos de Colo no tienen usuario y quedan); salir nunca falla por los avisos;
    (f) RF-36 se calcula en el servidor con una consulta (`reachableAppointments`, mismo criterio que
    `recipientDirectory`) y no como `reachableCustomers` del puerto: si falla, la agenda se ve sin la marca;
    (g) `?cancelar=` abre la confirmación de la 004 en la tarjeta del turno (con la advertencia de tarde) y limpia
    la dirección; si el turno no es de la cuenta o ya empezó, no abre nada; (h) la insignia de la campana usa el
    rojo del poste (no compite con el botón rojo de la pantalla). **Cambio del 2026-12-25:** la campana dejó de ser un
    enlace a `/avisos`: es un botón que abre una ventana flotante con los últimos 8 avisos (`Bell.tsx`,
    `popover.ts`, `recentAvisosAction`, tests en `Bell.test.tsx` y `popover.test.ts`, e2e en `avisos.py`); `/avisos`
    queda como "Ver todos los avisos".
- [x] **T9. [agente] e2e local y validación.** Criterios de finalización, casos 1 a 23
  - Hecho cuando: `tests/e2e/avisos.py` y los e2e anteriores pasan en local; la validación RF por RF (skill `sdd`)
    dice qué test cubre cada RF y cuáles quedan para la verificación manual de T10; `MEMORY.md` actualizado.
  - Nota (2026-12-15): `tests/e2e/avisos.py` en verde en local (Chromium con `channel="chromium"`: el sin pantalla
    clásico niega siempre el permiso). Chromium de código abierto **no puede suscribirse** al servicio de push
    (no tiene claves de Google): RF-6, RF-9 y la llegada real del push quedan para T10. También en verde en local:
    `turnos.py`, `a_cargo.py` (selector ajustado para no tomar la tarjeta de avisos), `manuales.py`, `ajustes.py`,
    `csp.py`; `npm run test:integration` 113/113; `npm run check` en verde.
  - Validación RF por RF:
    | RF | Cubierto por |
    |---|---|
    | RF-1 | `manifest.test.ts`, e2e (SW activo, manifest, sin errores de instalación); celular real: T10 |
    | RF-2, RF-3, RF-7, RF-8 | `AvisosCard.test.tsx`, `setup-state.test.ts`; iPhone real: T10 |
    | RF-4, RF-5 | `AvisosCard.test.tsx`, e2e (Mi perfil e Inicio) |
    | RF-6, RF-9, RF-10, RF-12 | `subscriptions.test.ts`, `notify.test.ts`, integración; tocar en un celular real: T10 |
    | RF-11 | `signout.test.ts`, e2e (suscripción del navegador borrada al salir) |
    | RF-13 a RF-17 | `inbox.test.ts`, `AvisosList.test.tsx`, `Bell.test.tsx`, `popover.test.ts`, integración, e2e (la campana abre una ventana, la cierran X, Esc y tocar afuera; leídos) |
    | RF-18 a RF-24 | `delivery.test.ts`, integración (`notifications.test.ts`, `tick.test.ts`, caso 13) |
    | RF-25 a RF-35 | `from-appointment-event.test.ts`, `render.test.ts`, integración, e2e (Nuevo turno, Turno cancelado) |
    | RF-36 | integración (`reachableAppointments`), `AgendaDay.test.tsx`, e2e ("Sin avisos") |
    | RF-37, RF-41 | `tests/sw/sw.test.ts`; botones en Android e iPhone sin botones: T10 |
    | RF-38 | `sw.test.ts`, `InicioClient.test.tsx`, e2e (`?cancelar=`); tocar "Cancelar turno" en Android: T10 |
    | RF-39, RF-40, RF-43 | `actions.test.ts`, `notice-actions.test.ts`, `route.test.ts`, `action-token.test.ts` |
    | RF-42 | `index.test.ts`, `notify.test.ts` |
    | RF-44, RF-45 | integración (`notifications.test.ts`, caso 21), migración `avisos-retencion` |
    | RF-46 | `tick.test.ts`, `route.test.ts`, integración `tick.test.ts`, e2e (401 y 200); Supabase Cron real: T10 |
    | RNF-1, RNF-2, RNF-5 | T10 (costo, tiempos y plataformas reales) |
    | RNF-3, RNF-4 | logs solo con código (tests), `csp.test.ts`, e2e sin errores de CSP |
    | RNF-6 | tests en Buenos Aires, UTC y Tokio (`npm test`) |
    **Pendiente:** crapper, dryer y mutator (no están en `tools/ub/` en este entorno).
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
  - Instructivo para Gonzalo (paso a paso):
    1. En tu máquina: `npx web-push generate-vapid-keys` (da una clave pública y una privada). Dos secretos más:
       `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` dos veces (uno para
       `ACTION_TOKEN_SECRET`, otro para `CRON_SECRET`). No los pegues en el chat ni en el repo.
    2. Vercel → proyecto → Settings → Environment Variables → Production: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
       `VAPID_SUBJECT` (`mailto:tu-correo`), `ACTION_TOKEN_SECRET`, `CRON_SECRET`. Faltan también, de la 005,
       `LINK_TOKEN_SECRET` y `LINK_HASH_PEPPER` si todavía no están.
    3. Supabase → SQL Editor (proyecto `ohfedpyxtowaeaafemkb`):
       `select vault.create_secret('<mismo valor que CRON_SECRET>', 'cron_secret');`
       `select vault.create_secret('https://barber-colo.vercel.app', 'app_url');`
    4. Supabase → Database → Extensions: que estén activos `pg_cron` y `pg_net` (la migración crea `pg_net`).
       Revisar la política de pausa del plan gratis y si `net._http_response` se borra sola (riesgo 5 del plan).
    5. Aprobar el deploy (entorno `production`); la migración `20261215100100_tick_cron.sql` crea `avisos-tic`.
    6. Probar en un Android (Chrome) y en un iPhone (iOS 16.4+, instalada desde Compartir → Agregar a inicio):
       Mi perfil → Activar avisos → Probar aviso; reservar con otra cuenta y ver el aviso de Colo; en Android,
       tocar "Cancelar turno" de un aviso "Colo te anotó un turno" (abre la cancelación, no cancela sola); Supabase
       → Integrations → Cron → `avisos-tic` con ejecuciones correctas. Confirmar también la licencia MPL-2.0 de
       `web-push` (T4).
