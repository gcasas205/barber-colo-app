# Spec 009 — Fidelización: beneficios, descuentos y progreso

Estado: **Borrador — implementada bajo supuestos, pendiente de aprobación** (escrita el 2026-12-30 **sin la entrevista de
`/sdd-spec`**; corregida el 2026-12-31 tras una revisión QA independiente). Gonzalo (dueño del producto) no estaba
disponible y no aprobó los supuestos S-1 a S-21. Por decisión del coordinador, **la implementación avanza sobre los
valores por defecto** de más abajo, que son reversibles y están acotados (cada cambio es una condición, un dato inicial o un
texto; ninguno cambia plata ya cobrada). **Nada se despliega** sin que Gonzalo revise el PR y responda las ocho decisiones
de "Decisiones que necesita Gonzalo antes de mergear".

Origen: `docs/analisis.md` (RN-18 a RN-24, RN-06, RN-06b, RN-20, RN-39, RF-08, RF-29 a RF-33, RNF-04, RNF-07,
RNF-08, RNF-13, RNF-14, D-04, D-05, D-06, D-09, D-10, D-12 y los casos borde del §12), `docs/dominio.md` (I-14, I-14b,
I-15, P-15, P-16, P-17, servicios de dominio `applicableDiscounts`, `settle`, `isBirthdayWeek`, `benefitProgress`, y la
simplificación "el progreso mensual no se reinicia con una tarea"), `docs/casos-de-uso.md` (CU-06, CU-12, CU-18),
`docs/secuencias.md` (S-3), `docs/estadisticas-crm.md` (§3.2, §3.7 y §5: los datos que necesitará la spec de estadísticas,
todavía sin número) y lo que dejó la 008 (la liquidación sin descuentos y el lugar donde la 009 los calcula).
Depende de: spec 008 (marcar Asistió, corrección de 48 h y la liquidación, que hoy es igual al precio base), 002
(cumpleaños y aviso a los invitados), 003 (Ajustes y su auditoría), 004b (personas a cargo), 005 (vincular clientes) y
006 (avisos en la app y push). Rama: `spec/009-fidelizacion`.

**Autorización de cambios en la base.** AGENTS.md exige preguntar antes de cambiar el esquema. El 2026-12-30 Gonzalo eligió,
en la pregunta "Migraciones y PR", la opción **"Sí: migraciones y PR sin mergear"** (ramas `spec/NNN-…`, un PR por spec, sin
mergear). Esta spec necesita esos cambios y se trabaja bajo esa autorización: las migraciones se escriben y se abre el PR,
pero **no se mergea** hasta que Gonzalo lo apruebe.

## Decisiones que necesita Gonzalo antes de mergear

Gonzalo no estaba disponible cuando se escribió y se revisó esta spec. **Se implementa con la opción por defecto de cada
decisión**; si Gonzalo contesta otra cosa, se corrigen spec, plan y tareas antes de tocar el código afectado. Cada una dice
cuánto cuesta cambiarla. Sin estas respuestas no se mergea.

- [NECESITA ACLARACIÓN] **S-1 · ¿El descuento "del mes" vale solo en el 4.º corte del mes, o del 4.º en adelante?**
  Por defecto: solo la visita N del mes (la 5.ª visita del mes no tiene descuento: es la lectura literal de RN-18 y la que
  menos descuento da). Cambiarla: una condición, el texto de la barra y los casos límite 2, 8 y 20; Colo regala más. No se
  puede imitar con más reglas (n = 5, 6, 7…) sin chocar con S-4 (ver S-4).
- [NECESITA ACLARACIÓN] **S-4 · ¿Los porcentajes de los beneficios activos pueden sumar más de 100 %?**
  Por defecto: no. Ajustes no deja guardar si la suma de **todos** los beneficios activos pasa de 100 % (los tres iniciales
  suman 40 %) y siempre muestra el peor caso (hoy 40 %: un Corte de $ 18.000 sale $ 10.800). Es un desvío de RN-21 ("por ahora
  no hay tope") y del §9 del análisis. Cambiarla: se saca una validación; igual el sistema recorta el descuento al precio base
  (RF-16).
- [NECESITA ACLARACIÓN] **S-7 · ¿Los clientes que Colo carga a mano (sin cuenta) acumulan visitas y reciben descuentos?**
  Por defecto: sí; solo el Invitado que se registra solo no (D-12). Cambiarla: una condición; los clientes de siempre de Colo
  no tendrían descuentos hasta tener cuenta.
- [NECESITA ACLARACIÓN] **S-10 · ¿El cumpleaños lleva barra de progreso?**
  Por defecto: no; se muestra como un estado con ícono y palabra (sin cargar, pronto, disponible, usado). Es un desvío de RN-23 y
  RF-32 del análisis ("una barra por cada beneficio activo"). Cambiarla: hay que definir qué mide la barra (por ejemplo, los
  días que faltan) y sumar un componente.
- [NECESITA ACLARACIÓN] **S-12 · ¿Los tres beneficios nacen activos al desplegar?**
  Por defecto: sí, con los valores de los documentos (4.º corte del mes 10 %; corte n.º 10 15 %; cumpleaños 15 % con 3 días de
  margen). Cambiarla: nacen apagados y Colo los enciende desde Ajustes (un dato inicial). Confirmar con Colo antes de usar la
  app con clientes reales.
- [NECESITA ACLARACIÓN] **S-15 · ¿Se avisa el cumpleaños a una persona bloqueada?**
  Por defecto: no (no puede reservar: "Tocá para reservar" sería falso). El aviso sale desde las 10:00 (hora fija), una vez por
  persona y cumpleaños, y no si ya usó el descuento. Cambiarla: se saca el filtro de bloqueo (una condición) o se cambia la
  hora (una constante).
- [NECESITA ACLARACIÓN] **S-18 · ¿Se cargan a mano las visitas anteriores a la app (clientes de siempre)?**
  Por defecto: no; el "corte n.º 10 desde siempre" cuenta desde la primera visita marcada en la app. Cambiarla: spec nueva
  (un ajuste del contador en la ficha); mientras tanto los clientes de siempre arrancan en "0 de 10" y puede haber reclamos.
- [NECESITA ACLARACIÓN] **S-20 · ¿Se cobra lo calculado al marcar Asistió, o lo que se le mostró al cliente al reservar?**
  Por defecto: lo calculado al marcar (RN-06b; el análisis dice otra cosa en RNF-08). Cambiarla: congelar el estimado en el
  turno y definir qué pasa si Colo cambió un beneficio en el medio (otra spec y otro dato guardado).

## Supuestos (todos)

Escribí esta spec sin poder preguntar. Cada fila es una decisión que **no estaba cerrada** en los documentos y que tomé yo.
Las marcadas con asterisco (*) son las ocho decisiones pendientes de arriba. Todo número que no sale de un documento está
marcado "(supuesto)".

| # | Qué supuse | Por qué | Si me equivoco, qué cambia |
|---|---|---|---|
| S-1 * | "Corte n.º N del mes" da descuento **solo en la visita N del mes** (la 4.ª), no en la 5.ª ni en las siguientes. | RN-18 y D-04 dicen "el 4.º corte". Es la lectura literal y la que menos descuento da. | Pasa a "desde la 4.ª en adelante": cambia una condición, el texto de la barra y los casos límite 2, 8 y 20; Colo regala más. **Acople con S-4:** con la lectura "solo la N" no se puede imitar "del 4.º en adelante" agregando reglas (n = 5, 6, 7… al 10 %): S-4 suma **todas** las reglas activas aunque nunca coincidan, y con los otros dos beneficios (30 %) entran como mucho 7 reglas al 10 % (cálculo: (100 − 30) / 10 = 7, o sea n = 4 a 10) para un mes que puede tener más visitas. "Del 4.º en adelante" es un cambio de la regla, no más reglas. |
| S-2 | "Corte n.º N" **se repite**: 10.º, 20.º, 30.º… | RN-19: "después, el contador vuelve a empezar"; `dominio.md` lo llama "cada N cortes". | Si es solo el 10.º: se saca la repetición y la barra no reinicia. |
| S-3 | Los porcentajes son **enteros de 1 a 100**. Como los precios son en pesos enteros (spec 003: la base y el dominio rechazan precios con centavos), cada descuento es un número entero de centavos: no hay redondeo. | I-14 ("entre 1 % y 100 %") y todos los ejemplos del análisis (10, 15, 25 %) son enteros. | Si Colo quiere 12,5 %: hay que definir el redondeo y cambiar el campo. |
| S-4 * | La suma de los porcentajes de **todos** los beneficios activos no puede pasar de 100 %, **aunque algunos nunca coincidan en un mismo corte** (por ejemplo, dos "del mes" con N distinto nunca se cumplen juntos, pero se suman igual). No es el "tope de descuento" que el análisis deja afuera (§9): es para que el precio final nunca sea negativo. Los tres iniciales suman 40 %. **Es un desvío de RN-21 y del §9** (ver "Cambios respecto del análisis"). | Un descuento total mayor que el precio no tiene sentido; validar contra todos los activos es lo que se puede comprobar al guardar, sin simular cada caso. | Si no se quiere esta regla, igual el sistema recorta el descuento al precio base (RF-16). |
| S-5 | Las **visitas previas** de un turno son las de esa persona con **hora de inicio anterior**, no las marcadas antes en el tiempo. | Es lo que hizo la 008 con las faltas (DA-2): el resultado no depende de cuándo marca Colo y se puede corregir. | Si fuera por orden de marca, el descuento dependería del orden en que Colo toca los botones. |
| S-6 | Cada liquidación es **una foto**: corregir una visita no recalcula los demás turnos ya marcados (RF-22). | Lo cobrado en el local no se puede reabrir; RN-06b, I-15. | Recalcular en cascada: cambia lo ya cobrado y exige otra spec. |
| S-7 * | Un cliente **cargado por Colo** (sin cuenta) **sí acumula** visitas y recibe descuentos; solo el **Invitado** que se registra solo no (D-12). | D-12 nombra solo al invitado; si el cargado por Colo no acumulara, "vincular el historial" (RF-18) no serviría. | Una condición: ese cliente deja de acumular; los clientes de siempre de Colo no tendrían descuentos hasta tener cuenta. |
| S-8 | Las visitas que un invitado tuvo **antes de crear su cuenta no cuentan después** de unirse. | D-12: "no acumula visitas para los descuentos". Se decide al marcar y queda guardado. | Si deberían contar, hay que guardar otra marca y migrar. |
| S-9 | Cumpleaños: el margen es **el mismo antes y después** (3 días, editable de 0 a 7); "una vez por año" es **una vez por cumpleaños** (un cumpleaños del 2/1 con turno el 31/12 es el del año siguiente); el **29/2 cuenta como 28/2** en años no bisiestos. Como el margen es editable, los textos no dicen "esta semana" sino "hasta el sábado 9" (la ventana va de 1 a 15 días). | P-15 da [3] y [3] y "una vez por año". El 28/2 por ser el último día de febrero. | Si 29/2 pasara a 1/3, la ventana se corre un día en esos años. |
| S-10 * | El cumpleaños **no tiene barra**: se muestra como un estado con ícono y palabra. | No hay nada que contar. RN-23 pide una barra "para cada beneficio" con ejemplos de conteo ("3 de 4 cortes", "7 de 10 cortes") y RF-32 una por cada beneficio **activo**: el cumpleaños es el único que no es un conteo. **Es un desvío de RN-23 y RF-32** (ver "Cambios respecto del análisis"). | Si se quiere una barra, habría que definir qué mide (días que faltan). |
| S-11 | El cumpleaños lo carga el propio cliente y **no se verifica** (riesgo aceptado, como el celular de D-12): puede cargar una fecha falsa y tener el descuento una vez por año. | La 002 ya deja editarlo; verificarlo exige documento. | Para cerrarlo hay que cambiar la 002: que solo Colo pueda corregirlo una vez cargado. |
| S-12 * | Los tres beneficios nacen **activos** al desplegar, con los valores de los documentos (4.º corte del mes 10 %; corte n.º 10 15 %; cumpleaños 15 % con 3 días de margen). | El análisis los da como valores iniciales y esta spec es "antes de publicar". | Si nacen apagados, Colo los enciende desde Ajustes; cambia un dato inicial. **Confirmar con Colo antes de usar la app con clientes reales.** |
| S-13 | Límites de Ajustes (supuesto): N de 1 a 20; margen de 0 a 7 días; un solo beneficio activo por tipo y N, y uno solo de cumpleaños. | No salen de los documentos. 20 es lo que entra como casilleros en 360 px; el resto evita duplicar un descuento sin querer. | Se suben o bajan los topes. |
| S-14 | El aviso "tu próximo corte tiene X %" es solo por beneficios de **visitas** (el de cumpleaños tiene su propio aviso), sale **una vez por turno**, el de "del mes" solo si el turno marcado es del mes en curso (y dice el mes), y **no sale si la persona ya tiene una visita posterior** a ese turno (corrección de una visita vieja): un aviso ya enviado no se retira. | RF-30 habla del "próximo corte"; el mes siguiente reinicia la cuenta; con una visita posterior ya marcada el "próximo corte" ya pasó. | Si se quiere avisar también cuando el próximo corte caiga en otro mes, hay que saber cuándo reservará. |
| S-15 * | El aviso de cumpleaños sale desde las **10:00** (hora fija, una constante: configurarla exigiría un ajuste nuevo en Ajustes) del primer día en que el proceso corre con la ventana abierta, una vez por persona y cumpleaños, no se manda si ya usó el descuento, y **no se manda a una persona bloqueada** (propia o de su titular): no puede reservar. | P-15 dice "al empezar esa semana"; no avisar de madrugada. Un bloqueado no puede reservar, así que el aviso con "Tocá para reservar" sería falso. | Se cambia la hora (una constante) o se saca el filtro de bloqueo (una condición). |
| S-16 | El **estimado** se muestra en: resumen de Reservar, próximo turno de Inicio, tarjeta del turno en la agenda y ficha. **No** hay estimado "con otro servicio" mientras Colo elige el cambio de servicio al marcar (P-17): el precio definitivo se muestra al marcar. | RF-08, RF-30 y D-06; pedir más complica la hoja de P-17. | Se agrega un cálculo por servicio en la hoja de cambio. |
| S-17 | Los turnos **Asistió anteriores a la 009** (de la 008) quedan con descuento cero y precio final igual al base; **cuentan como visitas** si su servicio suma y no eran de un invitado. **Riesgo:** esa marca se calcula con el rol **actual** del cliente: un invitado que ya se vinculó a una cuenta, cuyos turnos pasaron al titular, contaría (contra RF-8). | Es lo único que no cambia plata ya cobrada. MEMORY dice que en producción solo hay datos de prueba: **verificarlo antes de desplegar** (cuántos turnos Asistió hay). | Si no deben contar, la migración los marca como "no cuentan". |
| S-18 * | **No hay carga manual de visitas anteriores a la app.** El "corte n.º 10 desde siempre" empieza a contar desde la primera visita marcada. | Ningún RF del análisis lo pide. | Los clientes de siempre de Colo arrancan en "0 de 10" aunque vengan hace años: puede generar reclamos. Habría que agregar un campo de ajuste en la ficha (spec nueva). |
| S-19 | Las **reglas son globales**: Colo (demo) las puede cambiar y quedan para todos (D-15), sin botón de "restaurar valores". | D-15: la demo cambia todo, sin restauración. | Antes de publicar hay que revisar Ajustes → Beneficios (queda en la lista de la spec `publicacion`). |
| S-20 * | El turno guarda lo **calculado al marcar Asistió**, no lo que se le mostró al cliente al reservar (el estimado). | RN-06b: los descuentos definitivos se calculan al marcar y antes son "estimados". RNF-08 del análisis dice "que se le mostraron al cliente": las dos frases chocan y elegí la que describe el cálculo. | Si debe cobrarse lo mostrado al reservar, hay que congelar el estimado en el turno (otra spec) y decidir qué pasa si Colo cambió un beneficio en el medio. |
| S-21 | La página del **enlace de turno** (sin cuenta) y el **mensaje de WhatsApp** muestran solo el **precio base**: nunca descuentos ni progreso. | RNF-07 del análisis (la página del enlace no muestra el historial: un descuento lo delataría) y RN-25 (el mensaje lleva "precio"). | Si se quiere mostrar el estimado ahí, hay que calcularlo para alguien sin sesión y decidir qué datos del historial se revelan. |

## Cambios respecto del análisis

Esta spec se aparta de `docs/analisis.md` en los puntos de abajo. La tarea de documentos (validación y documentos) actualiza
el análisis para que diga lo mismo que la spec. Los desvíos 1 y 2 dependen de decisiones pendientes (S-4 y S-10).

| # | El análisis dice | Esta spec | Supuesto |
|---|---|---|---|
| 1 | RN-21: "Por ahora no hay tope"; §9: "Tope máximo de descuento acumulado" fuera de alcance. | La suma de los porcentajes de los beneficios activos no puede pasar de 100 % (RF-2). Un tope máximo de descuento por turno distinto de ese sigue fuera de alcance. | S-4 |
| 2 | RN-23 y RF-32: "una barra de progreso para cada beneficio" / "por cada beneficio activo". | Los beneficios de visitas llevan barra; el de cumpleaños se muestra como un estado con ícono y palabra (RF-29). | S-10 |
| 3 | RF-08: al elegir servicio y día se muestran los horarios "con el precio, el descuento que le correspondería y el precio final". | El descuento y el precio final estimados se muestran una sola vez en el resumen, apenas hay persona, servicio y día elegidos (RF-24): el descuento es el mismo para todos los horarios de un día. | RF-24 |
| 4 | RNF-08: el turno guarda "el precio, el descuento y el precio final que se le mostraron al cliente". | El turno guarda lo calculado al marcar Asistió (como dice RN-06b). Se corrige la frase de RNF-08. | S-20 |

Sin cambio de comportamiento, pero con otro mecanismo: RF-31 ("pone en cero el progreso de todos los clientes") se cumple
contando las visitas del mes en curso, sin ninguna tarea que ponga contadores en cero (RF-30 de esta spec; ya lo dice
`dominio.md`).

## Contexto y objetivo

Hoy Colo marca Asistió y el precio final es el precio base: la 008 dejó el lugar donde se calculan los descuentos y
no hay ninguno. `analisis.md` §1 lo nombra como dolor: "no hay incentivo de fidelidad: no se premia al cliente que
viene seguido". Esta spec **premia las visitas**: el 4.º corte del mes y el corte n.º 10 tienen descuento, y la semana
del cumpleaños también. Los descuentos **se suman**, los define y edita Colo desde Ajustes, se calculan **al marcar
Asistió** (el precio base ya quedó congelado al reservar, D-09) y quedan guardados en el turno con su detalle. El
cliente ve su **progreso** (barras: "3 de 4 cortes este mes", "7 de 10 cortes") y recibe un aviso cuando su próximo
corte tiene descuento; Colo ve en cada turno cuánto se descuenta y **cuánto cobrar**. El cobro sigue siendo en el
local (RN-24).

**Una sola spec.** El trabajo supera las diez tareas que sugiere SDD y aun así no se divide en dos specs: todas las partes
dependen de las mismas reglas de beneficio y del mismo cambio en la base, y separar en dos specs obligaría a desplegar un
esquema sin uso (o una pantalla sin datos) entre una y otra.

## Usuarios

- **Barbero (Colo, o Colo demo, D-15):** define y edita los beneficios, ve el descuento y el precio a cobrar en cada
  turno y en la ficha del cliente.
- **Cliente con cuenta (titular y sus personas a cargo):** ve el progreso de cada persona de su cuenta, el descuento
  estimado de su próximo turno y recibe avisos. Cada persona acumula por separado (P-16).
- **Cliente cargado por Colo, sin cuenta (005):** acumula y recibe descuentos (S-7); no recibe avisos.
- **Invitado (D-12):** no acumula ni recibe descuentos.
- **Sistema (proceso automático de cada minuto):** avisa que empezó la ventana del cumpleaños.

## Historias de usuario

- HU-1. Como barbero, quiero definir los beneficios (qué corte y cuánto descuento) y cambiarlos o apagarlos cuando
  quiera, para premiar a quien viene seguido sin depender de nadie.
- HU-2. Como barbero, quiero ver al marcar Asistió cuánto cobrar (precio, descuentos y total), sin hacer cuentas.
- HU-3. Como barbero, quiero que lo ya cobrado no cambie aunque yo cambie un beneficio después.
- HU-4. Como cliente, quiero ver cuántos cortes me faltan para cada descuento, para saber cuándo viene el próximo.
- HU-5. Como cliente, quiero que me avisen cuando mi próximo corte tiene descuento y ver el precio con descuento
  antes de reservar.
- HU-6. Como cliente con el cumpleaños cargado, quiero mi descuento de la semana de mi cumpleaños, una vez por año.
- HU-7. Como titular, quiero que cada persona a cargo (mis hijos) tenga sus propios beneficios.

## Definiciones

- **Beneficio:** una regla de descuento que Colo define. Hay tres tipos: **"Corte n.º N del mes"** (RN-18, D-04),
  **"Corte n.º N"** (RN-19) y **"Cumpleaños"** (P-15). Tiene un porcentaje y, según el tipo, un N o un margen de días.
  Puede estar **activo** o apagado; no se borra. El tipo de un beneficio no cambia nunca.
- **Visita:** un turno Asistió de un servicio que suma para beneficios (Corte y Completo; Claritos no, RN-20, RN-39)
  y de una persona que acumula (RF-8, RF-9).
- **Mes de un turno:** el mes calendario del día del turno en hora de Buenos Aires (la del local). No es el mes de la
  reserva ni el de la marca (`analisis.md` §12). Un turno que empieza a las 00:00 del día 1.º es de ese mes; uno que
  empieza a las 23:59 del último día es del mes anterior.
- **Visitas previas de un turno:** las visitas de la misma persona con hora de inicio anterior a la de ese turno (S-5).
  "Previas del mes": las que además son del mismo mes del turno.
- **Corte n.º k del mes / corte n.º k:** el turno que tiene k−1 visitas previas del mes / k−1 visitas previas en total.
- **Margen de cumpleaños:** los días antes y después del cumpleaños (3 y 3, S-9) en los que un corte recibe el
  descuento. La **ventana** va del día del cumpleaños menos el margen al día del cumpleaños más el margen, ambos
  incluidos, por fechas del local. El **último día de la ventana** es el cumpleaños más el margen; la ventana **termina a
  las 00:00 del día siguiente** a ese último día (hora del local).
- **Cumpleaños de un año:** la fecha del cumpleaños cuya ventana contiene el día del turno (puede ser del año
  siguiente, S-9). El descuento de cumpleaños se da una vez por cumpleaños de un año y por persona.
- **Persona bloqueada:** la que tiene un bloqueo abierto de Colo, o cuyo titular lo tiene (RF-19 de la 008).
- **Liquidación:** precio base, cada descuento (beneficio, porcentaje y monto en centavos), descuento total y precio
  final de un turno Asistió (RNF-08).
- **Estimado:** lo que se muestra antes de marcar Asistió. El definitivo se calcula al marcar (RN-06b).
- **Progreso:** cuánto le falta a una persona para cada beneficio (RN-23).

## Requisitos funcionales

**Beneficios que configura Colo (RN-22, RF-33 del análisis, I-14)**
- RF-1. EL SISTEMA ofrece tres tipos de beneficio: "Corte n.º N del mes", "Corte n.º N" y "Cumpleaños". Al estrenar
  la app existe uno de cada tipo, activo, con los valores de los documentos: 4.º corte del mes, 10 %; corte n.º 10,
  15 %; cumpleaños, 15 % con 3 días de margen (RN-18, RN-19, P-15; S-12).
- RF-2. CUANDO Colo crea o edita un beneficio, EL SISTEMA lo guarda solo si cumple todo esto: el N de los dos
  primeros tipos es un entero de 1 a 20; el porcentaje es un entero de 1 a 100; el margen del cumpleaños es un entero
  de 0 a 7 días; no hay otro beneficio activo del mismo tipo y el mismo N (de cumpleaños, uno solo activo); y la suma
  de los porcentajes de todos los beneficios activos no pasa de 100 % (S-3, S-4, S-13). Al editar, el tipo no se puede
  cambiar: para otro tipo se crea otro beneficio. SI algo no se cumple, ENTONCES no guarda e indica el problema junto
  al campo.
- RF-3. CUANDO Colo apaga un beneficio, EL SISTEMA deja de aplicarlo, de contarlo y de mostrarlo a los clientes desde
  ese momento. CUANDO lo vuelve a encender, EL SISTEMA lo valida como en RF-2 antes de activarlo. Un beneficio no se
  borra.
- RF-4. EL SISTEMA aplica cada alta, edición, apagado y reactivación a los turnos que se marquen Asistió desde ese
  momento y no cambia el descuento de ningún turno ya marcado (RF-33 del análisis, I-15).
- RF-5. EL SISTEMA registra cada cambio de beneficios con quién lo hizo y cuándo, como el resto de Ajustes, sin
  mostrarlo al público (RF-27 de la 003).
- RF-6. Solo Colo (y Colo demo) ve la lista completa de beneficios, con los apagados, y los cambia. Un cliente ve solo
  los beneficios activos y el progreso de las personas de su cuenta; nunca el de otro cliente.

**Qué cuenta y quién recibe descuentos (RN-20, D-12, P-16)**
- RF-7. EL SISTEMA cuenta como visita un turno Asistió cuyo servicio suma para beneficios y cuya persona acumula, y
  da descuentos solo a esos turnos. Un turno Faltó, cancelado, liberado o rechazado no cuenta.
- RF-8. EL SISTEMA no cuenta visitas ni da descuentos a un Invitado (D-12). Los turnos que un invitado tuvo antes de
  crear su cuenta no se cuentan después de unirse a ella (S-8).
- RF-9. EL SISTEMA lleva el conteo de cada persona por separado (P-16): los cortes de una persona a cargo no suman al
  titular ni al revés, y cada persona tiene su propio cumpleaños. Un cliente cargado por Colo acumula como uno con
  cuenta (S-7) y, si Colo lo vincula a una cuenta (005), sus visitas pasan con sus turnos.
- RF-10. EL SISTEMA decide si un servicio suma para beneficios con lo que decía el servicio **cuando se marcó el
  turno**: si Colo cambia esa opción después, las visitas ya marcadas siguen contando o no como contaban. Un servicio
  desactivado después de reservar no cambia esto: el turno se liquida con ese servicio.

**Liquidación al marcar Asistió (RN-06b, RN-18 a RN-21, D-04, D-05, D-09, RNF-08)**
- RF-11. CUANDO Colo marca Asistió un turno, EL SISTEMA calcula los descuentos que corresponden con los beneficios
  activos y las visitas previas de la persona, y guarda en el turno: el precio base, cada descuento (beneficio,
  porcentaje y monto en centavos), el descuento total y el precio final. Los descuentos no se calculan al reservar
  (RN-06b).
- RF-12. "Corte n.º N del mes": SI el turno tiene N−1 visitas previas del mes, ENTONCES EL SISTEMA aplica el
  porcentaje de ese beneficio. Solo la visita N del mes: la N+1 no recibe este descuento (S-1).
- RF-13. "Corte n.º N": SI el número de visitas previas más uno es múltiplo de N (N.º, 2N.º, 3N.º…), ENTONCES EL
  SISTEMA aplica el porcentaje (RN-19, S-2). Después de la visita N el conteo vuelve a empezar.
- RF-14. "Cumpleaños": SI la persona tiene cumpleaños cargado, el día del turno está dentro de la ventana de su
  cumpleaños y todavía no recibió el descuento de ese cumpleaños de ese año, ENTONCES EL SISTEMA aplica el
  porcentaje. Si hay dos turnos en la misma ventana, el descuento es del primero que se marca Asistió (P-15, I-14b).
- RF-15. SI aplican varios descuentos al mismo turno, ENTONCES EL SISTEMA los suma (RN-21, D-05): cada porcentaje se
  calcula sobre el precio base y el descuento total es la suma de los montos.
- RF-16. EL SISTEMA no deja el precio final por debajo de cero: si los descuentos sumaran más que el precio base, el
  descuento total se recorta al precio base. Un descuento total del 100 % deja el precio final en $ 0 y la visita cuenta
  igual.
- RF-17. EL SISTEMA calcula los descuentos sobre el precio base de la liquidación y para el servicio con que quedó el
  turno: el congelado al reservar (D-09) o, si Colo cambió el servicio al marcar Asistió (P-17), el precio vigente del
  servicio nuevo, con sus reglas (si el servicio nuevo no suma, no hay visita ni descuento).
- RF-18. SI el servicio no suma para beneficios (por ejemplo, Claritos), ENTONCES EL SISTEMA no cuenta la visita ni
  da descuento: el precio final es el precio base.
- RF-19. CUANDO Colo marca No vino, EL SISTEMA no calcula ni guarda descuentos.

**Corrección de la marca (P-06 y RF-8 de la 008)**
- RF-20. CUANDO Colo corrige un turno de Asistió a Faltó dentro de las 48 h, EL SISTEMA borra su liquidación (los
  descuentos y el precio final) y la visita deja de contar. Si el turno había recibido el descuento de cumpleaños,
  ese descuento queda disponible de nuevo.
- RF-21. CUANDO Colo corrige un turno de Faltó a Asistió dentro de las 48 h, EL SISTEMA lo liquida como en RF-11 con
  las visitas previas de ese momento.
- RF-22. EL SISTEMA no recalcula los descuentos de los demás turnos ya marcados cuando una corrección cambia el
  conteo: cada liquidación queda como se calculó al marcar (S-6). El progreso que ve el cliente sí refleja la
  corrección.

**Estimado y precio a cobrar (RN-06b, RF-30 y RF-08 del análisis, D-06, RN-24)**
- RF-23. MIENTRAS un turno está activo y su persona acumula con un servicio que suma, EL SISTEMA muestra el precio, el
  descuento total y el precio final **estimados**, con el nombre de cada beneficio que aplicaría: a Colo en la tarjeta
  del turno de la agenda y en la ficha; al cliente en su próximo turno de Inicio. Con descuento, el precio base se
  muestra tachado y se lee "antes $ 18.000" (texto accesible), y el final dice "estimado". Sin descuentos, solo el
  precio.
- RF-24. CUANDO un cliente tiene elegidos en Reservar la persona, el servicio y el día (**no hace falta el horario**), o
  cuando cambia el horario de un turno ya reservado y elige el día nuevo, EL SISTEMA le muestra en el resumen, antes de
  confirmar, el precio, el descuento estimado y el precio final estimado, con las reglas RF-12 a RF-15 aplicadas a ese
  día. El descuento es el mismo para todos los horarios de un mismo día, por eso se muestra una vez en el resumen y no en
  cada horario. Al cambiar un turno ya reservado, el precio base es el congelado del turno (D-09). Si el servicio no suma,
  el resumen lo dice.
- RF-25. CUANDO Colo marca Asistió un turno (o lo corrige a Asistió), EL SISTEMA le muestra de inmediato el precio
  definitivo a cobrar ("Cobrar $ 16.200"), el descuento total y el detalle por beneficio, en un aviso **que queda a la
  vista aunque el turno cambie de pestaña o la agenda se actualice**, hasta que Colo lo cierre o cambie de día. Si
  Colo marca otro turno antes, el aviso pasa a ser el del último. Es información: no agrega un segundo botón rojo a la
  pantalla. Si el turno se corrige a Faltó, el aviso de ese turno desaparece. Los textos de confirmación de la
  corrección no dicen más "se cobra el servicio del turno": hablan de los descuentos que correspondan.
- RF-26. EL SISTEMA muestra en cada turno Asistió, en la agenda y en la ficha, el precio base, el descuento total y el
  precio final; y en la ficha, además, el detalle por beneficio.

**Progreso del cliente (RN-23, RF-29, RF-31 y RF-32 del análisis)**
- RF-27. EL SISTEMA muestra al cliente en Inicio, por cada persona de su cuenta que acumula, una barra de progreso
  por cada beneficio de visitas activo: "3 de 4 cortes este mes" (visitas del mes en curso) y "7 de 10 cortes"
  (visitas desde el último corte n.º N, es decir, el total módulo N). Se actualiza al marcar o corregir una visita.
- RF-28. CUANDO a una persona le falta una sola visita para un beneficio de visitas, EL SISTEMA se lo dice en la barra
  ("Tu próximo corte tiene 10 % de descuento"). CUANDO ya completó las visitas del mes, EL SISTEMA dice que las
  completó y cuándo vuelve a empezar (el 1.º del mes siguiente). El estado sale de contar visitas, no de si el
  descuento llegó a aplicarse (por ejemplo, si el beneficio se encendió después).
- RF-29. EL SISTEMA muestra el beneficio de cumpleaños como un estado con ícono y palabra (S-10), con estos textos:
  **sin cumpleaños cargado** ("Sin cargar": "Cargá tu cumpleaños en tu Perfil", un enlace de 52 px de alto);
  **esperando** ("Pronto": "Tu corte de cumpleaños tiene 15 % de descuento del 9 al 15 de marzo", con las fechas de la
  ventana; si cruza de mes, "del 30 de diciembre al 5 de enero"); **en su ventana** ("Disponible": "Tu corte tiene 15 % de
  descuento hasta el sábado 9"); o **ya usado** ("Usado": "Ya usaste el descuento de este cumpleaños").
- RF-30. EL SISTEMA calcula el progreso mensual contando las visitas del mes en curso, sin ninguna tarea que ponga
  contadores en cero: el 1.º de cada mes a las 00:00 (hora del local) la cuenta del mes da cero sola, también en una
  pantalla que ya estaba abierta (RF-31 del análisis).
- RF-31. SI no hay ningún beneficio activo, ENTONCES EL SISTEMA no muestra la sección de beneficios (tampoco a un
  Invitado). CUANDO hay al menos un beneficio activo y quien mira es un Invitado, EL SISTEMA le explica que no acumula
  visitas y que puede crear su cuenta, sin barras.
- RF-32. EL SISTEMA muestra a Colo, en la ficha del cliente, el progreso de cada beneficio (las mismas barras) y el
  total de descuentos otorgados a esa persona (cantidad y monto), calculado sobre **todos** sus turnos y no sobre los
  últimos que muestra el historial.

**Avisos (RF-30 del análisis, P-15)**
- RF-33. CUANDO Colo marca Asistió un turno (o lo corrige a Asistió) y con esa visita el próximo corte de la persona
  cumpliría uno o más beneficios de visitas (RF-12, RF-13), EL SISTEMA se lo avisa ("Tu próximo corte tiene X % de
  descuento", con el motivo de cada uno), al titular nombrando a la persona si es a cargo, en la bandeja de la app y
  por push si lo activó (006). Un solo aviso por turno (S-14). SI la persona ya tiene una visita posterior a ese turno
  (se corrigió una visita vieja), ENTONCES no hay aviso: el "próximo corte" ya pasó. Un aviso ya enviado no se retira si
  después el turno se corrige a Faltó.
- RF-34. EL SISTEMA anuncia el beneficio "del mes" solo si el turno marcado es del mes en curso, y el aviso dice el
  mes ("de enero"): al cambiar de mes la cuenta vuelve a cero.
- RF-35. CUANDO está abierta la ventana de cumpleaños de una persona con cuenta (desde las 10:00, hora del local, del
  primer día en que el proceso automático corre con la ventana abierta; la hora es fija) y todavía no recibió el
  descuento ni el aviso de ese cumpleaños, y no está bloqueada, EL SISTEMA le avisa (al titular nombrando a la persona si
  es a cargo) con el enlace para reservar. El aviso dice hasta qué día vale ("hasta el sábado 9": el último día de la
  ventana) y deja de valer para el celular a las 00:00 del día siguiente a ese día, hora del local. Un solo aviso por
  persona y cumpleaños (S-15). SI el proceso automático estuvo detenido ese día, ENTONCES avisa en cuanto corra,
  mientras la ventana siga abierta. Los avisos se revisan una vez por día: quien carga su cumpleaños después de esa
  revisión lo recibe al día siguiente, si su ventana sigue abierta.
- RF-36. SI no hay beneficio de cumpleaños activo, o la persona no tiene cumpleaños cargado, o la persona está
  bloqueada, ENTONCES EL SISTEMA no manda aviso de cumpleaños. Si a una persona bloqueada la desbloquean mientras su
  ventana sigue abierta, el aviso sale en la revisión del día siguiente.
- RF-37. SI la persona no tiene cuenta (invitado, o cargada por Colo sin cuenta), ENTONCES EL SISTEMA no le manda
  avisos de beneficios (como RF-7 de la 008).

**Datos y privacidad (RNF-07 del análisis)**
- RF-38. CUANDO un cliente pide la baja (o su titular quita a una persona a cargo), EL SISTEMA borra su cumpleaños y
  sus avisos de beneficios, y conserva los montos de descuento de sus turnos sin ningún dato personal, para la
  facturación y las estadísticas de Colo.
- RF-39. CUANDO se despliega esta spec, EL SISTEMA deja los turnos Asistió anteriores con descuento cero y precio
  final igual al base; cuentan como visitas si su servicio suma y no eran de un invitado, y no se recalcula ninguno
  (S-17).
- RF-40. EL SISTEMA muestra en la página del enlace de turno y en el mensaje de WhatsApp solo el precio base del turno:
  nunca descuentos ni progreso (S-21, RNF-07).

## Requisitos no funcionales

- RNF-1. **Consistencia:** marcar, liquidar con su detalle, el cambio del conteo y el aviso se guardan juntos o no se
  guarda nada (RNF-1 de la 008). Dos marcas a la vez de turnos de la misma persona no pueden dar el descuento de
  cumpleaños dos veces: lo impide la base aunque falle la interfaz. Dos ediciones de beneficios a la vez no pueden
  dejar la suma de activos por encima de 100 %. La base también rechaza una liquidación incoherente (un descuento en
  una visita que no cuenta, un precio final distinto del base menos el descuento, un porcentaje fuera de 1 a 100).
- RNF-2. **Hora local y lógica pura:** el mes del turno, las visitas previas, la ventana de cumpleaños (con fin de año
  y 29/2), la liquidación, el progreso y el aviso del próximo corte son funciones puras con "ahora" como parámetro,
  probadas con la hora de Buenos Aires y con otras dos zonas (UTC y Tokio) para que no dependan de la máquina (RNF-04,
  RNF-14). El día de un turno es su fecha en hora de Buenos Aires.
- RNF-3. **Montos exactos:** centavos enteros y porcentajes enteros, sin decimales binarios. La suma de los montos de
  cada beneficio es exactamente el descuento total y el precio final es el base menos ese total (RNF-08).
- RNF-4. **Velocidad:** con el 4G lento de la 001, marcar Asistió con su liquidación tarda menos de 1 s desde el toque
  hasta ver el precio a cobrar (como RNF-4 de la 008; objetivo, **a medir**); Inicio, Reservar, la agenda del día y la
  ficha no agregan más de 3 consultas a la base cada una, sin importar cuántas personas o turnos muestren (estimación
  de diseño, **verificar contando sentencias**), y la agenda sigue cargando en menos de 2 s (RNF-09).
- RNF-5. **Costo:** nada pago; los avisos van por la bandeja y el push de la 006 (RNF-11).
- RNF-6. **Seguridad, accesibilidad y diseño:** validación en el servidor con los permisos mínimos de la base,
  `DESIGN.md`, 360 px, objetivos de 52 px (incluido el enlace "Cargá tu cumpleaños en tu Perfil"), contraste AA, claro y
  oscuro, estados con color, ícono y palabra, y las barras se leen también como texto ("3 de 4"). Un solo botón rojo por
  pantalla. Interfaz en español rioplatense, con mayúscula solo al inicio.
- RNF-7. **Privacidad:** nada de cumpleaños, descuentos ni notas en los logs; la página del enlace de turno (005) no
  muestra descuentos ni historial (RNF-07 del análisis, RF-40).
- RNF-8. **Auditoría:** cada liquidación conserva el beneficio con su valor del momento (tipo, N, porcentaje y monto),
  aunque Colo lo edite o apague después; los cambios de beneficios quedan registrados (RNF-13).
- RNF-9. **Estadísticas:** lo que se guarda alcanza para calcular "descuentos otorgados" y "cantidad y monto por
  beneficio" (`estadisticas-crm.md` §3.2 y §3.7) sin recalcular nada, para la spec de estadísticas (todavía sin número).

## Casos límite

Precios de los ejemplos (D-10): Corte $ 18.000, Completo $ 20.000, Claritos $ 70.000.

1. **4.º corte del mes:** visitas de Corte el 3, 10 y 17 de enero; el del 24 tiene 3 previas del mes: 10 % →
   $ 18.000 − $ 1.800 = $ 16.200.
2. **5.º corte del mes:** sin descuento por "del mes": $ 18.000 (S-1).
3. **Corte n.º 10:** con 9 visitas previas, la décima: 15 % → $ 18.000 − $ 2.700 = $ 15.300. La 11.ª a la 19.ª no;
   la 20.ª vuelve a tener 15 % (S-2).
4. **Dos beneficios a la vez** (el 4.º del mes es además el corte n.º 10): 10 % + 15 % = 25 % →
   $ 18.000 − $ 4.500 = $ 13.500 (RN-21).
5. **Los tres a la vez** en un Completo: 10 + 15 + 15 = 40 % → $ 20.000 − $ 8.000 = $ 12.000.
6. **Turno del 1.º reservado el último día del mes anterior:** el turno del 1/2 a las 10:00, reservado el 31/1, cuenta
   para febrero (`analisis.md` §12).
7. **23:30 del 31/1 en hora local** (es 02:30 del 1/2 en UTC): cuenta para enero, aunque se marque el 2/2.
8. **Cambio de mes:** tres visitas en enero; la del 3/2 es la 1.ª de febrero ("1 de 4"), no la 4.ª. El 1/2 a las 00:00
   la barra del mes dice "0 de 4"; la de "7 de 10" no cambia.
9. **Servicio que no suma:** Claritos ($ 70.000) no cuenta, no tiene descuento y no mueve las barras. Si en el sillón
   un Corte pasa a Claritos (P-17), se liquida como Claritos; si un Claritos pasa a Corte, se liquida como Corte con el
   precio de hoy y sí cuenta.
10. **Corrección de Asistió a Faltó** del 4.º corte: queda sin liquidación y el progreso vuelve a "3 de 4". Si se
    vuelve a corregir a Asistió, tiene otra vez el 10 %.
11. **Corrección de una visita anterior:** la 3.ª visita se corrige a Faltó después de haber marcado la 4.ª con 10 %.
    La 4.ª conserva su 10 % (RF-22); la barra muestra "3 de 4" (las visitas 1, 2 y 4).
12. **Marcar fuera de orden:** Colo marca primero el turno más nuevo de un cliente que tiene otro anterior todavía sin
    marcar. El descuento se calcula con las visitas ya marcadas y anteriores: el turno viejo todavía no cuenta y el
    descuento puede no salir. Colo evita esto marcando en orden (el aviso "Turnos sin marcar" de la 008 lo ayuda);
    la spec no lo impide ni lo avisa.
13. **Cumpleaños el 29/2:** en 2027 (no bisiesto) cuenta como 28/2 y la ventana va del 25/2 al 3/3; en 2028 (bisiesto)
    es el 29/2 y va del 26/2 al 3/3.
14. **Cumpleaños cerca de fin de año:** cumpleaños el 2/1 con margen 3: la ventana va del 30/12 al 5/1. Un turno el
    31/12 recibe el descuento (es el cumpleaños del año siguiente); un turno el 3/1 de la misma persona, no (ya lo
    recibió por ese cumpleaños). El del 31/12 del año siguiente es de otro cumpleaños.
15. **Bordes de la ventana:** cumpleaños el 12/3 con margen 3: el turno del 9/3 (primer día) y el del 15/3 (último
    día, aunque sea a las 23:30) reciben el descuento; el del 8/3 y el del 16/3 a las 00:00, no.
16. **Dos turnos en la ventana:** solo el primero que se marca Asistió recibe el descuento. Si ese turno se corrige a
    Faltó, el descuento queda disponible para un turno que se marque después; el otro turno, ya liquidado, no cambia
    (RF-22).
17. **Cumpleaños cargado tarde:** una persona sin cumpleaños cargado no recibe el descuento; si lo carga y el turno
    todavía no se marcó, el descuento sale al marcar (se calcula al marcar). Si el turno ya estaba marcado, no se
    recalcula.
18. **Cumpleaños inventado:** una persona cambia su cumpleaños para que caiga hoy: recibe el descuento una vez por año
    (el cumpleaños no se verifica, S-11). Colo ve el descuento en la agenda y en la ficha.
19. **Beneficio apagado o editado:** un beneficio apagado antes de marcar no se aplica; encendido de nuevo, sí. Si Colo
    pasa del 10 % al 12 %, los turnos ya marcados siguen con 10 % y el estimado de los turnos futuros dice 12 %.
20. **Cambio del N:** Colo pasa el "n.º del mes" de 4 a 3 (solo la visita 3 del mes tiene el 10 %, S-1). Quien lleva
    **2** visitas ese mes ve ya "Tu próximo corte tiene 10 % de descuento" (le falta una, RF-28). Quien ya llevaba 3 ve que
    completó las visitas del mes: esa 3.ª ya se marcó sin descuento y no se recalcula (RF-4), y su 4.ª visita tampoco
    recibe este descuento. Nada de lo ya marcado cambia.
21. **Suma pasada de 100 %:** Colo intenta encender un beneficio de 70 % con otros que suman 40 %: no guarda y dice
    "Los beneficios activos no pueden sumar más de 100 %. Con este sumarían 110 %". Con dos pestañas abiertas, el segundo
    guardado se valida con la suma del momento.
22. **Persona a cargo:** el titular y su hijo llevan conteos separados; el hijo con su cumpleaños recibe su descuento
    y el aviso le llega al titular nombrando al hijo. El corte que el titular saca para sí no suma al hijo.
23. **Invitado:** su Corte marcado Asistió sale a $ 18.000, sin barras y sin descuento. Al crear su cuenta con el mismo
    celular, esas visitas no cuentan (S-8).
24. **Cliente cargado por Colo, sin cuenta:** acumula; Colo ve el estimado en su tarjeta; no recibe avisos. Si después
    se vincula a una cuenta (005), sus visitas pasan con él; una vinculación pendiente todavía no mueve nada.
25. **Cambio de precio después de reservar:** el turno se liquida con el precio de la reserva (D-09); solo si Colo
    cambia el servicio en el sillón (P-17) cuenta el precio de hoy del servicio nuevo.
26. **Aviso del próximo corte:** Asistió de la 3.ª visita del mes el 28/1 → "Tu próximo corte de enero tiene 10 % de
    descuento". Si ese turno de enero se marca el 2/2, no hay aviso "del mes". Con 9 visitas en total → "Tu próximo
    corte es el n.º 10". Con las dos condiciones a la vez, el aviso dice el total (25 %) y el motivo de cada uno. Si el
    servicio no suma o la persona es un invitado, no hay aviso.
27. **Cumpleaños y proceso caído:** el proceso automático estuvo detenido el primer día de la ventana: avisa en cuanto
    corre (desde las 10:00), si la ventana sigue abierta; si cargó su cumpleaños en el medio de la ventana, el aviso sale
    en la revisión del día siguiente (se revisa una vez por día), si la ventana sigue abierta.
28. **Sin beneficios activos:** todos apagados → Inicio sin sección de beneficios, precio final igual al base, ninguna
    barra.
29. **Baja de un cliente:** sus turnos conservan el descuento otorgado sin su nombre ni su cumpleaños; se borran sus
    avisos.
30. **Dos marcas a la vez** del mismo turno: una sola liquidación; la segunda ve "Este turno ya no se puede marcar"
    (caso 16 de la 008).
31. **Marcar durante el despliegue (riesgo aceptado):** mientras se actualiza la base y todavía corre la versión anterior
    de la app (unos minutos, **sin medir**), marcar Asistió o corregir una marca puede fallar con "No se pudo guardar.
    Probá de nuevo." No queda nada a medias y al terminar el despliegue funciona. Se despliega fuera del horario en que
    Colo marca turnos.
32. **Invitado:** con al menos un beneficio activo, Inicio le muestra solo "Como invitado no sumás cortes. Creá tu cuenta
    para empezar."; sin beneficios activos no ve tarjeta ni nota (RF-31).
33. **Descuento total del 100 %:** Colo activó beneficios que suman 100 % y un turno cumple todos: el aviso dice "Cobrar
    $ 0" con su detalle, el turno queda Asistió con precio final $ 0 y la visita cuenta igual.
34. **Servicio desactivado después de reservar:** el turno conserva su servicio; al marcar Asistió sin cambiarlo se liquida
    con ese servicio y su opción "suma para beneficios" de ese momento. Para "Asistió con otro servicio" solo se ofrecen los
    servicios activos (008).
35. **Turno a las 00:00 del día 1.º:** un turno que empieza a las 00:00 del 1/2 cuenta para febrero; uno que empieza a las
    23:59 del 31/1, para enero.
36. **Editar el tipo:** el formulario de edición no deja cambiar el tipo de un beneficio; para pasar de "n.º N del mes" a
    "n.º N", Colo apaga el beneficio y crea otro.
37. **Cumpleaños de una persona bloqueada:** no recibe el aviso. Si Colo la desbloquea mientras la ventana sigue abierta,
    el aviso sale en la revisión del día siguiente. Si el bloqueado es el titular, tampoco se avisa por sus personas a cargo.
38. **Visita vieja corregida:** Colo corrige a Asistió (dentro de las 48 h) un turno que ya tiene visitas posteriores
    marcadas: se liquida con las visitas previas a ese turno (RF-21) y no manda "Tu próximo corte…" (RF-33). Si se corrige
    a Faltó un turno cuyo aviso ya salió, el aviso no se retira.
39. **El cobro queda a la vista:** Colo marca Asistió el turno de "Ahora"; el turno pasa a Atendidos y el aviso "Cobrar
    $ X" sigue arriba aunque cambie de pestaña o la agenda se actualice; desaparece cuando Colo lo cierra o cambia de día.
    Si marca otro turno, el aviso es el de ese.
40. **Estimado sin horario y al reprogramar:** en Reservar el estimado aparece apenas hay persona, servicio y día elegidos.
    Al cambiar el horario de un turno ya reservado se calcula con el precio congelado del turno y el día nuevo (un cambio
    de mes puede cambiar el descuento estimado).
41. **Enlace de turno y WhatsApp:** muestran solo el precio base, aunque la persona tenga descuentos estimados (RF-40).

## Fuera de alcance

- Tope máximo de descuento acumulado distinto de la suma de 100 % (`analisis.md` §9): solo existe el piso lógico de RF-2 y
  RF-16.
- Porcentajes con decimales; descuentos por servicio, por día, por horario o por código; beneficios con fechas de
  vigencia; otros tipos de beneficio; cambiar el tipo de un beneficio existente.
- Recalcular turnos ya marcados al editar un beneficio o al corregir otra visita (RF-4, RF-22).
- Cargar a mano visitas anteriores a la app (S-18) y ajustar el contador de un cliente.
- Estimar el descuento "con otro servicio" mientras Colo elige el cambio de servicio al marcar (S-16).
- Mostrar descuentos en la página del enlace de turno y en el mensaje de WhatsApp (RF-40).
- Configurar desde Ajustes la hora del aviso de cumpleaños (fija en las 10:00, S-15).
- Estadísticas de beneficios y "clientes cerca de un beneficio" (spec de estadísticas, todavía sin número): esta spec deja
  los datos (RNF-9).
- Avisarle a Colo "hoy cumple tal cliente" y avisar al cliente cuando Colo cambia o apaga un beneficio.
- Verificar el cumpleaños (S-11), medio de pago y seña (010).
- Impedir o avisar que Colo marque fuera de orden (caso límite 12).

## Criterios de finalización

- Todos los RF con al menos un test automático en verde; casos límite 1 a 41 cubiertos (los de pantalla, con tests de
  componentes o e2e).
- e2e local: Colo ve los tres beneficios iniciales en Ajustes y ve el error de suma pasada de 100 %; marca Asistió el
  4.º corte del mes de un cliente de prueba (visitas anteriores cargadas con SQL) y ve "Cobrar $ 16.200", que sigue a la
  vista al cambiar de pestaña; el cliente de prueba ve su barra y el aviso del próximo corte; Colo corrige a Faltó y el
  progreso baja; con el cumpleaños dentro de la ventana, el cliente recibe el aviso y el resumen de Reservar muestra el
  descuento estimado sin haber elegido horario; la página del enlace de turno no muestra descuentos.
- Verificación en producción de lo que se puede ver sin cargar turnos pasados a mano (ver la tarea de despliegue): los
  beneficios iniciales en Ajustes, las barras en cero, el precio a cobrar al marcar un turno real y el cumpleaños con
  la fecha propia; dejando todo como estaba (beneficios restaurados a sus valores). El 4.º corte del mes se prueba
  en local (e2e), no en producción.
- Capturas a 360 px y 1440 px, en claro y oscuro: Ajustes → Beneficios, Inicio con beneficios, resumen de Reservar,
  "Ahora" con el estimado, el aviso "Cobrar", y la ficha con descuentos.
- El chequeo completo del proyecto (lint, tipos, tests y build) en verde; los cambios en la base los aplica el proceso de
  despliegue, nunca a mano, y los avisos de seguridad y rendimiento de la base no muestran hallazgos nuevos.

## Dudas abiertas

**Hay ocho decisiones sin responder.** Gonzalo no estaba disponible, así que se implementa bajo sus valores por defecto
(arriba, "Decisiones que necesita Gonzalo antes de mergear"); **la aprobación queda pendiente en el PR** y sin ella no se
mergea ni se despliega. Si una respuesta cambia, se ajusta la spec y después el plan, las tareas y el código afectado.

- [NECESITA ACLARACIÓN] S-1: ¿solo el 4.º corte del mes, o del 4.º en adelante? (por defecto: solo el 4.º)
- [NECESITA ACLARACIÓN] S-4: ¿la suma de los beneficios activos puede pasar de 100 %? (por defecto: no)
- [NECESITA ACLARACIÓN] S-7: ¿los clientes que carga Colo acumulan? (por defecto: sí)
- [NECESITA ACLARACIÓN] S-10: ¿el cumpleaños lleva barra? (por defecto: no, un estado)
- [NECESITA ACLARACIÓN] S-12: ¿los tres beneficios nacen activos? (por defecto: sí)
- [NECESITA ACLARACIÓN] S-15: ¿se avisa el cumpleaños a un bloqueado? (por defecto: no)
- [NECESITA ACLARACIÓN] S-18: ¿se cargan a mano las visitas anteriores a la app? (por defecto: no)
- [NECESITA ACLARACIÓN] S-20: ¿se cobra lo calculado al marcar o lo mostrado al reservar? (por defecto: lo calculado al marcar)
