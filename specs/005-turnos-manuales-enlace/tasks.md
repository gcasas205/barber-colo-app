# Tareas — Spec 005: Turnos manuales, enlace secreto y vinculación

Estado: aprobado (2026-12-01, "ok") · Plan: [`plan.md`](plan.md)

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
  - Nota (2026-12-14): `src/app/colo/LoadTurno.tsx` (vista dibujada desde el estado, probada en
    `LoadTurno.test.tsx`), `SharePanel.tsx`, `manual-actions.ts` y `manual-types.ts`; tarjeta de la agenda con
    "Cargado por Colo" y "Enviar por WhatsApp" (`AgendaDay.tsx`). Caso de uso nuevo `barberStartsFor` (horarios
    libres de un servicio para cargar; `slots.ts` comparte `startsOn` con `isOffered` y `freeStarts`);
    `AgendaItem.origin`; `originOf`/`requestLinkIssuer` en `src/server/links.ts` (dirección del enlace desde el
    `Origin` de la acción). Capturas a 360 px en claro y oscuro con `next dev` y la base local.
    **Asumido:** (a) en lugar de una hoja modal, un panel en la misma agenda, en 3 pasos que se van abriendo;
    (b) "Enviar por WhatsApp" de la tarjeta pide el mensaje, lo muestra y recién ahí ofrece "Abrir WhatsApp"
    (dos toques): abrir `wa.me` después de esperar al servidor lo frena Safari como ventana emergente; (c) ese
    botón sale solo en los turnos que cargó Colo: el texto dice "Te anoté el turno", que no vale para una reserva
    del cliente; (d) RF-7 se detecta al confirmar (no al elegir el cliente) y el turno que ya tiene se muestra con
    Mover, Cancelar y reenviar; (e) al elegir el cliente se preselecciona el primer servicio y el día de la
    agenda (o hoy, si es pasado); (f) "Cliente nuevo" toma lo escrito en el buscador como nombre o celular.
    Pendiente: los clientes cargados por Colo siguen con la etiqueta "Invitado" en la tarjeta de la agenda
    (en el buscador dicen "Sin cuenta"); crapper, dryer y mutator no se corrieron (no están clonados en
    `tools/ub/` en este entorno).
- [x] **T8. [agente] Página `/t` del enlace.** RF-11 a RF-17, RNF-1, RNF-2
  - Hecho cuando: tests de componentes, cabeceras (`noindex`, `no-referrer`, CSP) y capturas.
  - Nota (2026-12-14): `src/app/t/` (`page.tsx` bloqueante con CSP con nonce, `LinkClient` lee el token de
    `location.hash` y lo manda en el cuerpo de `actions.ts`; `LinkContent` dibuja cada estado). Cabeceras en
    `src/shared/security/link-page.ts`: `Referrer-Policy: no-referrer` y `X-Robots-Tag: noindex, nofollow` (más
    los `<meta>`); el proxy pone la CSP pero no crea sesión en `/t`. Capturas en 360 px (claro y oscuro) y 1280 px
    con la app local: válido, cancelar (a tiempo y tarde), cambiar horario, Colo canceló, Colo movió, no válido;
    sin bloqueos de CSP. El e2e completo queda para `manuales.py` (T9).
    **Asumido** (Gonzalo delegó las dudas): (1) el selector de horario es el de Reservar, con la foto de la
    agenda (el servidor vuelve a verificar); la foto viaja solo si se puede cambiar. `linkFreeStarts` (T5) no
    lo usa la página. (2) Con 2 cambios: "Si necesitás otro horario, cancelalo y escribile a Colo" (sin cuenta
    no hay "reservar de nuevo"). (3) "Creá tu cuenta" lleva al ingreso (`/`). (4) El token queda en la barra
    de direcciones para poder volver a abrirlo. (5) Sin token, "ya no es válido" sin consultar al servidor.
    Igual que en Reservar, el horario actual figura como libre: elegirlo gasta un cambio (pendiente de decidir).
- [x] **T9. [agente] Clientes: aviso, vincular y desvincular; e2e y validación.** RF-18 a RF-22b, criterios de finalización
  - Hecho cuando: `tests/e2e/manuales.py` y los e2e anteriores en verde en local; validación RF por RF.
  - Nota (2026-12-14): `src/app/colo/Linking.tsx` (aviso con "Entendido" y "Desvincular"; "Vincular con una cuenta"
    en la tarjeta sin cuenta; "Vinculados a esta cuenta" con "Desvincular" en la tarjeta del titular), acciones en
    `link-actions.ts`. Casos de uso: `searchLinkTargets` (solo titulares y personas a cargo); `listCustomers` trae
    los vinculados de cada titular (`linked`, también los de sus personas a cargo); `LinkNotice.manualId`.
    Pendientes de T7 y T8: "Sin cuenta" en la agenda y en Clientes; el horario actual no se ofrece al cambiar
    (`skipStart` en `dayStarts`, `_reservar/reschedule-input.ts`) y, si llega igual, `rescheduleCore` no lo cuenta
    como cambio (sin evento ni aviso de tarde). e2e en local, en verde: `login`, `csp`, `booking`, `turnos`,
    `a_cargo`, `ajustes`, `pestanas`, `agenda_fresca` y `manuales` (los de velocidad no se corrieron). Capturas
    en 360 px (claro y oscuro). crapper, dryer y mutator no se corrieron (no están en `tools/ub/`).
    **Asumido** (Gonzalo delegó las dudas): (a) los vinculados no aparecen aparte en Clientes (como en la 002):
    se ven y se desvinculan desde la tarjeta del titular, aunque se hayan vinculado con una persona a cargo
    ("Juan · con Tomi"); (b) "Sin cuenta" para todo cliente sin cuenta en las pantallas de Colo (también el
    invitado de la 002, RF-19 decía "invitado"); (c) "Vincular con una cuenta" se ofrece a todo cliente sin
    cuenta, también al invitado que entró solo (es lo mismo que la 002 hace sola al registrarse); (d) el aviso se
    cierra con "Entendido" (verlo no lo cierra: cargar una pantalla no puede tener efectos); (e) vincular y
    desvincular piden confirmación, con botón azul (no es la acción principal de la pantalla).
    **Para Gonzalo (límite del plan):** si el sistema vinculó solo porque la cuenta cargó el mismo celular
    (RF-18), "Desvincular" no se puede hasta que la cuenta cambie de celular: el celular es único entre los no
    vinculados (I-10) y los dos quedarían con el mismo (`PHONE_TAKEN`, el plan §4 ya lo preveía). La pantalla lo
    explica. Para que sirva de verdad hay que decidir quién se queda sin el celular al separarlos (por ejemplo,
    el cliente sin cuenta, lo que pide cambiar el `check` de la base): queda para decidir.

### Validación RF por RF (2026-12-14, local)

| RF | Cómo se verificó | Estado |
|---|---|---|
| RF-1 a RF-5 | Tests de `manual.ts` (memoria e integración), `LoadTurno.test.tsx`; e2e `manuales.py` (buscar, cliente nuevo, celular repetido, cargar) | Cumple |
| RF-6 | Depende de la 008 (no hay bloqueos todavía) | Pendiente (008) |
| RF-7 | Caso 11 en memoria; e2e (muestra el turno con Mover) | Cumple |
| RF-8 | `whatsappText` y e2e (celular, texto y enlace con `#`) | Cumple; **el texto lo tiene que aprobar Gonzalo** |
| RF-9 | Integración (`shareFor` rearma el mismo enlace); e2e "Enviar por WhatsApp" de la tarjeta | Cumple |
| RF-10 | Caso 12 en memoria e integración (sin enlace, al celular del titular) | Cumple (sin e2e) |
| RF-11, RF-17 | `LinkContent.test.tsx`; e2e (nombre de pila, sin celular ni apellido, "Creá tu cuenta") | Cumple |
| RF-12 | Tests de `link.ts` (caso 4: dos cambios) e integración; e2e (cambia, mismo enlace, cancela; el horario actual no se ofrece) | Cumple |
| RF-13 | `LinkContent.test.tsx` (no ofrece confirmar) | Cumple (fuera de alcance hasta 006/007) |
| RF-14 | `linkIsValid` (caso 15 en tres zonas); e2e (cancelado, inventado, vinculado) | Cumple |
| RF-15 | Memoria e integración (N = 20 en 10 min) | Cumple (sin e2e) |
| RF-16 | Memoria, integración y `LinkContent.test.tsx` (movió y canceló, con motivo) | Cumple (sin e2e) |
| RF-18 | Caso 7 en memoria e integración; e2e local (aviso a Colo) | Cumple, con el límite de "Desvincular" de arriba |
| RF-19 a RF-21 | Casos 8 y 9 en memoria, integración (dos a la vez, búsqueda solo de cuentas); e2e (vincular con confirmación) | Cumple |
| RF-22 | Caso 13 en memoria; e2e (el turno pasa a la app de la cuenta, el enlace deja de servir). Con dos turnos no reserva otro: regla de la 004 (cualquier turno futuro bloquea) | Cumple |
| RF-22b | Caso 14 en memoria e integración; e2e (vuelve a "Sin cuenta", enlace nuevo, el viejo no vuelve) | Cumple (ver límite de RF-18) |
| RF-23 | Cada caso de uso devuelve `NOT_ALLOWED` o vacío para quien no es Colo (tests) | Cumple |
| RF-24 | T3 (caso 10, memoria e integración); el enlace solo abre su turno (tests de `link.ts`) | Cumple |
| RNF-1, RNF-2 | `link-token` (256 bits, hash con pepper); e2e de cabeceras (`noindex`, `no-referrer`); token después de `#` | Cumple |
| RNF-3 | Integración: carga y reserva a la vez (caso 2), vincular dos veces a la vez | Cumple |
| RNF-4 | `test:tz` (UTC y Tokio); capturas en 360 px | Cumple |

Criterio de finalización pendiente: el e2e en producción (T10).
- [ ] **T10. [persona] Variables en Vercel, despliegue y e2e en producción.**
  - Hecho cuando: `LINK_TOKEN_SECRET` y `LINK_HASH_PEPPER` cargadas en Production, Gonzalo aprueba el
    deploy y `manuales.py` pasa en producción.
