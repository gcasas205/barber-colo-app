# Spec 007 — Recordatorio, confirmación y resumen diario

Estado: borrador (2026-12-14), con decisiones asumidas a revisar por Gonzalo (ver al final)

Origen: `docs/analisis.md` (RN-07 a RN-11, RN-28 a RN-34 · RF-19 a RF-23, RF-35 a RF-39 · RNF-02, RNF-03,
RNF-10, RNF-11, RNF-12, RNF-13 · D-01, D-08 · ideas I-04 e I-13), `docs/dominio.md` (§6 ciclo de vida, §7
eventos, P-09, P-14, P-16), `docs/casos-de-uso.md` (CU-04, CU-09, CU-17, CU-22, CU-24), `docs/secuencias.md`
(S-2, S-4), specs 004, 004b y 005 (estados y enlace del turno) y el pedido de Gonzalo del 2026-12-14.
Depende de: spec 006 (avisos, acciones de la notificación y reloj de cada minuto). Orden de implementación:
006 → **007** → 008.

## Contexto y objetivo

Hoy un cliente reserva y nadie le recuerda el turno: se olvida y falta (§1 del análisis). Esta spec hace que
la app **recuerde el turno el día anterior**, **pida confirmarlo 1 h antes** con 30 min para responder y,
si no hay respuesta, **le pase la decisión a Colo** (mantener o liberar el horario). Además Colo recibe cada
mañana un **resumen de su día**.

Pedido de Gonzalo (2026-12-14): que funcione y sea gratis para mostrársela al barbero. Los avisos salen por
Web Push con la bandeja dentro de la app (spec 006). A los clientes sin app (cargados a mano en la 005) les
llega por **WhatsApp que manda Colo con el mensaje ya armado** (`wa.me`, I-13). No hay envío automático de
WhatsApp ni servicios pagos.

## Usuarios

- **Cliente con cuenta** (titular): recibe los avisos de sus turnos y de los de sus personas a cargo (P-16).
- **Invitado:** recibe los avisos en el dispositivo con el que reservó (002 RF-17).
- **Cliente sin app** (cargado por Colo, 005): no recibe push; ve y confirma su turno en la página del enlace.
- **Barbero (Colo):** recibe los avisos de confirmación y de turnos sin confirmar, decide y recibe el resumen.
- **Sistema (reloj):** procesa los plazos cada minuto.

## Historias de usuario

- HU-1. Como cliente, quiero que me recuerden el turno la noche anterior, para no olvidarme y poder cancelar a tiempo.
- HU-2. Como cliente, quiero confirmar mi turno con un toque desde la notificación, sin abrir la app.
- HU-3. Como cliente sin app, quiero confirmar o cancelar desde el enlace que me mandó Colo.
- HU-4. Como barbero, quiero enterarme de quién no confirmó y decidir si guardo el horario o lo libero.
- HU-5. Como barbero, quiero mandarle por WhatsApp el recordatorio a quien no usa la app, sin escribir el mensaje.
- HU-6. Como barbero, quiero ver a la mañana cuántos turnos tengo y a qué hora empiezo.

## Definiciones

- **Hora del recordatorio:** hora local configurable [20:00] del **día anterior** (en la hora de Buenos Aires) al día del turno.
- **Momento de referencia de un turno:** cuándo se reservó o, si se movió, cuándo se movió por última vez. Con él se decide si corresponde el recordatorio (RN-29).
- **Pedido de confirmación:** aviso al cliente a [1 h] del inicio (RN-07). Esta hora es la misma que define si una reserva nace Confirmado (RN-31), así que es un solo valor.
- **Ventana de confirmación:** desde que sale el pedido hasta 30 min después, sin pasar del inicio del turno (RN-08). Si el pedido salió tarde (reloj atrasado), la ventana se cuenta desde que salió.
- **Vencimiento:** el final de la ventana. A la hora exacta del vencimiento ya no se confirma (15:29 sí, 15:30 no).
- **Turno activo:** Reservado, Confirmado o SinConfirmar (la 008 suma PendienteAprobación). Ocupa el horario.
- **Liberar:** decisión de Colo sobre un turno SinConfirmar: el turno pasa a Liberado y el horario queda libre.
- **Confirmar tarde ("Voy igual"):** el cliente responde después del vencimiento. No cambia el estado: le avisa a Colo.
- **Cliente sin app:** cliente sin cuenta cargado por Colo (005). Su turno tiene enlace.
- **Cliente sin avisos:** el que no recibe push en ningún celular: el cliente sin app y también el que tiene
  cuenta pero no activó los avisos. Es lo que la agenda muestra como "Sin avisos" (006 RF-36). A estos
  clientes Colo les puede mandar el recordatorio por WhatsApp.
- **Resumen diario:** aviso a Colo a una hora configurable [08:00] con los turnos activos del día.

## Máquina de estados del turno (vigente desde esta spec)

Estados que existen después de la 007. Los marcados *(008)* los agrega la spec 008; se dejan acá para que la
008 parta de este diagrama.

```mermaid
stateDiagram-v2
    [*] --> Reservado: reserva con 1 h o más
    [*] --> Confirmado: reserva con menos de 1 h (RN-31)
    [*] --> PendienteAprobación: (008) cliente con 3+ faltas

    Reservado --> Confirmado: el cliente confirma en la ventana
    Reservado --> SinConfirmar: vence la ventana sin respuesta (reloj)
    SinConfirmar --> Confirmado: Colo mantiene
    SinConfirmar --> Liberado: Colo libera

    Reservado --> Reservado: reprogramar (estado recalculado)
    Confirmado --> Reservado: reprogramar a 1 h o más
    SinConfirmar --> Reservado: reprogramar a 1 h o más
    Reservado --> Confirmado: reprogramar a menos de 1 h
    SinConfirmar --> Confirmado: reprogramar a menos de 1 h

    Reservado --> Cancelado: cliente a tiempo / Colo con motivo
    Confirmado --> Cancelado: cliente a tiempo / Colo con motivo
    SinConfirmar --> Cancelado: Colo con motivo
    Reservado --> CanceladoTarde: cliente con menos de 4 h
    Confirmado --> CanceladoTarde: cliente con menos de 4 h
    SinConfirmar --> CanceladoTarde: cliente con menos de 4 h

    Confirmado --> Asistió: (008) desde el inicio
    SinConfirmar --> Asistió: (008) desde el inicio (P-09)
    Reservado --> Asistió: (008) desde el inicio
    Confirmado --> Faltó: (008) desde el inicio
    SinConfirmar --> Faltó: (008) desde el inicio
    Reservado --> Faltó: (008) desde el inicio

    PendienteAprobación --> Reservado: (008) Colo aprueba
    PendienteAprobación --> Rechazado: (008) Colo rechaza / vence (P-04)

    Cancelado --> [*]
    CanceladoTarde --> [*]
    Liberado --> [*]
    Asistió --> [*]
    Faltó --> [*]
    Rechazado --> [*]
```

| Grupo | Estados | ¿Ocupa el horario? | ¿Se puede marcar Asistió o Faltó (008)? |
|---|---|---|---|
| Activos | Reservado, Confirmado, SinConfirmar, *PendienteAprobación (008)* | Sí | Reservado, Confirmado y SinConfirmar, desde el inicio del turno (D7-03, alineada con la DA-3 de la 008). PendienteAprobación no (se rechaza sola 1 h antes, P-04). |
| Finales | Cancelado, CanceladoTarde, **Liberado** (nuevo), *Asistió, Faltó, Rechazado (008)* | No | No. |

- Liberado **no** suma falta ni es cancelación tarde: queda solo en el historial.
- Un Reservado con el pedido ya enviado vence a más tardar al inicio y pasa a SinConfirmar en la siguiente
  corrida del reloj. Si el reloj estuvo caído, puede seguir Reservado después del inicio; igual se puede marcar
  (008).

## Requisitos funcionales

**Estados**
- RF-1. EL SISTEMA solo cambia el estado de un turno por las transiciones de la máquina de estados de esta spec, y cada cambio queda en el historial del turno con quién lo hizo (cliente, Colo o sistema) y cuándo (RNF-13, I-1, I-7).

**Recordatorio del día anterior (RN-28, RN-29, RF-35, RF-36)**
- RF-2. CUANDO llega la hora del recordatorio [20:00, configurable] del día anterior a un turno Reservado o Confirmado cuyo momento de referencia es anterior a esa hora, EL SISTEMA le envía al cliente un recordatorio con servicio, día, hora, precio y la acción "Cancelar turno" (que abre la app, 006 RF-38); no pide confirmación.
- RF-3. SI el momento de referencia del turno es igual o posterior a la hora del recordatorio, ENTONCES EL SISTEMA no envía el recordatorio (RN-29): reservar a las 19:59 lo recibe, a las 20:00 no.
- RF-4. SI el recordatorio quedó atrasado (reloj detenido) y ya es el día del turno, o ya llegó la hora del pedido de confirmación, ENTONCES EL SISTEMA no lo envía.
- RF-5. CUANDO llega la hora del recordatorio y para el día siguiente hay turnos activos de clientes sin avisos, EL SISTEMA le envía a Colo un solo aviso ("Mañana tenés N turnos de clientes sin avisos") que abre la agenda de mañana.
- RF-6. MIENTRAS un turno de un cliente sin avisos (con celular cargado) esté activo y no haya empezado, EL SISTEMA le ofrece a Colo en la agenda "Recordar por WhatsApp", que abre WhatsApp con el celular del cliente y un mensaje armado con servicio, día, hora, precio y, si el cliente no tiene app, el enlace del turno (I-13).

**Pedido de confirmación (RN-07, RN-08, RN-32, RF-19)**
- RF-7. CUANDO falta 1 h para el inicio de un turno Reservado, EL SISTEMA le envía al cliente el pedido de confirmación con las acciones "Confirmar" (directa) y "Cancelar turno" (abre la app) y la hora de vencimiento, y abre la ventana de confirmación.
- RF-8. SI el pedido sale tarde porque el reloj se atrasó, ENTONCES EL SISTEMA lo envía igual mientras el turno no haya empezado, y la ventana dura 30 min desde que salió, sin pasar del inicio.
- RF-9. EL SISTEMA no envía pedido de confirmación a un turno Confirmado (tampoco al que nació Confirmado, RF-38 del análisis).
- RF-10. MIENTRAS la ventana de confirmación de un turno Reservado está abierta, EL SISTEMA le ofrece a Colo en la agenda "Pedir confirmación por WhatsApp" con el mensaje armado (con el enlace si el cliente no tiene app; con "Confirmalo en la app" si tiene).

**Confirmar (RF-20, RN-34, CU-04)**
- RF-11. CUANDO el cliente toca "Confirmar" (en la notificación, en la app o en la página del enlace) dentro de la ventana, EL SISTEMA pasa el turno a Confirmado y le avisa a Colo.
- RF-12. SI el cliente intenta confirmar antes de la hora del pedido, ENTONCES EL SISTEMA no ofrece "Confirmar" y muestra a qué hora se le va a pedir.
- RF-13. SI el cliente confirma después del vencimiento (el turno ya está SinConfirmar, o la ventana venció y el reloj todavía no lo procesó), ENTONCES EL SISTEMA deja o pasa el turno a SinConfirmar, registra la respuesta tarde, le avisa a Colo una sola vez ("Juan confirmó tarde las 16:00", con Mantener y Liberar) y al cliente le muestra que Colo decide.
- RF-14. CUANDO el cliente toca "Cancelar turno" en una notificación, EL SISTEMA abre su turno con la cancelación de la 004 (con la advertencia de cancelación tarde si corresponde); no cancela con un solo toque (lo resuelve la 006, RF-38).
- RF-15. SI el turno ya fue confirmado, ENTONCES un segundo "Confirmar" no cambia nada y muestra que está confirmado.

**SinConfirmar y decisión de Colo (RN-09, RF-21, RF-22, CU-17)**
- RF-16. SI vence la ventana sin respuesta, ENTONCES EL SISTEMA pasa el turno a SinConfirmar y le avisa a Colo con las acciones "Mantener" y "Liberar". El sistema nunca libera un turno solo.
- RF-17. CUANDO Colo elige "Mantener" en un turno SinConfirmar que no empezó, EL SISTEMA lo pasa a Confirmado.
- RF-18. CUANDO Colo elige "Liberar" en un turno SinConfirmar que no empezó, EL SISTEMA lo pasa a Liberado, deja el horario libre y le avisa al cliente (push y en su pantalla de turnos, o en la página del enlace hasta la hora de fin del turno) con la opción de reservar otro horario.
- RF-19. SI el turno SinConfirmar ya empezó, ENTONCES EL SISTEMA no ofrece Mantener ni Liberar: queda SinConfirmar para que Colo marque Asistió o Faltó (008). Un aviso de vencimiento que sale después del inicio va sin acciones.
- RF-20. EL SISTEMA muestra en la agenda de Colo el estado de cada turno con color, ícono y palabra (Reservado, Confirmado, Sin confirmar; I-04) y, en los SinConfirmar que no empezaron, los botones "Mantener" y "Liberar".

**Reprogramar y cancelar durante el proceso (P-14)**
- RF-21. CUANDO un turno se reprograma (cliente o Colo), EL SISTEMA recalcula su estado como en la 004, toma el momento del cambio como nuevo momento de referencia y vuelve a programar el recordatorio y el pedido de confirmación para el horario nuevo.
- RF-22. CUANDO el cliente cancela un turno SinConfirmar, EL SISTEMA aplica los plazos de la 004 (siempre queda CanceladoTarde: un SinConfirmar está a menos de 30 min del inicio y a más de 10 min de la reserva); CUANDO Colo lo cancela, pide el motivo como en la 004.

**Reservas con poca anticipación (RN-30 a RN-33, RF-37 a RF-39)**
- RF-23. EL SISTEMA mantiene las reglas ya implementadas en la 001 y la 004: no ofrece horarios con menos de [30 min] (RF-37), crea Confirmado el turno reservado con menos de 1 h (RF-38) y no registra como tarde la cancelación dentro de los [10 min] siguientes a reservar (RF-39). Un turno que nace Confirmado no recibe recordatorio ni pedido.

**Resumen diario (RF-23 del análisis, CU-24)**
- RF-24. CUANDO llega la hora del resumen [08:00, configurable] y Colo tiene turnos activos ese día, EL SISTEMA le envía un aviso con la cantidad de turnos, la hora del primero y cuántos son de clientes sin avisos; tocarlo abre la agenda de hoy. Sin turnos, no se envía.
- RF-25. SI el reloj estuvo detenido a la hora del resumen, ENTONCES EL SISTEMA lo envía apenas vuelve, solo si sigue siendo el mismo día; nunca dos veces el mismo día.

**Ajustes**
- RF-26. EL SISTEMA permite a Colo cambiar en Ajustes la hora del recordatorio y la del resumen (en pasos de 15 min, de 00:00 a 23:45) y guarda quién y cuándo lo cambió, como el resto de los ajustes (003).

**Reloj**
- RF-27. EL SISTEMA procesa recordatorios, pedidos, vencimientos y avisos de día fijo cada minuto, y cada uno ocurre una sola vez por turno (o por día), aunque el reloj corra dos veces a la vez o se atrase.
- RF-28. SI el pedido para procesar los plazos no trae el secreto correcto, ENTONCES EL SISTEMA lo rechaza sin procesar nada y sin dar datos. (El reloj y su secreto son los de la 006, RF-46: esta spec le suma pasos, no crea otro.)
- RF-29. SI el reloj no corrió en los últimos 5 min, ENTONCES EL SISTEMA muestra en la agenda de Colo "Los avisos automáticos están detenidos".

**Página del enlace (RN-34; completa RF-13 de la 005)**
- RF-30. MIENTRAS la ventana de confirmación está abierta, EL SISTEMA muestra en la página del enlace "¿Confirmás tu turno?" con "Confirmar"; antes de la ventana, a qué hora se va a pedir; si el turno está Confirmado, el estado Confirmado.
- RF-31. MIENTRAS el turno está SinConfirmar, EL SISTEMA muestra en la página del enlace que Colo decide y el botón "Voy igual" (RF-13); SI Colo lo liberó, ENTONCES muestra "Colo liberó este turno porque no se confirmó" hasta la hora de fin y después "Este enlace ya no es válido".

**Destinatarios**
- RF-32. EL SISTEMA envía los avisos de un turno de una persona a cargo al titular, nombrándola ("¿Confirmás el turno de Tomi de hoy a las 16:00?", P-16); los de un invitado, al dispositivo con el que reservó; a un cliente sin app no le envía push (usa el enlace y el WhatsApp de Colo). Quién recibe cada aviso lo resuelve la 006 (RF-32 a RF-34 de la 006).

**Acciones en la notificación (alineación con la 006, 2026-12-14)**
- RF-33. CUANDO el cliente toca "Confirmar" o Colo toca "Mantener" en la notificación, EL SISTEMA lo hace sin abrir la app (acciones directas de la 006, RF-39 y RF-40); CUANDO Colo toca "Liberar" en la notificación, EL SISTEMA abre la agenda en ese turno con la confirmación de liberar y no libera nada hasta que Colo confirma ahí.

## Requisitos no funcionales

- RNF-1. **Puntualidad (RNF-03):** el pedido de confirmación, el vencimiento y el aviso a Colo salen con un desfase máximo de 2 min respecto de la hora prevista, medido en producción.
- RNF-2. **Costo (RNF-11):** todo en los planes gratuitos de Supabase y del hosting actual; nada de SMS, WhatsApp pago ni servicios nuevos pagos.
- RNF-3. **Resiliencia (RNF-10):** si el push falla, el turno cambia igual y el aviso queda en la bandeja de la app (006). Un fallo de un turno no frena el proceso de los demás.
- RNF-4. **Hora local y lógica pura:** todos los plazos son funciones puras con "ahora" como parámetro, probadas en Buenos Aires, UTC y Tokio, con los bordes exactos (1 h, 30 min, 20:00, 08:00, medianoche).
- RNF-5. **Privacidad:** los avisos llevan nombre de pila, servicio, día y hora; nunca celular ni historial. La respuesta del reloj no lleva datos. Nada de nombres, celulares ni tokens en los logs.
- RNF-6. **Seguridad:** el proceso de plazos solo lo dispara el reloj con un secreto; las acciones de la notificación pasan por la autorización de la 006 y por la misma autorización que la pantalla.
- RNF-7. **Accesibilidad, diseño y portabilidad:** como en las specs anteriores (`DESIGN.md`, 360 px, estados con ícono y palabra, un solo botón rojo por pantalla, nada propio de Vercel, D-16).

## Casos límite

Turno de Corte a las 16:00 de un jueves, recordatorio 20:00, resumen 08:00, salvo que se diga otra cosa.

1. Reservado el miércoles a las 19:59: recordatorio el miércoles a las 20:00. Reservado el miércoles a las 20:00:00: sin recordatorio (RF-3).
2. Turno del lunes: el recordatorio sale el domingo a las 20:00, aunque el local no abra.
3. Turno a las 09:00: pedido a las 08:00, aunque el local abra a las 10:00.
4. Reserva el jueves 14:45: sin recordatorio; pedido a las 15:00 (RN-32), ventana hasta 15:30.
5. Reserva el jueves 15:10: nace Confirmado; sin recordatorio ni pedido.
6. Confirmar a las 15:29: Confirmado. A las 15:30 (antes de que corra el reloj): SinConfirmar y aviso de confirmación tarde.
7. Reloj detenido de 14:55 a 15:20: el pedido sale 15:20, la ventana dura hasta 15:50.
8. Reloj detenido de 15:45 a 16:05: el pedido sale 15:45 con ventana hasta 16:00 (tope en el inicio).
9. Reloj detenido de 14:50 a 16:10: no sale pedido; el turno queda Reservado y la 008 lo puede marcar.
10. Pedido enviado a las 15:00 y reloj detenido de 15:25 a 16:10: a las 16:10 pasa a SinConfirmar y Colo recibe el aviso sin acciones (ya empezó).
11. Dos corridas del reloj en el mismo minuto: un solo pedido, un solo aviso.
12. El cliente cancela a las 15:10, en la ventana: CanceladoTarde (más de 10 min después de reservar).
13. SinConfirmar a las 15:30; Colo libera a las 15:40: horario libre, aviso al cliente. Los clientes no lo ven ofrecido (anticipación mínima de 30 min); Colo sí puede cargarlo a mano.
14. Colo toca "Liberar" a las 16:01: no se libera; ve que el turno ya empezó.
15. El cliente toca "Voy igual" a las 15:35: sigue SinConfirmar; Colo recibe "confirmó tarde"; un segundo toque no repite el aviso.
16. El cliente confirma tarde y Colo mantiene: Confirmado.
17. El cliente confirma y Colo libera en el mismo instante: gana el primero; el otro ve que el turno cambió.
18. El jueves a las 15:10, con la ventana abierta, el cliente reprograma a las 18:00 (tarde, P-14): Reservado, nuevo pedido a las 17:00, sin recordatorio.
19. Un Confirmado del jueves se reprograma el martes al viernes: vuelve a Reservado, recordatorio el jueves 20:00 y pedido el viernes.
20. A las 19:00 Colo cambia la hora del recordatorio de 20:00 a 18:00: los recordatorios de mañana salen en el próximo minuto, salvo los de turnos reservados o movidos desde las 18:00.
21. Reloj detenido de 19:50 a 00:10: los recordatorios de esa noche no salen (RF-4).
22. Turno a las 00:15 con recordatorio a las 23:45: el pedido sale 23:15 del día anterior, antes del recordatorio; no se envía recordatorio.
23. Turno a las 23:30 o a las 00:00: el "día anterior" se calcula en hora de Buenos Aires (en UTC el turno de las 23:30 ya es el día siguiente).
24. Turno de Tomi (persona a cargo): el titular recibe "¿Confirmás el turno de Tomi de hoy a las 16:00?".
25. Invitado: recibe los avisos en el dispositivo con el que reservó; otro dispositivo con el mismo celular no.
26. Cliente sin app que no abre el enlace: pasa a SinConfirmar como cualquiera; durante la ventana Colo tiene "Pedir confirmación por WhatsApp".
27. Resumen: día sin turnos, no se envía. Reloj detenido de 07:50 a 09:10: sale a las 09:10. Detenido hasta las 00:05 del día siguiente: el de ayer no sale.
28. Un turno Liberado: el enlace muestra "Colo liberó este turno" hasta las 16:30 (fin); a las 16:30, "ya no es válido".
29. El reloj no corre hace 6 min: la agenda de Colo muestra el aviso de RF-29.
30. Un pedido al reloj sin secreto o con otro secreto: rechazado, sin procesar.
31. Colo toca "Liberar" en la notificación con el celular bloqueado, sin querer: se abre la agenda en ese turno; el turno sigue SinConfirmar hasta que Colo confirma la liberación.
32. Juan tiene cuenta pero no activó los avisos: en la agenda su turno dice "Sin avisos" y Colo tiene "Recordar por WhatsApp" con "cancelalo desde la app" (sin enlace); cuenta en el aviso de las 20:00 y en el resumen.

## Fuera de alcance

- PendienteAprobación, Rechazado y el rechazo automático 1 h antes (P-04), Asistió y Faltó: spec 008 (parte de la máquina de estados de arriba).
- La infraestructura de avisos (suscripción push, bandeja, service worker, botones de la notificación, reintentos) y el reloj de cada minuto con su secreto y su tarea de Supabase Cron: spec 006.
- Avisos de reserva, cancelación y reprogramación entre cliente y Colo (RF-09, RF-12, RF-13 del análisis): spec 006 (RF-25 a RF-31 de la 006).
- Envío automático por WhatsApp o SMS (bot o API): fuera de v1.
- Cambiar desde Ajustes la anticipación del pedido (1 h), la ventana (30 min), el plazo de cancelación (4 h) y el margen (10 min): quedan fijos por ahora (decisión D7-14).
- Indicador "confirmados dentro del plazo" (§2 del análisis): spec 011; esta spec deja los datos en el historial.

## Criterios de finalización

- Todos los RF con al menos un test automático; casos límite 1 a 32 cubiertos.
- e2e local: un turno pasa por recordatorio, pedido, confirmación desde la app; otro por vencimiento, "Voy igual", Liberar; un turno manual se confirma desde el enlace; Colo cambia las horas en Ajustes.
- Verificación en producción: el reloj corre cada minuto y un turno de prueba recibe el pedido y vence dentro de los 2 min previstos (RNF-1).

## Dudas abiertas

- Ninguna bloqueante. Las decisiones de negocio que tomé sin preguntar están en la sección siguiente para que Gonzalo las revise antes de aprobar la spec.

## Decisiones asumidas (2026-12-14, a revisar por Gonzalo)

Gonzalo delegó las dudas de negocio. Cada una dice qué decidí, por qué y qué cambia si se decide otra cosa.

| Id | Decisión | Por qué | Si se decide otra cosa |
|---|---|---|---|
| D7-01 | La ventana dura 30 min **desde que sale el pedido**, con tope en el inicio del turno. El vencimiento solo ocurre si el pedido salió. | RN-08 dice "desde ese pedido"; nunca se vence un turno a alguien que no fue avisado. | Contar desde la hora teórica (1 h antes) acorta la ventana cuando el reloj se atrasa. |
| D7-02 | Si el reloj estuvo caído y el turno empieza sin que haya salido el pedido, queda **Reservado** (no SinConfirmar). | SinConfirmar significa "no respondió"; ahí nadie le preguntó. | Pasarlo a SinConfirmar le cargaría a Colo una decisión injusta para el cliente. |
| D7-03 | **Alineada el 2026-12-14 con la DA-3 de la 008:** la 008 puede marcar Asistió o Faltó desde **cualquier estado activo salvo PendienteAprobación** (Reservado, Confirmado, SinConfirmar), a partir del inicio del turno, sin mirar si salió el pedido. | Consecuencia de D7-02 y de que el reloj puede atrasarse (un Reservado vencido que el reloj todavía no procesó). Una sola regla, en la 008. `dominio.md` §6 no dibuja Reservado → Asistió. | Versión anterior: Reservado solo si el pedido nunca salió (dos reglas distintas en dos specs, y turnos trabados si el reloj se atrasa después del pedido). |
| D7-04 | **No se confirma antes de la ventana** (ni desde el recordatorio de la noche anterior). | RN-28 dice que el recordatorio no pide confirmación; el sentido es saber 1 h antes si viene. | Permitir confirmar antes reduciría avisos a Colo pero perdería el control de 1 h antes. |
| D7-05 | **Confirmar tarde ("Voy igual")** no cambia el estado: avisa a Colo, que decide. | CU-04 1a dice que el turno espera la decisión de Colo (RN-09); avisarle evita que libere a alguien que sí viene. | Si se acepta directo (SinConfirmar → Confirmado por el cliente), Colo pierde la decisión. |
| D7-06 | Mantener y Liberar solo **antes del inicio**; después, la 008 (Asistió/Faltó). | Liberar un horario que ya empezó no sirve para nadie y esquivaría la marca de falta. | — |
| D7-07 | **Liberado** es un estado final propio (no es Cancelado); no suma falta ni cancelación tarde. El enlace lo muestra hasta la hora de fin. | Distinguirlo sirve para las estadísticas (011) y para el reclamo del cliente. | — |
| D7-08 | **Corregida el 2026-12-14 (decisión de alineación con la 006, DA-2 y DA-3):** en la notificación, **Confirmar y Mantener actúan con un toque**; **Cancelar turno y Liberar abren la app** con su confirmación (RF-14, RF-33). | Nada destructivo con un toque: un toque sin querer en la pantalla bloqueada no puede borrar un turno ni liberar un horario. RNF-12 se cumple con Confirmar. **Costo aceptado:** Liberar le pide a Colo dos toques más mientras está cortando. | Versión anterior: Liberar con un toque (más rápido, pero irreversible ante un toque sin querer). |
| D7-09 | Los clientes **sin app siguen las mismas reglas** (RN-34): reciben el pedido en el enlace y, si no responden, pasan a SinConfirmar. Colo tiene "Recordar por WhatsApp" y "Pedir confirmación por WhatsApp", y a las 20:00 un aviso si mañana tiene turnos de clientes sin avisos (D7-21). | Es lo que dice RN-34 y la idea I-13; no hay forma gratuita de avisarles automáticamente. | **Riesgo:** casi todos los turnos manuales van a terminar SinConfirmar y Colo va a recibir un aviso por cada uno. Alternativa: que los turnos de clientes sin app no tengan pedido automático (quedan Reservado). Conviene probarlo con Colo. |
| D7-10 | El recordatorio solo sale **el día anterior** y antes de la hora del pedido; si el reloj se atrasa pasada la medianoche, no sale. | Evita avisos de madrugada y recordatorios después del pedido. | — |
| D7-11 | El momento de referencia de RN-29 es la reserva **o la última reprogramación**; reprogramar vuelve a programar recordatorio y pedido. | P-14: un turno movido "recibe otra vez el recordatorio y el pedido". | — |
| D7-12 | El resumen diario **no se envía si no hay turnos**, y si el reloj se atrasa sale el mismo día, nunca al día siguiente. | Menos ruido; un resumen de ayer no sirve. | Mandar "Hoy no tenés turnos" es un cambio de una línea. |
| D7-13 | Colo recibe un aviso **por cada confirmación** (RF-20 del análisis). | Lo dice el análisis. | **Riesgo de ruido** (puede ser un aviso cada media hora). Alternativa: que las confirmaciones vayan solo a la bandeja, sin push. |
| D7-14 | En Ajustes se editan **solo la hora del recordatorio y la del resumen**. La anticipación del pedido (1 h), la ventana (30 min), el plazo de 4 h y el margen de 10 min quedan fijos. | El análisis los marca configurables, pero la 1 h está atada a RN-31 (nacer Confirmado) y cambiarla tiene casos raros. Menos superficie para una demo. | Hacerlos editables es una spec chica aparte. |
| D7-15 | "Mantener" no le avisa nada al cliente. | Para el cliente no cambia nada: tiene su turno. | — |
| D7-16 | Si el reloj no corre hace más de 5 min, Colo lo ve en la agenda (sin push). | Si el reloj está caído, el push del aviso también dependería del reloj. | — |
| D7-17 | Textos propuestos de los avisos y de los mensajes de WhatsApp: en `plan.md` §6. Gonzalo los aprueba en la validación. | Igual que el texto de la 005. | — |

### Alineación con las specs 006 y 008 (2026-12-14)

Decisiones tomadas al alinear las tres specs, escritas en paralelo (delegadas por Gonzalo):

| Id | Decisión | Por qué | Si se decide otra cosa |
|---|---|---|---|
| D7-18 | Los avisos de esta spec se crean con la interfaz de la 006 (plan §4 de la 006): sus textos viven con los demás textos de avisos y quién los recibe lo resuelve la 006. Esta spec solo arma los mensajes de WhatsApp. | Un solo lugar para textos, destinatarios y deduplicación. | — |
| D7-19 | El reloj, su secreto y su tarea de Supabase Cron los crea la 006 (RF-46 de la 006). Esta spec le suma sus pasos (plazos, avisos de día fijo y salud del reloj). | Un solo reloj por minuto. | — |
| D7-20 | Las horas del recordatorio y del resumen se guardan con los demás ajustes de la agenda de la 003 (misma pantalla de Ajustes, mismo registro de cambios). | Es lo más simple: ya existe la fila de ajustes, su bloqueo al guardar y su auditoría. | Una tabla aparte de reglas de turnos (lo proponía el diseño). |
| D7-21 | El recordatorio por WhatsApp de Colo y el aviso de las 20:00 cuentan a los clientes **sin avisos** (sin app, o con cuenta y sin push activado), no solo a los sin app. En la agenda queda una sola marca, "Sin avisos" (006 RF-36). | Un cliente con cuenta que no activó el push tampoco recibe el recordatorio en el celular; y dos marcas parecidas ("Sin avisos" y "Sin app") en la misma tarjeta confunden. | Solo los sin app: los que tienen cuenta sin push se quedan sin recordatorio en el celular. |
| D7-22 | Los estados Sin confirmar y Liberado entran en una migración aparte de la que los usa; la lista única de estados activos (Reservado, Confirmado, Sin confirmar) la deja esta spec y la 008 le suma Por aprobar. | Postgres no deja usar un valor nuevo en la misma transacción; una sola lista evita que un estado activo quede afuera en algún lado. | — |
