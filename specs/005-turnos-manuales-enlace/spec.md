# Spec 005 — Turnos manuales, enlace secreto y vinculación

Estado: borrador (falta clarificación; ver "Preguntas abiertas")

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
- **Cliente manual:** cliente con `role = 'manual'`, sin cuenta, con nombre y celular (I-10: celular único entre clientes activos no vinculados).
- **Enlace de turno:** dirección `/t/<token>` con un token aleatorio largo; en la base se guarda solo su hash (DB-04, `LINK_HASH_PEPPER`).
- **Vincular:** marcar un cliente manual como `linked_to` un cliente de una cuenta (titular o persona a cargo), de modo que su historial cuente como de ese cliente (I-11: no se vincula dos veces).

## Requisitos funcionales

**Cargar turno manual (CU-15, P-08)**
- RF-1. CUANDO el barbero elige "Cargar turno" en su agenda, EL SISTEMA le pide servicio y horario, y le ofrece solo horarios libres para ese servicio (mismas reglas de disponibilidad que la 001 y la 004).
- RF-2. EL SISTEMA le permite buscar al cliente por nombre o celular entre los clientes existentes (titulares, personas a cargo y manuales activos) y elegirlo.
- RF-3. SI no existe, ENTONCES EL SISTEMA le permite cargar nombre y celular y crea un cliente manual.
- RF-4. SI el celular cargado ya pertenece a otro cliente, ENTONCES EL SISTEMA no crea uno nuevo: le muestra el existente y le pide elegirlo.
- RF-5. CUANDO el barbero confirma, EL SISTEMA crea el turno con origen manual, precio del servicio congelado y estado inicial según la hora (reglas de la 004), y genera el enlace secreto.
- RF-6. SI el cliente está bloqueado o requiere aprobación, ENTONCES EL SISTEMA lo advierte y deja seguir; el turno no queda PendienteAprobación (lo cargó el barbero). *Depende de la spec 008; hasta entonces no hay bloqueos que advertir.*
- RF-7. SI el cliente elegido ya tiene un turno futuro activo, ENTONCES EL SISTEMA ... *(ver pregunta abierta 2)*.

**Compartir por WhatsApp (RF-15 del análisis)**
- RF-8. CUANDO el barbero toca "Enviar por WhatsApp", EL SISTEMA abre WhatsApp (`wa.me`) con el celular del cliente y un mensaje ya escrito con día, hora, servicio, precio y el enlace.
- RF-9. EL SISTEMA permite volver a enviar el enlace desde el turno en la agenda mientras el turno esté activo.
- RF-10. SI el turno es de un titular o de una persona a cargo (cliente con cuenta), ENTONCES EL SISTEMA ... *(ver pregunta abierta 3)*.

**Página del enlace (CU-09, RN-26, RN-27)**
- RF-11. CUANDO alguien abre un enlace válido, EL SISTEMA muestra día, hora, servicio, precio, estado y el nombre de pila del cliente; nunca el celular ni el historial (RNF-07).
- RF-12. EL SISTEMA permite desde el enlace cancelar y reprogramar el turno con los mismos plazos y límites que la 004 (P-14: hasta 2 reprogramaciones; cancelación tarde con menos de 4 h). Reprogramar conserva el mismo enlace.
- RF-13. La confirmación del turno desde el enlace (pedido de confirmación, RN-34) llega con las specs 006 y 007; en esta spec la página no la ofrece.
- RF-14. SI el enlace no existe, el turno se canceló o ya terminó, ENTONCES EL SISTEMA muestra "Este enlace ya no es válido", sin ningún dato del turno, y la misma respuesta en los tres casos.
- RF-15. SI una misma IP falla más de N intentos en 10 minutos, ENTONCES EL SISTEMA deja de validar enlaces desde esa IP hasta que pase la ventana (N a definir en el plan).
- RF-16. CUANDO Colo cancela o mueve un turno manual, EL SISTEMA lo muestra en la página del enlace, con el motivo si lo hay.
- RF-17. EL SISTEMA muestra en la página una invitación opcional a crear cuenta, sin obligar.

**Vincular cliente (CU-21, RF-18 del análisis)**
- RF-18. CUANDO un cliente con cuenta completa su perfil con un celular que coincide con el de un cliente manual activo, EL SISTEMA le propone al barbero vincularlos (no vincula solo).
- RF-19. EL SISTEMA permite además al barbero vincular a mano un cliente manual con un titular o con una persona a cargo (P-16), buscándolos por nombre o celular.
- RF-20. CUANDO el barbero vincula, EL SISTEMA marca el cliente manual como vinculado; sus turnos pasados y futuros pasan a contar para el cliente de la cuenta, y el celular deja de ocupar el índice único.
- RF-21. SI el cliente manual ya está vinculado, o se intenta vincular un cliente consigo mismo, ENTONCES EL SISTEMA no cambia nada (I-11).
- RF-22. SI los dos clientes tienen un turno futuro activo cada uno, ENTONCES EL SISTEMA ... *(ver pregunta abierta 4)*.

**Autorización**
- RF-23. Solo el barbero carga turnos manuales, crea clientes manuales, reenvía enlaces y vincula.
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
5. Un token inventado, uno de un turno cancelado y uno de un turno pasado dan la misma página, sin datos.
6. Muchos tokens al azar desde una IP: después de N fallos, se rechazan sin consultar la base.
7. Un cliente manual se registra con su celular: Colo ve la propuesta de vincular; hasta que acepta, siguen separados.
8. Colo vincula al chico cargado a mano como persona a cargo de su padre (P-16).
9. Intentar vincular un cliente ya vinculado: no cambia nada.
10. Un cliente invitado (sesión anónima, spec 002) no puede usar el enlace de otro para ver sus datos fuera de ese turno.

## Fuera de alcance

- Recordatorio y pedido de confirmación en la página del enlace (RN-34): specs 006 y 007.
- Bloqueos y aprobación por faltas (RF-6 se completa con la 008).
- Envío automático por WhatsApp (bot o API): fuera de v1 (`docs/analisis.md`).
- Separar ("desvincular") clientes vinculados por error. *(ver pregunta abierta 5)*

## Preguntas abiertas (para clarificación)

1. **Vencimiento del enlace:** RN-27 dice que deja de servir cuando el turno termina o se cancela. ¿"Termina" es la hora de fin del turno, o el fin del día?
2. **Un turno futuro por cliente:** la 004 limita a un turno futuro activo por cliente. ¿Colo puede cargar a mano un segundo turno para el mismo cliente, o rige el mismo límite?
3. **Turno manual para un cliente con cuenta:** si Colo carga a mano el turno de un titular, ¿se genera enlace igual, o el titular lo ve directamente en su app y no hace falta enlace?
4. **Vincular con dos turnos futuros:** si el manual y el cliente con cuenta tienen cada uno un turno futuro, ¿se bloquea la vinculación hasta cancelar uno, o se permiten los dos?
5. **Desvincular:** ¿hace falta poder deshacer una vinculación equivocada en v1?
6. **Texto del mensaje de WhatsApp:** ¿hay un texto que Colo ya usa y quiere conservar?
7. **Invitación a crear cuenta (RF-17):** ¿se muestra siempre o solo después de cancelar o cambiar?

## Criterios de finalización

- Preguntas abiertas respondidas en `clarificacion.md`.
- Todos los RF con al menos un test automático; casos límite 1 a 10 cubiertos.
- e2e en producción con Colo (demo): carga un turno a mano para un cliente nuevo, abre el mensaje de WhatsApp, abre el enlace en otra sesión, lo reprograma y lo cancela; después vincula un cliente manual de prueba con el cliente de prueba 1. Todo lo que crea la prueba queda cancelado o marcado como de prueba.
