# Spec 008 — Asistencia, faltas seguidas, aprobación, bloqueo e historial

Estado: borrador (2026-12-14, pendiente de aprobación de Gonzalo)

Origen: `docs/analisis.md` (RN-12 a RN-17, RF-24 a RF-28, RN-06b, RNF-08, RNF-11, RNF-13, D-02, D-03, D-12,
ideas I-01 a I-04), `docs/dominio.md` (§5 Turno I-1, I-5, I-6, I-7 y Ficha de conducta I-12, I-13; §6 ciclo de
vida; P-04, P-06, P-09, P-14, P-16, P-17), `docs/casos-de-uso.md` (CU-16, CU-18, CU-20), `docs/secuencias.md`
(S-3), `docs/estadisticas-crm.md` §5 (conducta en la ficha), lo que dejaron pendiente la 004c ("Ahora" con
Asistió / Faltó) y la 005 (RF-6), y el pedido de Gonzalo del 2026-12-14.
Depende de: spec 006 (avisos en la app y push, acciones de la notificación y el reloj de cada minuto) y spec 007
(estados Sin confirmar y Liberado, y la lista única de estados activos). Orden de implementación: 006 → 007 →
**008**. Detalle en `plan.md` §1.

## Contexto y objetivo

Hoy Colo ve su agenda, pero después del turno no registra nada: no sabe quién faltó, un cliente puede faltar
tres veces seguidas sin consecuencia (`analisis.md` §1) y no queda historial para resolver un reclamo. Esta spec
le deja **marcar cada turno como Asistió o No vino**, cuenta las **faltas seguidas** de cada cliente, hace que
las reservas de quien llega a **3 faltas seguidas** las tenga que **aprobar Colo** (hasta que exista la seña
online, spec 010), le permite **bloquear** a un cliente y le muestra la **ficha** con el historial de cada uno.
La agenda pasa a tener pestañas por estado con su número y deja claro que un turno no se borra.

Gonzalo quiere la app funcionando y gratis para mostrársela a su barbero: los avisos salen por la bandeja de la
app y por push (spec 006), sin servicios pagos de mensajería.

## Usuarios

- **Barbero (Colo, o Colo demo, D-15):** marca asistencia, corrige, aprueba o rechaza reservas, bloquea y ve fichas.
- **Cliente con cuenta (titular y sus personas a cargo) e invitado:** recibe los avisos de faltas y de aprobación;
  si corresponde, sus reservas quedan por aprobar o no puede reservar.
- **Cliente sin cuenta (cargado por Colo, spec 005):** sus faltas cuentan igual; no recibe avisos.
- **Sistema (reloj):** rechaza las reservas por aprobar que vencen.

## Historias de usuario

- HU-1. Como barbero, quiero marcar con un toque si el cliente vino o no, para que las faltas se cuenten solas.
- HU-2. Como barbero, quiero cobrar el servicio que realmente hice si el cliente cambió en el sillón.
- HU-3. Como barbero, quiero que el que faltó tres veces seguidas no me ocupe un horario sin que yo lo apruebe.
- HU-4. Como barbero, quiero poder bloquear a un cliente y ver su historial antes de decidir.
- HU-5. Como barbero, quiero ver la agenda del día separada en próximos, atendidos y cancelados o faltas, con cuántos hay en cada uno.
- HU-6. Como cliente, quiero enterarme de la política cuando falto y saber por qué mi reserva espera aprobación.

## Definiciones

- **Marcar:** registrar el resultado de un turno que ya empezó: **Asistió** o **Faltó**. En la interfaz el botón
  dice "No vino" y la etiqueta del estado dice "Faltó".
- **Turno sin marcar:** turno activo (Reservado, Confirmado o Sin confirmar) cuyo inicio ya pasó (RN-12).
- **Faltas seguidas:** cantidad de turnos Faltó del cliente con hora de inicio posterior a la de su último turno
  Asistió (o todos sus Faltó, si nunca asistió). Las cancelaciones (a tiempo o tarde), los rechazos y las
  liberaciones no las cambian (RN-13, RN-14, D-02, D-03). Se cuentan **por persona** (P-16).
- **Habilitación** de un cliente para reservar (I-13), en este orden de prioridad:
  1. **Bloqueado:** Colo lo bloqueó, o bloqueó a su titular si es persona a cargo (RN-17, P-16).
  2. **Requiere aprobación:** 3 o más faltas seguidas (RN-16).
  3. **Normal.**
- **Por aprobar** (PendienteAprobación): reserva de un cliente que requiere aprobación. Ocupa el horario hasta que
  Colo decide o vence.
- **Rechazado:** reserva por aprobar que Colo rechazó o que venció sin decisión (P-04). No ocupa el horario.
- **Liquidación:** precio base, descuentos y precio final de un turno Asistió (RNF-08). En esta spec no hay
  descuentos: el precio final es el precio base (los descuentos llegan con la 009).
- **Corrección:** cambiar una marca de Asistió a Faltó o al revés (P-06).
- **Ahora:** el turno activo en curso (inicio ≤ ahora < fin).
- **Ficha:** la vista de Colo con la conducta y el historial de un cliente (RF-28 del análisis).

## Requisitos funcionales

**Marcar asistencia (RN-12, CU-18, S-3, I-5, I-6)**
- RF-1. MIENTRAS un turno está Reservado, Confirmado o Sin confirmar y su inicio ya pasó, EL SISTEMA le ofrece a
  Colo marcarlo "Asistió" o "No vino". SI se pide marcar un turno antes de su inicio, ENTONCES EL SISTEMA no lo
  marca y responde "Este turno todavía no empezó".
- RF-2. CUANDO Colo marca Asistió, EL SISTEMA pasa el turno a Asistió y guarda la hora de la marca y la
  liquidación (precio base congelado, descuentos y precio final, en centavos enteros) (RN-06b, RNF-08).
- RF-3. CUANDO Colo marca Asistió eligiendo otro servicio activo (P-17), EL SISTEMA cambia el servicio del turno,
  toma como precio base el precio vigente del servicio nuevo, recalcula la hora de fin con su duración y guarda en
  el historial el servicio y el precio anteriores y los nuevos.
- RF-4. SI con el servicio nuevo el turno se superpone con otro turno activo, ENTONCES EL SISTEMA le muestra a Colo
  la hora y el cliente del otro turno y, solo con su confirmación, lo marca igual (P-17: avisa, no impide).
- RF-5. CUANDO Colo marca No vino, EL SISTEMA pasa el turno a Faltó, sin liquidación.
- RF-6. EL SISTEMA calcula las faltas seguidas de cada cliente según la definición, cada vez que las necesita, a
  partir de sus turnos marcados: una asistencia las vuelve a cero (RF-25 del análisis) y una corrección las
  recalcula.
- RF-7. CUANDO Colo marca No vino (o corrige a Faltó) un turno de un cliente con cuenta o de un invitado, EL SISTEMA
  le manda un aviso (al titular, nombrando a la persona, si es una persona a cargo) según las faltas seguidas que
  quedan: con 1 o 2, recuerda la política ("con 3 faltas seguidas, tus próximas reservas las tiene que aprobar
  Colo"); con 3 o más, avisa que desde ahora sus reservas las tiene que aprobar Colo (RF-24 del análisis, RN-15).
  SI el cliente no tiene cuenta, ENTONCES EL SISTEMA no manda aviso.
- RF-8. MIENTRAS no pasaron 48 h desde la primera marca de un turno (a las 48 h exactas todavía se puede), EL
  SISTEMA permite a Colo corregirla (P-06): a Faltó borra la liquidación; a Asistió la calcula como en RF-2 y RF-3.
  Pasadas las 48 h no ofrece corregir y, si llega el pedido, no cambia nada.
- RF-9. SI se pide marcar un turno ya marcado, cancelado, liberado, rechazado o por aprobar, ENTONCES EL SISTEMA no
  cambia nada y responde "Este turno ya no se puede marcar" (las correcciones van por RF-8).
- RF-10. EL SISTEMA registra en el historial del turno cada marca, corrección, aprobación y rechazo, con quién lo
  hizo (Colo o el sistema) y cuándo (RNF-13, I-7).

**Reservas por aprobar (RN-16, RF-26 del análisis, P-04, CU-16)**
- RF-11. MIENTRAS un cliente requiere aprobación, EL SISTEMA, al reservar para él: le avisa antes de elegir que la
  reserva la tiene que aprobar Colo y por qué; le ofrece solo horarios que empiezan 2 h o más después de ahora (a
  las 2 h exactas, sí); y crea el turno Por aprobar, que ocupa el horario.
- RF-12. CUANDO se crea una reserva Por aprobar, EL SISTEMA le manda a Colo un aviso con el cliente, el día y la
  hora, el servicio, sus faltas seguidas y las acciones Aprobar (directa) y Rechazar (abre la agenda, RF-32).
- RF-13. CUANDO Colo aprueba una reserva Por aprobar antes de que venza (RF-15), EL SISTEMA la pasa a Reservado,
  le avisa al cliente y desde ahí sigue el ciclo normal (recordatorio, pedido de confirmación, spec 007). SI al
  aprobar ya venció (el reloj todavía no la procesó), ENTONCES EL SISTEMA la rechaza como en RF-15 y le muestra a
  Colo que llegó tarde.
- RF-14. CUANDO Colo rechaza una reserva Por aprobar, con un motivo opcional (vacío, o de 3 a 200 caracteres), EL
  SISTEMA la pasa a Rechazado, libera el horario y le avisa al cliente, con el motivo si lo hay.
- RF-15. SI a 1 h del inicio (a la 1 h exacta inclusive) la reserva sigue Por aprobar, ENTONCES EL SISTEMA la pasa a
  Rechazado (actor: sistema), libera el horario y le avisa al cliente que Colo no llegó a aprobarla (P-04). El
  rechazo sale con un desfase máximo de 2 min (RNF-03).
- RF-16. MIENTRAS un turno está Por aprobar, EL SISTEMA permite al cliente cancelarlo sin que quede como tarde, y
  reprogramarlo solo a horarios a 2 h o más; después de reprogramar sigue Por aprobar (P-14).
- RF-17. SI una corrección deja al cliente con menos de 3 faltas seguidas, ENTONCES EL SISTEMA no cambia sus
  reservas que ya estaban Por aprobar (Colo las decide igual); sus reservas nuevas ya no lo necesitan.

**Bloqueo (RN-17, RF-27 del análisis, CU-20)**
- RF-18. EL SISTEMA permite a Colo bloquear y desbloquear a un cliente en cualquier momento desde su ficha, con una
  nota opcional (3 a 200 caracteres) que solo ve Colo.
- RF-19. MIENTRAS un cliente está bloqueado, o lo está su titular si es una persona a cargo, EL SISTEMA no le
  permite reservar, no le muestra el botón "Reservar turno" para esa persona y le indica que se comunique con Colo,
  con el botón de WhatsApp del local. El bloqueo gana sobre la aprobación.
- RF-20. CUANDO Colo bloquea a un cliente que tiene un turno futuro activo, EL SISTEMA conserva ese turno y se lo
  muestra a Colo en el momento, para que decida si lo cancela (con motivo, spec 004). El cliente puede seguir
  cancelando o reprogramando ese turno.
- RF-21. SI Colo carga un turno a mano para un cliente bloqueado o que requiere aprobación, ENTONCES EL SISTEMA se
  lo advierte ("Bloqueado" o "3 faltas seguidas") y lo deja seguir; el turno nace como cualquier turno cargado por
  Colo, nunca Por aprobar (completa RF-6 de la 005, CU-15 3a).

**Agenda de Colo (RF-06 del análisis, I-01 a I-04)**
- RF-22. EL SISTEMA muestra la agenda de cada día en tres pestañas, cada una con la cantidad de turnos de ese día:
  **Próximos** (Por aprobar, Reservado, Confirmado, Sin confirmar), **Atendidos** (Asistió) y **Cancelados y
  faltas** (Cancelado, Canceló tarde, Liberado, Rechazado, Faltó). Al abrir el día se ve Próximos.
- RF-23. EL SISTEMA muestra cada turno como una tarjeta con el cliente (y su sobrenombre), el celular con enlace a
  WhatsApp, la hora de inicio y de fin, el servicio, el precio (el final si Asistió) y el estado como etiqueta con
  ícono, color y palabra (I-02, I-04).
- RF-24. EL SISTEMA ofrece en cada tarjeta solo las acciones que corresponden a su estado y a la hora: Asistió y No
  vino (RF-1), Cancelar (spec 004, si no empezó), Aprobar y Rechazar (Por aprobar) y Corregir (RF-8). EL SISTEMA no
  ofrece eliminar un turno (I-03).
- RF-25. MIENTRAS hay un turno en curso sin marcar, EL SISTEMA lo destaca arriba de la agenda de hoy como "Ahora",
  con Asistió como acción principal de la pantalla y No vino como secundaria.
- RF-26. MIENTRAS haya turnos sin marcar de días anteriores, EL SISTEMA muestra en la agenda un aviso "Turnos sin
  marcar" con cada día y su cantidad, que lleva a ese día.

**Ficha del cliente (RF-28 del análisis, CU-20)**
- RF-27. EL SISTEMA muestra a Colo la ficha de cada cliente: nombre, sobrenombre y celular; cantidad de
  asistencias, faltas, cancelaciones tarde y reprogramaciones tarde; faltas seguidas actuales; habilitación
  (Normal, Requiere aprobación o Bloqueado, con la nota); y sus turnos, del más nuevo al más viejo, con día, hora,
  servicio, precio, estado y quién hizo cada cambio.
- RF-28. EL SISTEMA permite llegar a la ficha desde la lista de clientes y desde cada tarjeta de la agenda.

**Cliente**
- RF-29. MIENTRAS un turno del cliente está Por aprobar, EL SISTEMA se lo muestra en Inicio con la etiqueta "Por
  aprobar" y la explicación "Colo tiene que aprobarlo. Si no lo aprueba hasta 1 h antes, se cancela solo".
- RF-30. EL SISTEMA le muestra al cliente los avisos de faltas, aprobación y rechazo en la bandeja de avisos de la
  app y por push si los activó (spec 006).

**Autorización**
- RF-31. Solo Colo marca, corrige, aprueba, rechaza, bloquea, desbloquea y ve fichas. Un cliente nunca ve las
  faltas, la habilitación ni la ficha de otro cliente; la nota de bloqueo no se le muestra a nadie más que a Colo.

**Acciones en la notificación (alineación con la 006, 2026-12-14)**
- RF-32. CUANDO Colo toca "Aprobar" en la notificación, EL SISTEMA aprueba la reserva sin abrir la app (acción
  directa de la 006, con sus garantías: una sola vez y hasta que vence la reserva); CUANDO toca "Rechazar", EL
  SISTEMA abre la agenda en esa reserva con el rechazo (motivo opcional) a la vista y no rechaza nada hasta que
  Colo confirma ahí.

## Requisitos no funcionales

- RNF-1. **Consistencia:** marcar, corregir, aprobar, rechazar y el rechazo automático son atómicos: el cambio del
  turno, su historial y su aviso se guardan juntos o no se guarda nada. Dos pedidos a la vez sobre el mismo turno
  dejan un solo resultado. La base nunca deja dos turnos activos superpuestos, contando los Por aprobar (RNF-05).
- RNF-2. **Hora local y lógica pura:** faltas seguidas, habilitación, cuándo se puede marcar o corregir, el
  vencimiento de la aprobación, los horarios a 2 h y la pestaña de cada turno son funciones puras con "ahora" como
  parámetro, probadas en Buenos Aires, UTC y Tokio (RNF-04, RNF-14). El día de un turno es su fecha en
  `America/Argentina/Buenos_Aires`.
- RNF-3. **Montos:** precios y liquidación en centavos enteros (RNF-08).
- RNF-4. **Velocidad:** con el 4G lento de la 001, marcar, corregir, aprobar o rechazar tarda menos de 1 s desde el
  toque hasta ver el resultado; la agenda del día sigue cargando en menos de 2 s (RNF-09).
- RNF-5. **Costo:** nada pago; los avisos van por la bandeja y el push de la 006 (RNF-11). Sin SMS ni WhatsApp
  automático.
- RNF-6. **Seguridad, accesibilidad y diseño:** como en las specs anteriores (validación en el servidor,
  `app_server` con permisos mínimos, `DESIGN.md`, 360 px, teclado y lector de pantalla, contraste AA, claro y
  oscuro). Un solo botón rojo por pantalla: Asistió en "Ahora". Las pestañas se anuncian como pestañas con su número.
- RNF-7. **Privacidad:** la nota de bloqueo se borra si el cliente pide la baja (RNF-07); nada de faltas ni notas en
  los logs.

## Casos límite

1. Turno de 16:00 a 16:30: a las 15:59 no se ofrece marcar; a las 16:00 sí; a las 19:00 sigue sin marcar y se puede.
2. Marcas por hora de inicio: Faltó, Faltó, Asistió, Faltó → 1 falta seguida.
3. Faltó, Faltó, cancelación tarde, Faltó → 3 faltas seguidas (la cancelación no corta).
4. Colo marca Asistió el turno de hoy y después marca Faltó el de ayer: 0 faltas seguidas (cuenta la hora del
   turno, no la de la marca).
5. Marca a las 10:00 del lunes: se puede corregir hasta las 10:00 del miércoles inclusive; a las 10:01 ya no.
6. Tercera falta seguida: el cliente recibe el aviso de aprobación; si a las 14:00 quiere reservar, se le ofrecen
   horarios desde las 16:00 (16:00 sí, 15:45 no) y el turno nace Por aprobar.
7. Reserva Por aprobar para las 18:00 sin decisión: a las 17:00 pasa a Rechazado y el horario queda libre.
8. Colo aprueba a las 16:58 una reserva de las 18:00: queda Reservado y a las 17:00 recibe el pedido de
   confirmación de la 007.
9. Reservó Corte a $ 18.000 y en el sillón pidió Completo ($ 20.000 hoy): queda Asistió como Completo a $ 20.000;
   el historial muestra "Corte $ 18.000 → Completo $ 20.000".
10. Pasar un Corte de 30 min de las 10:00 a Claritos (120 min) con otro turno a las 10:30: Colo ve "Se superpone con
    el turno de las 10:30 (Juan)" y, si confirma, se marca.
11. Un hijo con 3 faltas seguidas: el padre reserva normal para sí; para el hijo, Por aprobar.
12. Titular bloqueado: no puede reservar ni para él ni para sus personas a cargo; ve el mensaje con WhatsApp.
13. Un invitado con 3 faltas crea su cuenta con el mismo celular: al vincularse (002, 005), sus faltas siguen
    contando en la cuenta.
14. Colo bloquea a un cliente con turno el jueves: el turno sigue; Colo lo ve al bloquear y decide.
15. Turno a las 23:30 del lunes (hora local): aparece en la pestaña del lunes, aunque en UTC sea martes.
16. Colo toca Asistió en el celular y No vino en la computadora a la vez: queda una sola marca; el segundo ve "Este
    turno ya no se puede marcar".
17. Turno Sin confirmar al que el cliente vino igual: se marca Asistió (P-09).
18. Turno que quedó Reservado porque el reloj no corrió: igual se puede marcar después de su inicio.
19. Cliente sin cuenta marcado No vino 3 veces: no recibe avisos; si Colo le carga otro turno, ve "3 faltas seguidas".
20. Una corrección de Faltó a Asistió baja al cliente de 3 a 0 faltas: su reserva Por aprobar del viernes sigue Por
    aprobar; la próxima que haga ya no.
21. Rechazar con el motivo vacío: se rechaza sin motivo; con "ok" (2 caracteres): "El motivo tiene que tener entre 3
    y 200 caracteres".
22. Día sin atendidos: la pestaña dice "Atendidos 0" y, al abrirla, "Todavía no hay turnos atendidos este día".
23. Colo toca "Rechazar" en la notificación sin querer, con el celular bloqueado: se abre la agenda en esa reserva;
    sigue Por aprobar hasta que Colo confirma el rechazo.
24. Reserva Por aprobar para las 18:00 y el reloj atrasado: Colo toca "Aprobar" a las 17:01 (en la app o en la
    notificación): no se aprueba; queda Rechazado y Colo ve que llegó tarde.
25. Un cliente que requiere aprobación reserva: Colo recibe un solo aviso, el de "pidió … (3 faltas seguidas)" con
    Aprobar y Rechazar, no además el aviso común de "Nuevo turno" de la 006.

## Fuera de alcance

- Descuentos y beneficios (spec 009): la liquidación de esta spec no tiene descuentos (precio final = precio base),
  pero deja el lugar donde la 009 los calcula al marcar Asistió.
- Medio de pago al marcar Asistió (P-11): va con las estadísticas (011).
- Seña online (spec 010).
- Cambiar desde Ajustes el umbral de 3 faltas, las 48 h, las 2 h o la 1 h: en esta spec son fijos, como los plazos de
  la 004.
- Historial de turnos del cliente en su app ("Mis turnos"): el cliente ve sus avisos y el estado Por aprobar.
- Volver un turno marcado a "sin marcar", y borrar turnos (I-03).
- Estadísticas de asistencia (011).
- Aviso al cliente cuando Colo lo bloquea o lo desbloquea.

## Criterios de finalización

- Todos los RF con al menos un test automático en verde; casos límite 1 a 25 cubiertos.
- e2e local: Colo marca Asistió (con cambio de servicio) y No vino, corrige, ve las pestañas con sus números,
  aprueba y rechaza una reserva Por aprobar, bloquea y desbloquea; el cliente de prueba ve "Por aprobar", el mensaje
  de bloqueo y sus avisos.
- Verificación en producción con Colo (demo) y un cliente de prueba (ver `tasks.md`), dejando todo como estaba.
- Capturas a 360 px y 1440 px, claro y oscuro, de la agenda con pestañas, "Ahora" y la ficha.

## Decisiones asumidas (2026-12-14, a revisar por Gonzalo)

Gonzalo delegó las dudas de negocio. Cada una se decidió con el análisis; si alguna no le sirve, se cambia antes de
aprobar la spec.

- DA-1. **La 008 agrega cuatro estados, no dos:** Asistió y Faltó, y además Por aprobar y Rechazado, porque RN-16
  los necesita (`dominio.md` §6). Sin confirmar, Liberado y Cancelado son de la 007 y la 004.
- DA-2. **Faltas seguidas por hora de inicio del turno**, no por hora de la marca (caso 4): así marcar tarde no
  cambia el resultado. Se calculan desde los turnos, no se guarda un contador.
- DA-3. **Se puede marcar desde el inicio del turno y sin límite posterior**, desde cualquier estado activo salvo
  Por aprobar: también un turno que quedó Reservado (el diagrama del dominio solo lo permite desde Confirmado y Sin
  confirmar): si el reloj falla, Colo no queda trabado. Es la única regla de marcado: la D7-03 de la 007 quedó
  alineada con esta el 2026-12-14.
- DA-4. **Las 48 h de corrección se cuentan desde la primera marca**, no desde el turno: si Colo marca dos días
  tarde, igual puede corregir un error. Corregir no reinicia el plazo.
- DA-5. **Umbral de 3 faltas, 48 h, 2 h y 1 h sin pantalla para editarlos en esta spec** (como los plazos de la
  004). RN-15/RN-16 dicen "configurables": queda para cuando Gonzalo lo pida. Corregida el 2026-12-14: las 2 h ya
  están guardadas en los ajustes de la agenda desde la 001 (anticipación para pedir aprobación, 120 min, que la 003
  dejó para esta spec); se usan desde ahí, no como un número fijo aparte.
- DA-6. **Aviso con cada falta** (RN-15 dice "1 o 2" y RN-16 "3"); también al corregir a Faltó. Corregir a Asistió no
  avisa. Los clientes sin cuenta no reciben avisos (no tienen bandeja ni push).
- DA-7. **El motivo del rechazo es opcional** (a diferencia de cancelar, P-05), para que rechazar sea rápido.
  Corregida el 2026-12-14: Rechazar ya **no** se hace con un toque desde la notificación; abre la agenda (RF-32).
- DA-8. **Una corrección que baja las faltas no aprueba sola** las reservas Por aprobar que ya existían (RF-17).
- DA-9. **Bloquear no cancela el turno futuro** y no se le avisa al cliente: se entera al querer reservar. Con un
  turno ya reservado, puede cancelarlo o cambiarlo.
- DA-10. **El bloqueo del titular alcanza a sus personas a cargo; las faltas, no** (P-16).
- DA-11. **Las pestañas son del día que muestra la agenda**, no de todos los días; los días anteriores sin marcar se
  avisan aparte (RF-26), para que ninguna falta quede sin contar.
- DA-12. **Un solo botón rojo:** Asistió es rojo solo en "Ahora"; en las demás tarjetas es un botón secundario
  (`DESIGN.md`).
- DA-13. **Al cambiar de servicio (P-17) también cambia la hora de fin**, para que las horas trabajadas de la 011
  sean reales.
- DA-14. **Una reserva Por aprobar que se reprograma sigue Por aprobar**; un turno ya aprobado que se reprograma no
  vuelve a pedir aprobación (P-14 ya lo dice para el primero).
- DA-15. **Cancelar una reserva Por aprobar nunca queda como tarde:** Colo todavía no había aceptado el horario.
- DA-16. **Las reservas Por aprobar no reciben el recordatorio del día anterior** hasta que Colo las aprueba (se le
  pide a la 007).
- DA-17. **Medio de pago (P-11) fuera**: va con la 011, donde se usa.
- DA-18. **La nota del bloqueo es opcional y privada**, y se borra con la baja del cliente.

### Alineación con las specs 006 y 007 (2026-12-14)

Decisiones tomadas al alinear las tres specs, escritas en paralelo (delegadas por Gonzalo):

- DA-19. **Los avisos de esta spec usan la interfaz de la 006** (plan §4 de la 006): esta spec pasa los datos
  (persona, día, hora, servicio, cantidad de faltas, motivo) y la 006 arma el texto y resuelve quién lo recibe
  (titular, invitado que reservó o nadie). La versión anterior pasaba los textos ya armados.
- DA-20. **Aprobar es directa desde la notificación; Rechazar abre la app** (RF-32). Nada que libere un horario se
  hace con un toque, como Cancelar (006) y Liberar (007). La decisión que me pasaron nombraba solo Cancelar y
  Liberar; sumé Rechazar porque también libera el horario y le avisa al cliente. **A revisar por Gonzalo.**
- DA-21. **El rechazo automático es un paso del reloj de la 006**, no de la 007, y procesa cada reserva en su
  propia operación: si una falla, las demás se rechazan igual.
- DA-22. **Aprobar después del vencimiento rechaza** (RF-13, caso 24): el vencimiento no depende de que el reloj
  haya corrido, igual que la confirmación tarde de la 007.
- DA-23. **Una reserva Por aprobar avisa a Colo una sola vez** (caso 25): el aviso de aprobación reemplaza al aviso
  común de reserva de la 006.
- DA-24. **Los estados Por aprobar, Rechazado, Asistió y Faltó entran en una operación aparte** de la que los usa, y
  esta spec no vuelve a crear lo que ya dejó la 007 (Sin confirmar, Liberado, actor sistema, regla del motivo).

## Dudas abiertas

Ninguna: las dudas de negocio quedan como decisiones asumidas (sección anterior) para que Gonzalo las revise.
