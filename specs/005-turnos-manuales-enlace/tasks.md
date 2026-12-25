# Tareas — Spec 005: Turnos manuales, enlace secreto y vinculación

Estado: T1 a T9 hechas y revisadas (en local); falta T10 · Plan: [`plan.md`](plan.md)

- [x] **T1. [agente] Enlace y texto de WhatsApp (funciones puras).** RF-8, RF-10, RF-14, RNF-1
  - Hecho cuando: tests de `link-token`, `linkIsValid` (casos 3, 5, 15 en las tres zonas) y `whatsappText`.
- [x] **T2. [agente] Migración, tipos y variables.** RF-5, RF-9, RF-15, RF-20, RF-22b
  - Hecho cuando: `db reset`, `db:types`, advisors limpios, tests de grants e índice único del hash;
    `LINK_TOKEN_SECRET` y `LINK_HASH_PEPPER` en `linkEnv()` y en `.env.example`.
  - Nota (2026-12-01): migración y tests corridos contra Postgres 17 con un Supabase mínimo (sin Docker);
    falta `npx supabase db advisors` con la base local de Supabase.
- [x] **T3. [agente] Arreglo 002 RF-17: un invitado solo ve los turnos de su dispositivo.** RF-24, caso 10
  - Hecho cuando: test en memoria e integración; e2e anteriores en verde.
  - Nota (2026-12-01): tests en memoria e integración en verde; los e2e se corren en T9 (necesitan Auth de Supabase).
- [x] **T4. [agente] Colo carga turnos: buscar, cliente nuevo, `bookByBarber`, `shareFor`.** RF-1 a RF-10, RF-23
  - Hecho cuando: tests en memoria (casos 1, 11, 12) e integración (caso 2).
  - Nota (2026-12-02): `customers/application/manual.ts` (`searchCustomers`, `createManualCustomer`),
    `appointments/application/manual.ts` (`bookByBarber`, `shareFor`) y `src/server/links.ts` (`linkIssuer`). El doble
    de Turnos pasó a `memory-deps.ts`; `isOffered` y `endOf` a `slots.ts`. CRAP < 10, sin duplicados, mutator 100%.
    **Cambio (2026-12-02, Gonzalo):** al cargar, Colo no tiene anticipación mínima ni ventana, como al mover
    (004, RF-25); el plan §4 decía "con las reglas del cliente".
- [x] **T5. [agente] Casos de uso del enlace y límite por IP.** RF-11 a RF-16, RF-24
  - Hecho cuando: tests de los casos 3 a 6 y 15.
  - Nota (2026-12-02): `appointments/application/link.ts` (`openLink`, `cancelByLink`, `rescheduleByLink`,
    `linkFreeStarts`). Cancelar y reprogramar del cliente pasaron a `changes.ts` (los usan la app y el enlace);
    los horarios libres para mover, a `slots.ts` (`freeStarts`). Cancelar borra el enlace. Ventana de fallos:
    `at > ahora − 10 min`. Mutator 100% en `link.ts`, `changes.ts` y `slots.ts`.
    **Cambio (2026-12-02, Gonzalo):** si Colo cancela, el enlace muestra el turno cancelado con el motivo hasta
    la hora de fin (clarificación 10).
- [x] **T6. [agente] Vincular y desvincular (a mano y al registrarse).** RF-18 a RF-22b
  - Hecho cuando: tests de los casos 7, 8, 9, 13 y 14, en memoria e integración.
  - Nota (2026-12-02): `customers/application/linking.ts` (`linkCustomers`, `unlinkCustomer`, `listLinkNotices`,
    `dismissLinkNotice`); `applyProfile` vincula con `linkInTx` (sistema). `saveProfile` y `saveContact` reciben
    `now` (opcional). Clientes mueve los turnos en la misma transacción (plan §4). `demo:purge` ahora deshace las
    vinculaciones con clientes de prueba (devuelve los turnos movidos) y las borra: si no, el borrado fallaba por
    la clave foránea. Los tests que borran todos los clientes borran antes `customer_links`.
- [x] **T7. [agente] Agenda: "Cargar turno" y "Enviar por WhatsApp".** RF-1 a RF-10
  - Hecho cuando: tests de componentes y capturas en 360 px.
  - Nota (2026-12-25): botón "Cargar turno" en la agenda y hoja de 3 pasos (`CargarTurno.tsx`, `CargarSteps.tsx`,
    `<dialog>` nativo); acciones en `cargar-actions.ts`; `barberSlots` para los horarios del servicio nuevo.
    La tarjeta del turno muestra "Cargado por Colo" y "Enviar por WhatsApp" (`AgendaItem.origin`). Corrido en un
    navegador real a 360 px con `tests/e2e/manuales.py` (parte T7; T9 suma enlace y vinculación) y revisadas las
    capturas. **Decisiones mías, para revisar:**
    - "Enviar por WhatsApp" en la agenda solo en los turnos **cargados por Colo**. En los que reservó el cliente
      (un invitado, por ejemplo) el texto "Te anoté el turno…" no corresponde; esos siguen con el enlace al celular.
    - A un cliente sin cuenta cuyo turno cargó Colo, la tarjeta lo rotula "Sin cuenta" (y no "Invitado", que es
      quien reservó solo).
    - RF-7: con un turno futuro la hoja muestra cuál es y "Ver ese turno" (lleva a su día, donde están Mover y
      Cancelar); no repite esos controles dentro de la hoja.
    - La dirección del enlace sale de `APP_URL` si está definida; si no, de la petición de Colo (autenticado).
      Hay que definir `APP_URL` en Vercel junto con las dos claves del enlace (T10).
    - Las claves del enlace se leen al armarlo: cargar el turno de un cliente con cuenta no las necesita.
- [x] **T8. [agente] Página `/t` del enlace.** RF-11 a RF-17, RNF-1, RNF-2
  - Hecho cuando: tests de componentes, cabeceras (`noindex`, `no-referrer`, CSP) y capturas.
  - Nota (2026-12-25): `src/app/t/` (`page.tsx`, `LinkClient`, `TurnoCard`, `ChangeTime`, `LinkPieces`, `actions.ts`).
    Cabeceras de `/t` en `src/shared/security/headers.ts` (que ahora arma las de `next.config.ts`): `Referrer-Policy:
    no-referrer`, `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, más las etiquetas `robots` y
    `referrer` de la página. El proxy le pone la CSP con nonce pero no abre ni renueva sesión (`isLinkPath`).
    Verificado en un navegador real a 360 px (`tests/e2e/manuales.py`, parte T8): cabeceras, CSP, sin cookies, el
    token no viaja en ninguna dirección ni `Referer`, cambiar horario, cancelar (el enlace deja de servir), enlace
    inventado y `/t` sin nada, y la cancelación de Colo con su motivo. Capturas revisadas.
    **Decisiones mías, para revisar:**
    - "Cambiar horario" usa el mismo selector que Reservar (como pide el plan). Por eso borré `linkFreeStarts`, que
      escribí en la T5 para esto y quedó sin uso (también la rama "con las reglas del cliente" de `slotStarts`).
    - La invitación a crear cuenta (RF-17) aparece siempre, también en "enlace no válido" y en "cancelaste".
      Promete que "si usás este mismo celular, este turno pasa a tu cuenta" (es RF-18). Hoy "Crear mi cuenta" lleva
      al ingreso (`/`), porque Google todavía no está (spec de publicación).
    - Un token de más de 200 caracteres no se busca ni cuenta como intento (no puede ser un token).
    - `/t` lleva el encabezado y el pie públicos (WhatsApp e Instagram de Colo), no la barra de la app.
- [x] **T9. [agente] Clientes: aviso, vincular y desvincular; e2e y validación.** RF-18 a RF-22b, criterios de finalización
  - Hecho cuando: `tests/e2e/manuales.py` y los e2e anteriores en verde en local; validación RF por RF.
  - Nota (2026-12-25): `/colo/clientes` con avisos de cuentas vinculadas solas (`AvisosVinculacion`), "Vincular con…" en
    los clientes sin cuenta y "Vinculados" con "Desvincular" en cada cuenta (`Vinculos.tsx`); `listLinkedManuals`.
    Validación en `validacion.md`. e2e en verde: `manuales.py` 63, `login.py` 16, `turnos.py` 24, `a_cargo.py` 19, `ajustes.py`
    26, `pestanas.py` 18, `csp.py` 4. **No** pasan por razones ajenas: `booking.py` (depende de la hora del día) y
    `agenda_fresca.py` (necesita `psql`).
    **Decisiones y hallazgos, para revisar:**
    - "Desvincular" vive en la tarjeta de la **cuenta** (sección "Vinculados") y en el aviso, no en la del cliente
      vinculado: un cliente vinculado deja de estar en la lista, así que el plan ("en uno vinculado, Desvincular") no tenía
      dónde mostrarse.
    - Los avisos se dan por vistos al mostrarse (como el "Nuevo" de la agenda); después, "Desvincular" sigue en la tarjeta.
    - Hallazgo: **RF-22 no se cumplía** (la cuenta veía un solo turno por persona). Corregido: `getMyAppointments` trae todos
      y Inicio muestra "Tu otro turno".
    - Hallazgo: regresión en Clientes (el sobrenombre no se actualizaba), atrapada por `login.py` y corregida.
    - Desvincular a quien se vinculó solo al registrarse da `PHONE_TAKEN` mientras la cuenta tenga ese celular (RF-22b).
- [x] **Revisión del 2026-12-25 (agentes con siete skills) y sus correcciones.** Ver `validacion.md` y `clarificacion.md` 14 a 19.
  - Nota: la vinculación automática por celular pasó a necesitar la aprobación de Colo (migración `20261225100000_link_approval.sql`:
    `approved_at` en `customer_links`, sin `seen_by_barber_at`). Se corrigieron 11 puntos de diseño, código y textos. Abiertos: vocabulario
    "Sin cuenta" / "Invitado", dos íconos de WhatsApp en la tarjeta, "Cliente nuevo" que crea el cliente antes del turno, acciones sin tests.
- [ ] **T10. [persona] Variables en Vercel, despliegue y e2e en producción.**
  - Además: `APP_URL`, confirmar `IP_HASH_PEPPER` (sin ella `/t` da error 500 en producción), aplicar la migración `20261225100000`, y
    **apagar las cuentas de prueba y correr `demo:purge` antes de cargar el primer cliente real** (con ellas activas, Colo de prueba ve
    y cancela turnos reales).
  - Hecho cuando: `LINK_TOKEN_SECRET` y `LINK_HASH_PEPPER` cargadas en Production, Gonzalo aprueba el
    deploy y `manuales.py` pasa en producción.
