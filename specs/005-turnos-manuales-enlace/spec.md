# Spec 005 — Turnos manuales, enlace secreto y vinculación

Estado: clarificada (2026-12-01, ver `clarificacion.md`); plan aprobado

Origen: `docs/analisis.md` (RN-25 a RN-27, RN-34, RF-14 a RF-18, RNF-06, RNF-07, D-07, D-19),
`docs/casos-de-uso.md` (CU-09, CU-15, CU-21), `docs/dominio.md` (P-08, P-14, P-16, I-10, I-11),
`docs/diseno/02-base-de-datos.md` (`link_token_hash`, `linked_to`), `docs/diseno/03-backend.md` §9
(enlace de invitado, límite de intentos por IP) y lo que dejaron afuera las specs 002, 004 y 004b.

## Contexto y objetivo

Hoy Colo coordina muchos turnos por WhatsApp con clientes que no van a usar la app. Esta spec le deja
**cargar un turno a mano** en su agenda, **mandarle al cliente un enlace secreto** por WhatsApp con un
mensaje ya escrito, y que el cliente **vea, confirme, cancele o cambie** ese turno desde el enlace sin
crear cuenta. Si más adelante ese cliente se registra, Colo puede **vincular** su historial a la cuenta.

## Usuarios

- **Barbero (Colo):** carga turnos a mano, comparte el enlace y vincula clientes.
- **Cliente manual:** persona sin cuenta cargada por Colo (nombre y celular). Gestiona su turno solo por el enlace.
- **Titular:** cliente con cuenta al que se le puede vincular un cliente manual (él o una persona a cargo).

## Historias de usuario

- HU-1. Como barbero, quiero anotar en la app el turno que acordé por WhatsApp, para tener toda la agenda en un lugar.
- HU-2. Como barbero, quiero mandarle al cliente el turno por WhatsApp con un toque, sin escribir el mensaje.
- HU-3. Como cliente sin cuenta, quiero ver mi turno y cancelarlo o cambiarlo desde el enlace, sin registrarme.
- HU-4. Como barbero, quiero que cuando un cliente manual se registre, su historial pase a su cuenta.

## Definiciones

- **Turno manual:** turno con origen `manual`, creado por el barbero para un cliente.
- **Cliente manual:** cliente sin cuenta (`role = 'guest'`), con nombre y celular (I-10: celular único entre clientes activos no vinculados). Lo carga Colo o es un invitado que reservó solo; los dos se pueden vincular.
- **Enlace de turno:** dirección `/t#<token>`: el token va después de `#` para que el navegador no lo mande al servidor ni a ningún sitio. Es un HMAC de 256 bits del turno y un número al azar de 128 bits; en la base se guarda solo ese número y el hash del token (DB-04, `LINK_HASH_PEPPER`).
- **Vincular:** marcar un cliente manual como `linked_to` un cliente de una cuenta (titular o persona a cargo), de modo que su historial cuente como de ese cliente (I-11: no se vincula dos veces).

## Requisitos funcionales

**Cargar turno manual (CU-15, P-08)**
- RF-1. CUANDO el barbero elige "Cargar turno" en su agenda, EL SISTEMA le pide servicio y horario, y le ofrece solo horarios libres para ese servicio dentro de las franjas del local. Como cuando Colo mueve un turno (004, RF-25), no rigen la anticipación mínima ni la ventana de días (decisión del 2026-12-02).
- RF-2. EL SISTEMA le permite buscar al cliente por nombre o celular entre los clientes existentes (titulares, personas a cargo y manuales activos) y elegirlo.
- RF-3. SI no existe, ENTONCES EL SISTEMA le permite cargar nombre y celular y crea un cliente manual.
- RF-4. SI el celular cargado ya pertenece a otro cliente, ENTONCES EL SISTEMA no crea uno nuevo: le muestra el existente y le pide elegirlo.
- RF-5. CUANDO el barbero confirma, EL SISTEMA crea el turno con origen manual, precio del servicio congelado y estado inicial según la hora (reglas de la 004). Si el cliente es manual, genera el enlace secreto; si tiene cuenta (titular o persona a cargo), no genera enlace y el turno aparece en la app del titular.
- RF-6. SI el cliente está bloqueado o requiere aprobación, ENTONCES EL SISTEMA lo advierte y deja seguir; el turno no queda PendienteAprobación (lo cargó el barbero). *Depende de la spec 008; hasta entonces no hay bloqueos que advertir.*
- RF-7. SI el cliente elegido ya tiene un turno futuro activo, ENTONCES EL SISTEMA no crea otro (mismo límite que la 004) y le muestra al barbero ese turno para cambiarlo o cancelarlo.

**Compartir por WhatsApp (RF-15 del análisis)**
- RF-8. CUANDO el barbero toca "Enviar por WhatsApp", EL SISTEMA abre WhatsApp (`wa.me`) con el celular del cliente y un mensaje ya escrito con día, hora, servicio, precio y el enlace. El texto lo propone el plan y lo aprueba Gonzalo en la validación.
- RF-9. EL SISTEMA permite volver a enviar el mensaje desde el turno en la agenda mientras el turno esté activo, en los turnos que cargó Colo (en los que reservó el cliente por su cuenta el texto "Te anoté el turno" no corresponde).
- RF-10. SI el turno es de un cliente con cuenta, ENTONCES EL SISTEMA ofrece igual "Enviar por WhatsApp" al celular del titular, con el mismo mensaje pero sin enlace (para una persona a cargo, nombrándola).

**Página del enlace (CU-09, RN-26, RN-27)**
- RF-11. CUANDO alguien abre un enlace válido, EL SISTEMA muestra día, hora, servicio, precio, estado y el nombre de pila del cliente; nunca el celular ni el historial (RNF-07).
- RF-12. EL SISTEMA permite desde el enlace cancelar y reprogramar el turno con los mismos plazos y límites que la 004 (P-14: hasta 2 reprogramaciones; cancelación tarde con menos de 4 h). Reprogramar conserva el mismo enlace.
- RF-13. La confirmación del turno desde el enlace (pedido de confirmación, RN-34) llega con las specs 006 y 007; en esta spec la página no la ofrece.
- RF-14. SI el enlace no existe, el cliente canceló el turno, ya pasó su hora de fin (inicio + duración) o el cliente fue vinculado, ENTONCES EL SISTEMA muestra "Este enlace ya no es válido", sin ningún dato del turno, y la misma respuesta en todos esos casos.
- RF-15. SI una misma conexión llega a 20 intentos fallidos en 10 minutos, ENTONCES EL SISTEMA deja de validar enlaces desde esa conexión hasta que pase la ventana. Se guarda un hash de la IP, nunca la IP.
- RF-16. CUANDO Colo cancela o mueve un turno manual, EL SISTEMA lo muestra en la página del enlace, con el motivo. Si lo canceló, la página muestra el turno cancelado (día, hora, servicio y motivo, sin poder cambiarlo) hasta la hora de fin (cambio del 2026-12-02).
- RF-17. EL SISTEMA muestra siempre en la página, abajo y discreta, una invitación opcional a crear cuenta. **En pausa (2026-12-25):** la invitación está oculta hasta que esté el ingreso con Google (`SHOW_ACCOUNT_INVITE` en `LinkPieces.tsx`).

**Vincular cliente (CU-21, RF-18 del análisis)**
- RF-18. CUANDO un cliente con cuenta completa su perfil con un celular que coincide con el de un cliente sin cuenta activo, EL SISTEMA los une para que la cuenta pueda guardar su celular (es único, I-10), pero la vinculación queda PENDIENTE: no se mueve ningún turno y el enlace del cliente sigue sirviendo. Colo ve el aviso (en Clientes y en la campanita) y decide: **aprobar** (los turnos pasan a la cuenta y el enlace deja de servir, como RF-20) o **rechazar** (a la cuenta se le saca ese celular y el cliente queda como estaba). *(Cambio del 2026-12-25: el celular no se verifica, así que unirlos y mover los turnos solos dejaba que cualquiera con una cuenta se quedara con los turnos de otro. El 2026-12-01 había sido automática con aviso a Colo.)* Una vinculación pendiente no se "desvincula": se rechaza.
- RF-19. EL SISTEMA permite además al barbero vincular a mano un cliente manual con un titular o con una persona a cargo (P-16), buscándolos por nombre o celular.
- RF-20. CUANDO el barbero vincula, EL SISTEMA marca el cliente manual como vinculado; sus turnos pasados y futuros pasan a contar para el cliente de la cuenta, y el celular deja de ocupar el índice único.
- RF-21. SI el cliente manual ya está vinculado, o se intenta vincular un cliente consigo mismo, ENTONCES EL SISTEMA no cambia nada (I-11).
- RF-22. SI los dos clientes tienen un turno futuro activo cada uno, ENTONCES EL SISTEMA vincula igual: el cliente ve los dos turnos en su app y puede cancelar uno; mientras tenga más de uno, no puede reservar otro. El enlace del turno manual deja de servir.
- RF-22b. CUANDO el barbero desvincula un cliente vinculado por error, EL SISTEMA lo vuelve a separar y le devuelve los turnos que tenía al vincular (el sistema guarda esa lista al vincular). Sus turnos futuros manuales vuelven a tener enlace válido (uno nuevo, que Colo puede reenviar).

**Autorización**
- RF-23. Solo el barbero carga turnos manuales, crea clientes manuales, reenvía enlaces, vincula y desvincula.
- RF-24. El enlace da acceso solo a su turno: no permite ver otros turnos ni datos del cliente.

## Requisitos no funcionales

- RNF-1. **Seguridad del enlace:** token de al menos 128 bits de aleatoriedad criptográfica, guardado solo como hash con pepper; comparación en tiempo constante; la página no se indexa (`noindex`) y no manda el token a terceros (sin `Referer` hacia afuera).
- RNF-2. **Privacidad:** el token nunca aparece en logs (principio 8 de la constitución). La página no muestra celular ni historial.
- RNF-3. **Consistencia:** crear el turno manual respeta las mismas garantías de concurrencia que la 004 (un horario, un turno); vincular bloquea las dos filas de clientes.
- RNF-4. **Hora local y lógica pura, accesibilidad, diseño y portabilidad:** como en la 004.

## Casos límite

1. Colo carga a "Juan" con un celular que ya tiene un titular: no se crea un manual nuevo; se le ofrece el titular.
2. Colo carga un turno a las 16:00 y un cliente con cuenta reserva las 16:00 a la vez: solo uno queda.
3. El cliente abre el enlace, cancela; al abrirlo otra vez ve "ya no es válido".
4. El cliente reprograma desde el enlace dos veces; la tercera no se ofrece. El enlace sigue siendo el mismo.
5. Un token inventado, uno de un turno que canceló el cliente, uno de un turno pasado y uno de un cliente ya vinculado dan la misma página, sin datos. (Si Colo canceló el turno, la página muestra el motivo hasta la hora de fin: RF-16.)
6. Muchos tokens al azar desde una conexión: al llegar a 20 fallos en 10 minutos, se rechazan sin buscar el token (ni siquiera uno bueno).
7. Una cuenta se registra con el celular de un cliente manual: queda pendiente; el enlace y el turno siguen como estaban. Colo aprueba (los turnos pasan a la cuenta y el enlace deja de servir) o rechaza (a la cuenta se le saca el celular).
8. Colo vincula al chico cargado a mano como persona a cargo de su padre (P-16).
9. Intentar vincular un cliente ya vinculado: no cambia nada.
10. Un cliente invitado (sesión anónima, spec 002) no puede usar el enlace de otro para ver sus datos fuera de ese turno.
11. Colo intenta cargar un segundo turno a un cliente que ya tiene uno el jueves: no se crea y ve el del jueves.
12. Colo carga a mano el turno de un titular: no hay enlace, el titular lo ve en su app y el WhatsApp sale sin enlace.
13. Juan (manual) tiene turno el jueves por enlace y su cuenta tiene otro el viernes: se vinculan, ve los dos, el enlace del jueves ya no sirve; cancela uno y recién entonces puede reservar.
14. Colo desvincula a Juan: vuelve a ser manual con su turno del jueves y un enlace nuevo; la cuenta queda con el del viernes.
15. El turno de las 16:00 (30 min) se abre a las 16:29: válido; a las 16:30: "ya no es válido".

## Avisos en el encabezado (pedido de Gonzalo, 2026-12-25)

No es parte de la idea original de la 005 pero se construyó acá, así que se declara:
- RF-25. EL SISTEMA muestra en el encabezado de las pantallas con sesión una campanita con el contador de avisos, que abre una ventana flotante (no modal, sin ir a otra pantalla). Para el cliente: lo último que Colo hizo con sus turnos (cancelar o mover), con "Entendido". Para Colo: las vinculaciones por aprobar y los turnos nuevos de cada día, con "Ver". Se cierra con Esc, tocando afuera o con la X.

## Fuera de alcance

- Recordatorio y pedido de confirmación en la página del enlace (RN-34): specs 006 y 007.
- Bloqueos y aprobación por faltas (RF-6 se completa con la 008).
- Envío automático por WhatsApp (bot o API): fuera de v1 (`docs/analisis.md`).

## Criterios de finalización

- Todos los RF con al menos un test automático; casos límite 1 a 15 cubiertos.
- e2e en producción con Colo (demo): carga un turno a mano para un cliente nuevo, abre el mensaje de WhatsApp, abre el enlace en otra sesión, lo reprograma y lo cancela; después vincula un cliente manual de prueba con el cliente de prueba 1. Todo lo que crea la prueba queda cancelado o marcado como de prueba.
