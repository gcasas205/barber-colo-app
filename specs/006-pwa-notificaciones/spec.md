# Spec 006 — App instalable y avisos (PWA y notificaciones)

Estado: borrador (2026-12-14), con decisiones asumidas a revisar por Gonzalo (ver al final)

Origen: `docs/analisis.md` (RF-02 en la parte del permiso, RF-09, RF-12, RF-13 en la parte "notifica al barbero",
RF-34, RNF-01, RNF-02, RNF-03, RNF-07, RNF-10, RNF-11, RNF-12, D-16, D-19), `docs/dominio.md` (módulo
Notificaciones, §7 eventos de dominio y garantía de entrega, P-05, P-14 "aviso al barbero", P-16 "las
notificaciones le llegan al titular"), `docs/casos-de-uso.md` (CU-07, CU-23), `docs/secuencias.md` (S-1, paso
"aviso al barbero"), specs 004 (RF-20, fuera de alcance "notificaciones"), 004b y 005 (RF-18, aviso a Colo),
y el pedido de Gonzalo del 2026-12-14: "que las notificaciones lleguen, así hay recordatorios de cortes", todo
gratis, con Web Push propio, avisos dentro de la app y WhatsApp (`wa.me`) como respaldo, sin servicios pagos.

## Contexto y objetivo

Hoy la app no avisa nada: Colo se entera de una reserva cuando abre la agenda ("Nuevo") y el cliente se entera
de que Colo le movió el turno cuando entra a la app. Para la demo con el barbero, y para los recordatorios de la
spec 007, hace falta **un canal de avisos que llegue al celular**.

Esta spec:
1. Hace que la app **se pueda instalar** en el celular (pantalla de inicio), con instrucciones para iPhone,
   donde los avisos solo funcionan con la app instalada (RNF-02).
2. Permite **activar los avisos** en cada celular, sin pedir permiso de sorpresa.
3. Crea la **bandeja de avisos** dentro de la app: todo aviso queda ahí aunque el push no llegue (RF-34, RNF-10).
4. Envía los avisos por **push** a los celulares suscriptos, con reintentos, y con **botones** en la
   notificación donde la plataforma los permite (RNF-12).
5. Conecta los avisos que ya debían existir: a Colo cuando un cliente reserva, cancela o cambia un turno
   (RF-09, RF-12, RF-13, P-14), y al cliente cuando Colo cancela, mueve o le carga un turno (P-05, P-14).
6. Deja **un único punto de entrada** para que las specs 007 (confirmación y recordatorios) y 008 (asistencia y
   faltas) creen sus avisos sin rehacer nada de esto, y **el reloj de cada minuto** al que esas specs les suman
   pasos.

Orden de implementación: 005 → **006** → 007 → 008.

## Usuarios

- **Cliente con cuenta (titular):** recibe los avisos de sus turnos y de los de sus personas a cargo (P-16).
- **Invitado:** recibe los avisos de los turnos que sacó desde ese celular (002 RF-17, arreglo de la 005).
- **Colo (barbero, también Colo demo):** recibe los avisos de lo que hacen los clientes.
- **Cliente sin cuenta (cargado por Colo):** no tiene bandeja ni push; se entera por el enlace del turno y por
  WhatsApp (spec 005). Esta spec solo le muestra a Colo que ese cliente no recibe avisos.

## Historias de usuario

- HU-1. Como cliente, quiero instalar la app en mi celular para abrirla como cualquier otra app.
- HU-2. Como cliente, quiero que me llegue un aviso cuando Colo cambia o cancela mi turno, sin tener que entrar a fijarme.
- HU-3. Como barbero, quiero enterarme al momento cuando alguien reserva, cancela o cambia un turno, para no tener que mirar la agenda todo el tiempo.
- HU-4. Como cliente que no activó los avisos (o cuyo celular no los recibe), quiero verlos igual dentro de la app.
- HU-5. Como titular, quiero recibir los avisos de los turnos de mis hijos, con el nombre de cada uno.
- HU-6. Como cliente, quiero llegar con un toque desde la notificación a cancelar mi turno, sin que un toque sin querer en la pantalla bloqueada me lo cancele.
- HU-7. Como barbero, quiero saber qué clientes no reciben avisos, para escribirles por WhatsApp.

## Definiciones

- **Aviso:** mensaje para una persona (o para Colo) con título, texto, a qué pantalla lleva, cuándo se creó y,
  opcionalmente, acciones y un vencimiento. Siempre queda en la bandeja.
- **Bandeja ("Avisos"):** lista de avisos dentro de la app, con la cantidad de no leídos en el marco.
- **Push:** el envío del aviso al celular como notificación del sistema (Web Push estándar, sin servicios pagos).
- **Suscripción:** el permiso de push de **un navegador en un celular**, asociado a la sesión que lo activó.
  Una persona puede tener varias (varios celulares).
- **Acción:** botón de la notificación. Hay dos clases:
  - **Directa:** hace algo sin abrir la app y muestra una notificación de resultado. Solo para lo que no libera
    un horario: "Confirmar" (007), "Mantener" (007) y "Aprobar" (008).
  - **Que abre la app:** lleva a la pantalla donde se hace, con sus advertencias. Siempre para lo que cancela o
    libera un horario: "Cancelar turno" (esta spec), "Liberar" (007) y "Rechazar" (008).
- **Vencimiento:** momento desde el cual un aviso ya no se manda por push y sus acciones ya no sirven (por
  ejemplo, un pedido de confirmación de la 007 vence al cerrar la ventana de 30 min).
- **Instalada:** la app abierta desde el ícono de la pantalla de inicio (modo app, sin barra del navegador).

## Requisitos funcionales

**Instalación (RNF-01, RNF-02)**
- RF-1. EL SISTEMA se puede instalar en la pantalla de inicio de Android (Chrome) y de iPhone (Safari) con el nombre "El Colo", su ícono y sus colores, y al abrirse instalada arranca en la pantalla principal sin la barra del navegador.
- RF-2. CUANDO alguien abre la app en un iPhone o iPad desde Safari, sin instalar, EL SISTEMA le muestra en la tarjeta de avisos cómo instalarla (Compartir → "Agregar a inicio" → abrir desde el ícono) y le explica que en iPhone los avisos solo llegan con la app instalada.
- RF-3. MIENTRAS la app está instalada, EL SISTEMA no muestra instrucciones de instalación.

**Activar avisos (CU-07, RF-02 en la parte del permiso)**
- RF-4. EL SISTEMA nunca pide el permiso de notificaciones al abrir una pantalla: lo pide solo cuando la persona toca "Activar avisos".
- RF-5. EL SISTEMA ofrece "Activar avisos" en Mi perfil (siempre), en el Inicio del cliente mientras tenga un turno futuro, y en la agenda de Colo; en Inicio y en la agenda la tarjeta se puede cerrar y no vuelve a aparecer en ese celular por 30 días.
- RF-6. CUANDO la persona acepta el permiso, EL SISTEMA guarda la suscripción de ese celular asociada a su sesión y muestra "Avisos activados en este celular" con los botones "Probar aviso" y "Desactivar".
- RF-7. SI la persona rechazó o bloqueó el permiso, ENTONCES EL SISTEMA le explica cómo habilitarlo en los ajustes de su navegador o de su celular, según la plataforma, y le recuerda que igual ve los avisos en la bandeja (RF-34 del análisis).
- RF-8. SI el navegador no puede recibir push (y no es el caso de RF-2), ENTONCES EL SISTEMA dice "Este navegador no puede recibir avisos; los vas a ver acá, en Avisos" y no ofrece el botón.
- RF-9. CUANDO la persona toca "Probar aviso", EL SISTEMA le envía un push de prueba a ese celular y lo deja en su bandeja.
- RF-10. CUANDO la persona toca "Desactivar", EL SISTEMA borra la suscripción de ese celular; los avisos siguen llegando a la bandeja.
- RF-11. CUANDO alguien cierra sesión, EL SISTEMA borra la suscripción de ese celular, para que no le lleguen avisos de otra persona.
- RF-12. SI un celular ya suscripto se suscribe con otra sesión, ENTONCES EL SISTEMA deja la suscripción solo en la sesión nueva.

**Bandeja (RF-34, RNF-10)**
- RF-13. EL SISTEMA guarda en la bandeja del destinatario todo aviso que se crea, haya o no suscripción, y aunque el push falle.
- RF-14. EL SISTEMA muestra en el marco de la app (cliente y Colo) un ícono de avisos con la cantidad de no leídos, y una pantalla "Avisos" con los de los últimos 90 días, del más nuevo al más viejo: título, texto, hace cuánto y un enlace a la pantalla del aviso. **Decisión de Gonzalo (2026-12-25):** tocar el ícono no cambia de pantalla: abre una ventana flotante con los últimos 8 avisos (cada uno lleva a su pantalla) y un enlace "Ver todos los avisos" a la bandeja completa; al abrirla quedan leídos los que muestra (RF-15). Se cierra con la X, con Esc o tocando afuera.
- RF-15. CUANDO la persona abre la pantalla "Avisos" o la ventana de la campana, EL SISTEMA marca como leídos los que se ven (los de la ventana, solo si sigue abierta cuando llegan: si la cierra antes, no se marca ninguno).
- RF-16. CUANDO llega un push con la app abierta, EL SISTEMA actualiza la cantidad de no leídos sin recargar la pantalla.
- RF-17. EL SISTEMA muestra en la bandeja si un aviso no se pudo enviar al celular ("No llegó al celular") o si venció ("Vencido", sin acciones).

**Envío por push (CU-23, RNF-03, RNF-10)**
- RF-18. CUANDO se crea un aviso y el destinatario tiene suscripciones, EL SISTEMA lo envía a todas, sin que la persona que hizo la operación espere ese envío.
- RF-19. SI el envío falla por un problema pasajero, ENTONCES EL SISTEMA lo reintenta a los 1, 2, 5, 15 y 60 minutos; después del último intento queda solo en la bandeja como "No llegó al celular".
- RF-20. SI el servicio de push responde que la suscripción ya no existe, ENTONCES EL SISTEMA la borra y no la vuelve a usar.
- RF-21. SI un aviso venció sin haberse enviado, ENTONCES EL SISTEMA no lo envía por push.
- RF-22. SI falla cualquier parte de los avisos (crear, enviar o reintentar), ENTONCES la operación que lo originó (reservar, cancelar, mover, vincular) igual se completa y no se deshace (RNF-10).
- RF-23. SI el mismo aviso se pide dos veces (por ejemplo, un proceso que corre dos veces), ENTONCES EL SISTEMA lo crea y lo envía una sola vez.
- RF-24. EL SISTEMA revisa cada 1 minuto los avisos pendientes de envío, para que ningún aviso tarde más de 2 minutos en salir cuando el servicio de push funciona (RNF-03).

**Quién recibe qué**
- RF-25. CUANDO un cliente reserva (desde la app), EL SISTEMA avisa a Colo: persona, servicio, día y hora (RF-09 del análisis).
- RF-26. CUANDO un cliente cancela (desde la app o desde el enlace del turno), EL SISTEMA avisa a Colo con la persona, el día y la hora, e indica si fue una cancelación tarde (RF-12 y RF-13 del análisis).
- RF-27. CUANDO un cliente cambia el horario de su turno (desde la app o desde el enlace), EL SISTEMA avisa a Colo con el horario anterior, el nuevo y si fue tarde (P-14).
- RF-28. CUANDO Colo cancela un turno, EL SISTEMA avisa al cliente con el motivo y un enlace para reservar otro horario (P-05); el aviso de la pantalla de turnos de la 004 (RF-20) sigue igual.
- RF-29. CUANDO Colo cambia el horario de un turno, EL SISTEMA avisa al cliente con el horario nuevo y el motivo, con la acción "Cancelar turno" (P-14).
- RF-30. CUANDO Colo carga un turno para un cliente con cuenta (titular o persona a cargo), EL SISTEMA avisa al titular con servicio, día, hora y precio, con la acción "Cancelar turno".
- RF-31. CUANDO un cliente sin cuenta queda vinculado solo al crear su cuenta (005 RF-18), EL SISTEMA avisa a Colo.
- RF-32. SI el turno es de una persona a cargo, ENTONCES EL SISTEMA envía el aviso al titular y el texto nombra a la persona ("Colo pasó el turno de Tomi al viernes 11:00") (P-16).
- RF-33. SI el turno lo sacó un invitado, ENTONCES EL SISTEMA envía el aviso solo a la sesión del celular que lo sacó (002 RF-17).
- RF-34. SI el cliente no tiene cuenta ni sesión de invitado que haya sacado ese turno (lo cargó Colo), ENTONCES EL SISTEMA no crea aviso para el cliente.
- RF-35. EL SISTEMA no le avisa a nadie de un cambio que hizo esa misma persona (Colo no recibe aviso de lo que hizo Colo; el cliente no recibe aviso de lo que hizo él).
- RF-36. EL SISTEMA muestra en cada turno de la agenda de Colo si el cliente recibe avisos en el celular ("Recibe avisos") o no ("Sin avisos"), para que Colo use el botón de WhatsApp de la 005 con los que no.

**Acciones en la notificación (RNF-12)**
- RF-37. EL SISTEMA muestra hasta 2 botones en la notificación en las plataformas que los permiten; tocar el cuerpo de la notificación abre la app en la pantalla del aviso.
- RF-38. CUANDO la persona toca "Cancelar turno" en la notificación, EL SISTEMA abre la app en ese turno con la cancelación de la 004 a la vista (con la advertencia de cancelación tarde si corresponde, RF-15 de la 004) y no cancela nada hasta que la persona confirma ahí. EL SISTEMA nunca cancela ni libera un turno con un solo toque en la notificación.
- RF-39. CUANDO la persona toca una acción directa (las que agregan la 007 y la 008) y la acción sigue valiendo, EL SISTEMA la ejecuta sin abrir la app y muestra una notificación de resultado; SI la acción venció, ya se usó, o el turno cambió y ya no corresponde, ENTONCES EL SISTEMA no cambia nada y abre la app en el turno.
- RF-40. EL SISTEMA acepta cada acción directa una sola vez, solo para el turno y el destinatario de ese aviso, y como máximo hasta el inicio del turno o el vencimiento del aviso, lo que ocurra primero.
- RF-41. SI la plataforma no muestra botones (iPhone), ENTONCES tocar la notificación abre la app en el turno con las acciones a la vista.

**Para las demás specs**
- RF-42. EL SISTEMA ofrece un único punto para crear avisos, que reciben: destinatario (Colo, o un cliente con el turno al que se refiere), tipo, datos para el texto, acciones (hasta 2), vencimiento opcional, urgencia y una clave única. Ese punto resuelve a quién le llega (titular, invitado del turno o nadie), arma el texto en español rioplatense, lo guarda en la bandeja dentro de la misma operación que el cambio que lo origina, y deja el push para después (RF-18, RF-22).
- RF-43. EL SISTEMA permite que otras specs agreguen acciones nuevas a la notificación: directas (con las garantías de RF-40) solo si no cancelan ni liberan un horario; las que cancelan o liberan abren la app (RF-38).
- RF-46. EL SISTEMA ofrece un único reloj que corre cada 1 minuto y ejecuta, en orden, los pasos que suman las demás specs (plazos de la 007, vencimiento de aprobaciones de la 008) y por último el envío de pendientes (RF-24); si un paso falla, los siguientes corren igual.

**Datos y privacidad (RNF-07)**
- RF-44. CUANDO se anonimiza un cliente o se quita una persona a cargo, EL SISTEMA borra los avisos sobre esa persona; CUANDO se borra una sesión o una cuenta, borra sus suscripciones y sus avisos.
- RF-45. EL SISTEMA borra los avisos de más de 90 días.

## Requisitos no funcionales

- RNF-1. **Costo cero:** funciona con el plan gratis de Supabase y el plan Hobby de Vercel, y con el push estándar de los navegadores, sin servicios pagos de mensajería (RNF-11). El plan justifica que el consumo entra en esos planes y marca lo que hay que verificar.
- RNF-2. **Puntualidad:** con el servicio de push funcionando, un aviso sale en menos de 2 minutos desde que se crea; en el caso normal, en segundos (RNF-03).
- RNF-3. **Privacidad:** el contenido del push viaja cifrado (estándar Web Push); los textos usan nombre de pila y nunca el celular; ni los datos de la suscripción ni los textos ni los tokens de acción aparecen en logs (principio 8 de la constitución).
- RNF-4. **Seguridad:** las acciones de la notificación y la revisión periódica de envíos están autenticadas en el servidor; la app mantiene la política de seguridad de contenido de las specs 002 y 005 y la amplía solo lo necesario para el service worker.
- RNF-5. **Plataformas:** Android con Chrome actual e iPhone con iOS 16.4 o posterior y la app instalada. En computadora funciona si el navegador lo soporta, sin ser prioridad.
- RNF-6. **Lógica pura y hora local:** textos ("hoy", "mañana", "el jueves 18"), quién recibe cada aviso, reintentos y vencimientos son funciones puras con "ahora" como parámetro, probadas en Buenos Aires, UTC y Tokio.
- RNF-7. **Accesibilidad y diseño:** como en las specs anteriores (`DESIGN.md`, 360 px, teclado, lector de pantalla, contraste AA, claro y oscuro; estados con ícono y palabra).
- RNF-8. **Portabilidad:** nada propio de Vercel (D-16): la revisión periódica la dispara la base de datos por HTTP y el push es estándar.

## Casos límite

1. El servicio de push está caído: el cliente reserva igual, Colo ve el aviso en la bandeja y el push sale en un reintento cuando el servicio vuelve.
2. Colo desinstaló la app: el servicio de push responde que la suscripción no existe; se borra y sus avisos quedan solo en la bandeja.
3. Colo tiene dos celulares suscriptos (o Colo demo en uno y Colo en otro): el aviso llega a los dos.
4. El titular reserva para Tomi y Colo lo mueve: al titular le llega "Colo pasó el turno de Tomi al viernes 11:00: <motivo>".
5. Dos celulares de invitado con el mismo número; el celular A sacó el turno: el aviso de Colo llega solo al A.
6. Colo carga un turno para un cliente sin cuenta: no se crea aviso para el cliente; en la agenda ese turno dice "Sin avisos".
7. Una acción directa (por ejemplo, "Confirmar" de la 007) tocada en dos celulares: la primera vale; la segunda no cambia nada y abre la app, que muestra el turno ya confirmado.
8. El cliente toca "Cancelar turno" a 3 h 50 min del turno (fuera del margen de 10 min): se abre la app con la advertencia de cancelación tarde; no se cancela nada hasta que confirma.
9. El cliente toca "Cancelar turno" sin querer en la pantalla bloqueada: solo se abre la app; el turno sigue igual.
10. El cliente toca "Cancelar turno" después de la hora de inicio: se abre la app, que muestra que el turno ya empezó.
11. Cierra sesión y entra otra persona en el mismo celular: la suscripción anterior se borró; la nueva persona tiene que activar los avisos.
12. Un aviso con vencimiento sigue pendiente porque el servicio de push está caído y vence: no se envía; en la bandeja dice "Vencido".
13. La revisión de cada minuto corre dos veces a la vez: cada aviso se envía una sola vez.
14. iPhone en Safari sin instalar: instrucciones de instalación; ya instalada, "Activar avisos" funciona.
15. Permiso bloqueado: se explica cómo habilitarlo; la bandeja sigue andando.
16. Un cliente reserva a las 23:50 de Buenos Aires un turno para las 10:00 del día siguiente (que en UTC ya es "hoy"): el aviso a Colo dice "mañana 10:00".
17. Un turno del 1 de enero reservado el 31 de diciembre: "mañana", no "el jueves 1"; y un turno a las 00:00 se nombra por su día local.
18. Las claves de push no están cargadas: la app anda igual, la bandeja funciona y no se ofrece "Activar avisos".
19. Un cliente reserva y cancela dentro de los 10 minutos: Colo recibe los dos avisos (reserva y cancelación sin registro).
20. Colo cancela un turno: ella no recibe aviso; el cliente sí.
21. Los datos de prueba se borran (`demo:purge`): sus avisos y suscripciones se borran también.
22. Un paso del reloj de otra spec falla (por ejemplo, los plazos de la 007): el envío de pendientes de ese minuto corre igual.
23. Las claves de push no están cargadas pero el secreto del reloj sí: el reloj corre (los plazos de la 007 avanzan) y los avisos quedan solo en la bandeja.

## Fuera de alcance

- Recordatorio del día anterior, pedido de confirmación 1 h antes, ventana de 30 min, SinConfirmar, Mantener/Liberar,
  resumen diario de Colo y las horas del recordatorio y del resumen en Ajustes: spec 007 (usa RF-42, RF-43 y RF-46).
- Avisos por faltas y por aprobación de reservas: spec 008 (usa RF-42, RF-43 y RF-46). Bloquear a un cliente no
  le manda aviso (008 DA-9).
- Avisos de beneficios y cumpleaños: spec 009.
- Mensajes automáticos por WhatsApp, SMS o email (bot, API, Twilio): fuera de la v1 (`docs/analisis.md` §9). El
  respaldo es el botón `wa.me` de la 005, que Colo usa con los clientes "Sin avisos" (RF-36).
- Avisos y recordatorios en la página del enlace del cliente sin cuenta (RN-34): spec 007.
- Elegir qué tipos de avisos recibir, horario silencioso y agrupar avisos.
- Uso sin conexión (caché del service worker) y botón propio de "Instalar" en Android (el navegador ya lo ofrece).

## Criterios de finalización

- Todos los RF con al menos un test automático o una verificación manual concreta; casos límite 1 a 21 cubiertos.
- e2e local: un cliente de prueba reserva y cancela, y Colo demo ve los dos avisos en su bandeja con la cantidad
  de no leídos; Colo mueve un turno y el cliente ve el aviso con el motivo; "Cancelar turno" (como lo abre el
  service worker) lleva a la cancelación del turno sin cancelar nada; una acción directa de prueba se ejecuta una
  sola vez.
- Prueba en celulares reales en producción, con capturas: un Android (Chrome) y un iPhone (iOS 16.4 o
  posterior, instalada) reciben el push de "Probar aviso" y el aviso de una reserva; en el Android, "Cancelar
  turno" en la notificación abre la app en la cancelación.
- `npm run check` en verde y límites de calidad de `ub-mode`.

## Dudas abiertas

- Ninguna bloqueante: Gonzalo delegó las dudas de negocio (2026-12-14). Las decisiones tomadas están abajo y se
  revisan al aprobar la spec.

## Decisiones asumidas (2026-12-14, a revisar por Gonzalo)

| Id | Decisión | Por qué | Alternativa descartada |
|---|---|---|---|
| DA-1 | El permiso se pide solo al tocar "Activar avisos", no al entrar por primera vez como dice RF-02 del análisis. | iPhone exige que el pedido salga de un toque, y los navegadores castigan los pedidos al cargar (dejan de mostrarlos). | Pedirlo al entrar: en iPhone no funciona y en Android suele terminar en "bloquear". |
| DA-2 | **Corregida el 2026-12-14 (decisión de alineación, delegada por Gonzalo):** "Cancelar turno" desde la notificación **siempre abre la app** en la cancelación del turno; nunca cancela con un toque. | Un toque sin querer en la pantalla bloqueada no puede borrar un turno; además RF-13 del análisis exige advertir antes de una cancelación tarde. RNF-12 ("desde la propia notificación") se cumple con las acciones directas que no liberan horario (Confirmar de la 007). | Cancelar directo si es a tiempo (versión anterior de esta DA): un toque sin querer cancelaba. |
| DA-3 | **Ampliada el 2026-12-14:** todo lo que cancela o libera un horario abre la app: "Cancelar turno" (006), "Liberar" (007) y "Rechazar" (008). Son directas solo "Confirmar", "Mantener" (007) y "Aprobar" (008). | Misma razón que DA-2: nada destructivo con un toque. "Rechazar" no estaba en la decisión que me pasaron (solo Cancelar y Liberar); la incluí porque libera el horario y le avisa al cliente, igual que Liberar. **A revisar por Gonzalo.** | Rechazar con un toque (lo pedía la 008 en su DA-7). |
| DA-4 | Colo recibe un push por cada reserva, cancelación y cambio de horario de un cliente, sin agrupar. | Pocos turnos por día (un barbero); enterarse al momento es lo que pidió Gonzalo. | Resumen cada X minutos: más complejo y menos inmediato. |
| DA-5 | El cliente no recibe push de su propia reserva: la pantalla de "Tu turno" ya la confirma (RN-29 lo cubre con el aviso de reserva confirmada en pantalla). | Evita un aviso redundante. | Push "Reservaste…": ruido. |
| DA-6 | El aviso de la 004 (RF-20) en Inicio queda igual y además el aviso va a la bandeja y por push. Cerrar uno no marca el otro. | No tocar lo que ya funciona; unificar después si molesta. | Reemplazar el aviso de Inicio por la bandeja: rehace la 004. |
| DA-7 | Abrir la pantalla "Avisos" marca como leídos todos los que se ven. | Es lo habitual y lo más simple. | Marcar uno por uno. |
| DA-8 | Los avisos se guardan 90 días. | Datos mínimos (RNF-07); el historial del turno ya queda en sus eventos. | Guardarlos para siempre. |
| DA-9 | Cerrar sesión borra la suscripción de ese celular. | Un celular compartido no debe recibir avisos de otra persona. | Mantenerla: el siguiente que use el celular vería avisos ajenos. |
| DA-10 | Cualquier sesión de Colo (Colo demo o la cuenta real) recibe y comparte los avisos de Colo. | Mientras dure la demo (D-11, D-15), Colo demo maneja la agenda real. Al publicar se apaga la demo. | Avisos separados por cuenta de Colo. |
| DA-11 | El respaldo por WhatsApp es la marca "Sin avisos" en la agenda junto al botón `wa.me` que ya existe (005); el texto del recordatorio por WhatsApp (I-13) lo define la 007. | Sin APIs pagas; Colo decide a quién escribirle. | Twilio o API de WhatsApp: con costo y fuera de la v1. |
| DA-12 | Los textos usan el nombre de pila y se ven en la pantalla bloqueada (por ejemplo, "Juan reservó Corte mañana 16:00"). | Es lo útil para Colo; no se muestra celular ni historial. | Textos sin nombre ("Nueva reserva"): Colo tendría que abrir la app siempre. |
| DA-13 | En iPhone no hay botones en la notificación (según lo que sé, Safari no los muestra; **verificar en un iPhone real**): tocarla abre la app en el turno con las acciones a la vista. | Es una limitación de la plataforma. | — |
| DA-14 | La tarjeta "Activar avisos" se puede cerrar en Inicio y en la agenda por 30 días; en Mi perfil está siempre. | No insistir, pero que se pueda activar siempre. | Mostrarla siempre: molesta. |

### Alineación con las specs 007 y 008 (2026-12-14)

Las tres specs se escribieron en paralelo. Decisiones tomadas al alinearlas (delegadas por Gonzalo):

| Id | Decisión | Por qué | Alternativa descartada |
|---|---|---|---|
| DA-15 | La forma de crear avisos (destinatario, tipo, datos, acciones, vencimiento, clave única) es la de esta spec (plan §4). La 007 y la 008 la usan tal cual y suman sus tipos de aviso con su texto. | Un solo lugar para textos, destinatarios y deduplicación. | Que cada spec arme sus textos y los pase ya escritos (lo suponía la 008). |
| DA-16 | El reloj de cada minuto (RF-46) y su tarea en Supabase Cron los crea esta spec. La 007 y la 008 solo le suman pasos. | Un solo reloj (costo y una sola cosa que vigilar). | Que lo cree la 007 (lo suponía la 007). |
| DA-17 | Los avisos de reserva, cancelación y reprogramación entre cliente y Colo (RF-09, RF-12 y RF-13 del análisis) son de esta spec (RF-25 a RF-27). | Ya estaban acá; la 007 los dejaba afuera. | — |
| DA-18 | Las horas del recordatorio y del resumen las define la 007 en los ajustes de la agenda que ya existen (003). Esta spec no crea ajustes de avisos. | Evita una tabla de ajustes más. | Ajustes de avisos propios de la 006 (lo proponía el diseño). |
| DA-19 | El reloj corre aunque las claves de push no estén cargadas (caso 23): su secreto va aparte de las claves de push. | Si no, sin claves de push se frenarían los plazos de la 007 y el rechazo automático de la 008. | Un solo grupo de variables (versión anterior del plan). |
| DA-20 | En la agenda hay una sola marca por cliente: "Recibe avisos" o "Sin avisos" (RF-36). La 007 la usa para ofrecer el WhatsApp; no agrega una marca "Sin app". | Dos marcas parecidas en la misma tarjeta confunden. | Marcas "Sin avisos" (006) y "Sin app" (007) juntas. |
