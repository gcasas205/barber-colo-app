# Auditoría de diseño y UX — barber-colo (El Colo)

Fecha: 2026-12-30 (UTC). Rama `claude/awesome-darwin-v8fhlh` = `main` (HEAD `18a3bd5`). **Solo lectura: no se modificó ningún archivo del repo y no se hizo commit** (`git status` limpio al cerrar).

> `⚠️ DEGRADED: single-context (delegated read-only run)`

## 0. Método, supuestos y límites (leer primero)

**Cómo se hizo.** Skills `impeccable` (critique + audit) y `webapp-designer`. Corrí `impeccable context`: cargó `PRODUCT.md`, `DESIGN.md` y el brief `.impeccable/surfaces/src-app.md` (plataforma web, modo **Operate**).

- **Entrevista y decisiones reemplazadas por contexto derivado.** No hay a quién preguntar (ejecución delegada). *I am assuming*: el público es (a) clientes de un barbero, algunos de 60+, en celular y a veces con sol o con apuro; (b) Colo, entre corte y corte, con una mano. Esto sale de `PRODUCT.md`/`DESIGN.md`/`docs/analisis.md`. **Questions skipped: delegated run.**
- **Assessment A** (crítica de juicio) la hice yo, en este mismo contexto: no es un sub-agente aislado. **Assessment B** (`impeccable detect --json src/app src/ui`) también corrió acá, solo sobre fuentes; no lo corrí contra una URL.
- **No persistí nada** en `.impeccable/critique` (escribe en el repo).
- **Hallazgos de setup de Impeccable** (`CONTEXT_STALE`: sidecar `design.json` viejo, `buildPath` sin configurar, hook no instalado): solo informados, no reparados.

**Qué medí (y con qué certeza).**

| Medición | Cómo | Certeza |
|---|---|---|
| Contrastes de tokens | Fórmula WCAG 2.x: luminancia relativa con linealización sRGB; ratio = (L1+0,05)/(L2+0,05). Script `capturas-extra/contraste.py` | Alta (cálculo exacto sobre los hex de `globals.css`) |
| Contraste de texto renderizado | Escaneo del DOM con Playwright, 390 px, 20 combinaciones pantalla×tema | Alta para lo que se escaneó; no cubre texto sobre gradientes ni imágenes |
| Objetivos táctiles | `getBoundingClientRect` en Chromium (Playwright 1.63) a 320, 360 y 390 px | Alta |
| Desborde, CLS, foco, animaciones | Playwright (desborde y CLS), `getComputedStyle` (foco, animación) | Alta; CLS medido 1,5 s tras `load`, en local |
| Alturas de tarjeta en la agenda | `getBoundingClientRect` con datos sembrados (435 y 500 px) | Alta para ese dato; depende del contenido |

**Qué NO pude verificar** (vayan a mirarlo ustedes):
1. **iPhone real / Safari**: safe-area, `viewportFit` (hoy no es `cover`), `appearance` de selects, `window.open`. `MEMORY.md` ya dice que no se probó.
2. **Lector de pantalla real** (VoiceOver/TalkBack): solo revisé el árbol de accesibilidad por código y `aria-*`.
3. **Producción**: audité la app local (puerto 3100, base local con datos sembrados por mí).
4. **Push y notificaciones**: en este entorno no hay permiso, así que la tarjeta "Los avisos están bloqueados" y el banner "Los avisos automáticos están detenidos" son **artefactos del entorno local**. No los cuento como defectos, salvo la legibilidad de la tarjeta.
5. **`/t#token`** (enlace sin cuenta): lo leí en código (`t/LinkContent.tsx`) pero no lo capturé.
6. **Con `DEMO_ENABLED=false`** no rendericé el ingreso; lo concluyo leyendo `LoginForm.tsx`, `page.tsx` y `enterAsDemo` (ver P0-1).
7. **Duración real de la reserva** (RNF-12, ≤ 3 toques): lo cuento por inspección de pantalla, sin cronometrar. Los e2e existentes la cubren según `MEMORY.md`; no los corrí.

**Datos de prueba que sembré (solo base local, puerto 54332):** 2 clientes (Martín Gómez, Lucía Fernández) y 6 turnos en distintos estados (Ahora, sin marcar, sin confirmar, por aprobar, confirmado, atendido) para ver cada estado.

**Evidencia:** capturas base en `/tmp/claude-0/s/057358231432/scratchpad/capturas/` (`movil-390--NN-*.png`, `escritorio-1440--NN-*.png`, `capturas-py/*-360-dark.png`) y capturas extra en `/tmp/claude-0/s/057358231432/scratchpad/capturas-extra/` (`e-*.png`). Medidas en `medir1.json`, `medir2.json`, `detect.json`.

---

## 1. Resumen ejecutivo

### Veredicto
**La base está sólida y la identidad es propia; todavía no está lista para mostrar tal cual.** El texto pasa AA en claro y oscuro (0 fallas en 20 pantallas×tema escaneadas), no hay desborde horizontal a 320/360/390 px, el CLS es ~0, la voz rioplatense es consistente y los estados llevan ícono y palabra. Pero hay **1 problema que puede romper la primera impresión del sábado** (el ingreso, una vez apagada la demo) y **un grupo de defectos visibles en las dos pantallas que más se van a mirar** (Reservar y la Agenda de Colo).

Mi juicio (no es una medición): **~7/10 hoy, ~9/10 con los P0 y P1 de abajo** (la mayoría son cambios de pocas líneas). Esto es subjetivo; verificarlo con ojos humanos en un celular real.

### Las 5 cosas que más cambiarían la impresión
1. **El ingreso del sábado (P0).** Cuando se apague la demo (`DEMO_ENABLED=false`, decidido por el coordinador), el formulario de correo y contraseña **queda en pantalla pero no puede funcionar para nadie**: `enterAsDemo` devuelve `NOT_ALLOWED` siempre. Encima ese formulario lleva el único botón rojo, y Google (el camino real) queda como botón blanco secundario. Ver P0-1.
2. **La Agenda de Colo es larga y repite el turno "Ahora" (P1).** Cada tarjeta mide **435 px** (500 con decisiones), así que se ve ~1,5 turnos por pantalla. Además el turno "Ahora" aparece **dos veces** (arriba y otra vez en "Próximos"), cada una con sus botones de asistencia.
3. **Reservar tiene tres defectos juntos (P1).**
   - El botón rojo "Reservar" queda **8 px tapado por la barra inferior**.
   - La tira de días tiene celdas de **36 a 46 px** de ancho, y "Sin lugar" aparece también en días cerrados y en el día de hoy ya pasado el horario.
   - Hay un muro de **34 botones** por día ("34 libres" es lo mismo todos los días).
4. **Los controles casi no se ven (P0 de accesibilidad, un solo lugar para arreglarlo).** Borde de campos **1,39:1** (claro) y **1,35:1** (oscuro), exigido ≥ 3:1 (WCAG 1.4.11). Seleccionado en oscuro (pestañas, Segmented, Switch encendido): esmalte sobre chapa **1,27:1**.
5. **La fidelización (spec 009) es la oportunidad de mostrar identidad, pero la pieza base, `Tally`, es casi invisible en oscuro** (1,27:1 hechos, 1,13:1 vacíos). Arreglar `Tally` antes de usarlo (sección 7). Las listas blancas de placas son hoy lo más genérico de la app; los casilleros del prototipo son lo más "de El Colo".

### P0 y P1 en una línea
Ver la lista completa y agrupada en la sección 8.

---

## 2. Lo que está bien resuelto (para no romperlo)

- **Contraste de texto**: todos los pares de tokens pasan AA en claro y oscuro (tabla 4.1). El blanco sobre poste da 6,26:1 (claro) y 5,35:1 (oscuro).
- **Estados**: `StatusMark` usa color + ícono + palabra; `role="alert"`/`role="status"` bien usados; `FormAlert`/`FieldError` accesibles.
- **Teclado y lector**: `aria-label` en días y horarios ("10:00, elegir este horario"), `aria-pressed`, patrón de pestañas con flechas, Inicio y Fin en `AgendaDay`; la campana (`Bell.tsx`) devuelve el foco, cierra con Esc y tiene el contador en el `aria-label`.
- **Movimiento**: `.poste` y el popover respetan `prefers-reduced-motion`; no hay animaciones decorativas sueltas. **Safe-area**: contemplada con un piso de 20 px.
- **Sin desborde horizontal** en ninguna pantalla a 320/360/390 px (`medir1.json`).
- **Copy**: voseo consistente, mensajes que distinguen "no hay conexión" de "no hay resultados".
- **Jerarquía en la tarjeta del cliente** ("Tu próximo turno"): cifra grande en Archivo, chip de estado, una frase de contexto, acciones.
- **Confirmaciones destructivas** en panel `alerta` con botones esmalte/secundario, no rojo (correcto).
- **Detector de Impeccable**: **0 anti-patrones absolutos**. 89 hallazgos, todos *advisory* (sección 4.5).

---

## 3. Crítica por pantalla

Formato: **qué se ve → por qué importa → arreglo**. Prioridad entre corchetes.

### 3.1 Ingreso (`src/app/page.tsx`, `ingresar/*`) — capturas `movil-390--01-ingreso.png`
- **[P0-1] Formulario muerto con demo apagada.** `LoginForm.tsx` pinta el formulario de correo y contraseña sin condición; solo el bloque "Modo de prueba" depende de `showDemoUsers` (`page.tsx:42`). Con `DEMO_ENABLED=false`, `signInWithPassword` termina siempre en `CREDENTIALS` (`actions.ts:29` → `use-cases.ts:165`). El comentario de la acción lo dice: "solo cuentas de prueba mientras no haya Google". *Por qué importa*: es la primera pantalla que va a ver el cliente del barbero, con un botón rojo que no puede entrar. *Arreglo*: ocultar el formulario y el separador "o con correo y contraseña" cuando `!DEMO_ENABLED`. **Esto cae en `ingresar/*` y `page.tsx`, que otro agente está tocando (demo): que lo haga ese mismo agente.**
- **[P1] Jerarquía invertida.** Google es el camino de los clientes (D-12: el invitado **no suma descuentos**), pero hoy es un botón blanco más chico en visión que el rojo "Ingresar". *Arreglo*: Google arriba, ancho completo, 56 px (blanco con borde y logo; las pautas de marca de Google no permiten recolorearlo, el comentario de `Button.tsx` ya dice "A VERIFICAR"); "Entrar como invitado" como `esmalte`, **sin rojo** en esta pantalla (la regla es "un solo rojo como máximo", no "obligatorio"). *I am assuming* que no conviene empujar al invitado con el botón más llamativo, porque pierde la fidelización.
- **[P2] Aviso de invitado en ámbar** (`GuestForm.tsx:15`): es información, no un estado de un registro. *Arreglo*: `bg-esmalte-100` con ícono `Info` y texto `text-tinta`, y decir qué pierde: "Como invitado no sumás descuentos. Con Google, sí."
- **[P2] H1 "Reservá tu turno" en el ingreso**: la acción real es entrar. *Arreglo*: "Entrá para reservar tu turno" o mantener el H1 y que el subtítulo diga qué hacer primero.
- Logo link 44×44 y "Mostrar contraseña" 44×44: ver tabla 4.2.

### 3.2 Inicio del cliente `/turnos` — `movil-390--05`, `e-cliente2-turnos-full.png`
- **Bien resuelto**: placa de esmalte con "Mié 30 · 21:37" en cifra display, chip "Sin confirmar" (ícono + palabra), una frase accionable, y acciones jerarquizadas.
- **[P2] Dos botones blancos de peso parecido** ("Voy igual" con aro, "Cambiar horario" sin aro) en la placa de esmalte: bordes incoherentes y la acción principal del estado no se distingue. *Arreglo*: "Voy igual" como único botón lleno (blanco) y "Cambiar horario" como `texto` con ícono, o ambos con el mismo trato de borde.
- **[P2] Estado vacío pelado** (`InicioClient.tsx`): "No tenés turnos reservados." + CTA rojo. *Arreglo*: una línea de contexto ("Tu último corte fue hace N semanas" si hay historial) y, desde la 009, la sección "Tus beneficios" debajo.
- **[P2] `RESERVAR` duplica `buttonClass("principal")`** (`InicioClient.tsx:38`): una variante de 56 px/18 px escrita a mano. Mover a `Button` como `size="lg"`. *(Otro agente toca este archivo: hacerlo después.)*
- **[P2] La tarjeta "Los avisos están bloqueados"** (≈190 px, 6 líneas) empuja el contenido. En producción solo aparece si el permiso está denegado; no verifiqué el estado `default` (¿hay botón "Activar avisos"?). Verificar.

### 3.3 Reservar `/reservar` — `e-reservar-viewport-elegido.png`, `movil-390--03/04`
- **[P1] Botón "Reservar" tapado por la barra inferior.** `ReservarClient.tsx:263`: el resumen es `sticky bottom-[calc(64px+env(safe-area-inset-bottom))]` pero la barra mide **84 px** (64 + 20 de piso de safe-area, `AppFrame.tsx:74`). Medido a 390×844: botón y=716–768, barra desde y=760 → **8 px del botón de 52 px quedan debajo**; el resumen se extiende 20 px detrás de la barra. En la captura el borde inferior del botón se ve cortado y el aire de 12 px desapareció. *Por qué importa*: es el botón de la demo. Sigue siendo tocable (44 de 52 px visibles), por eso no lo marco P0. *Arreglo*: `bottom-[calc(64px+max(env(safe-area-inset-bottom),20px))]` o, mejor, una variable `--alto-barra` definida una vez (ver B6).
- **[P1] Tira de días** (`BookingView.tsx:153-167`): `grid grid-cols-7`; celdas medidas **46 px (390), 41,7 px (360), 36 px (320)** de ancho × 109 de alto; las etiquetas "34 libres" y "Sin lugar" se parten en dos líneas. *Problemas*:
  1. Muy por debajo de los 52 px de la casa. (WCAG 2.5.8 AA pide 24 px, así que **no es una falla AA**; sí es la regla de `DESIGN.md`.)
  2. `DESIGN.md` promete días de 78 px y barra de ocupación; el código no lo hace (deriva docs/código).
  3. "Sin lugar" (`full = d.count === 0`, línea 157) se muestra también para **hoy después del cierre** (Mié 30) y para **un día cerrado** (Dom 3), no solo para un día lleno. En la captura: Mié 30 y Dom 3 dicen "Sin lugar" sin estar llenos. El dato `DayCount` solo trae `{date, count, inWindow}`, así que no distingue.
  4. "34 libres" son horarios de inicio de 15 min, igual para todos los días: no ayuda a decidir.
  5. Los días pasados de la semana (Lun 28, Mar 29) ocupan 2 de 7 celdas con "—".
  *Arreglo*: tira que **empieza hoy**, desplazable (`flex gap-2 overflow-x-auto snap-x`), celdas `min-w-[72px] min-h-[76px]`, solo `Jue` + `31`; segunda línea solo si no hay horarios: **"Sin turnos"** (verdadero en los tres casos, cabe en 72 px a 13 px). Sacar "N libres". Las flechas de semana pasan a 52×52 o se eliminan.
- **[P1] Muro de horarios**: 34 botones por día (≈12 filas de 52 px + 8 de separación ≈ 700 px de scroll, esto es aproximado). *Cálculo de los 34*: franjas 10–13 y 14–20 con paso de 15 min y Corte de 30 min → (3 h × 4 − 1) + (6 h × 4 − 1) = 11 + 23 = 34. **Asumo** que ese es el horario actual (`MEMORY.md` dice que las franjas son provisorias). *Arreglo* (P2, es decisión de producto): pestañas "Mañana | Tarde" y/o un atajo "Primer horario libre: jue 31 · 10:00 → Reservar" (ayuda a cumplir RNF-12, ≤ 3 toques).
- **[P2] Dos tipografías de cifras mezcladas**: los botones de horario usan `.cifra` (Archivo, cero común) y los títulos ("De 10:00 a 13:00", "10:15 a 10:45") Atkinson (cero tachado). Se ve en una misma pantalla.
- **[P2] "Reservar" dos veces** en pantalla (pestaña activa de la barra y botón rojo): confunde levemente.
- **Bien**: un solo botón rojo, resumen fijo con precio y "para vos", seleccionado con relleno esmalte.

### 3.4 Mi perfil `/perfil`
- **[P2] Título repetido**: chapa superior "MI PERFIL" + H1 "Mi perfil" (igual en Avisos: "AVISOS"/"Avisos"). *Arreglo*: H1 `sr-only` o un H1 útil ("Tus datos").
- **[P2] Placeholder de campos más claro que el texto** en la captura; Chrome por defecto da #757575 sobre blanco = 4,61:1 (pasa), pero no hay `::placeholder` definido en `Field.tsx`: depende del navegador. Definir `placeholder:text-tinta-suave` (7,73:1 sobre chapa).
- Cumpleaños ya existe (columnas `birth_day`/`birth_month` en la migración `20261121200000_customers.sql`): la 009 solo necesita enlazar a ese campo.

### 3.5 Avisos y campana
- **Bien**: `Bell` 52×52, ventana flotante con los últimos 8, foco devuelto, Esc. `AvisosList` marca "Sin leer" con una barra esmalte a la izquierda.
- **[P2] Esa barra lateral** (`shadow-[inset_4px_0_0_…]`) es un patrón que la *craft floor* de Impeccable pide **no** usar ("a bar down one side of a rounded box"). El detector no lo marcó (limitación de la herramienta; lo marco por lectura). *Arreglo*: punto de 10 px en esmalte + palabra "Nuevo", o fondo `bg-esmalte-100`.

### 3.6 Agenda de Colo `/colo` — `e-colo-hoy-full.png`, `e-colo-hoy-dark-full.png`, `e-colo-cargar-full.png`
- **[P1] El turno "Ahora" aparece dos veces.** `AgendaDay.tsx:88` saca `now` y lo pinta en su sección; `AgendaDay.tsx:93` (`shown = turnos.filter(t => t.tab === tab)`) no lo excluye, así que vuelve a salir en "Próximos". Medido: 6 controles que contienen "Asistió" para 3 tarjetas (el mismo turno 20:42 tiene "Asistió/No vino" arriba y otra vez abajo con "Mover/Cancelar"). *Por qué importa*: Colo no sabe cuál tocar, y la regla de `spec 008` es "un solo botón rojo": hoy solo uno es rojo, pero hay dos copias del mismo turno. La spec dice "lo destaca arriba" (RF-25): **la lectura ambigua es mía; verificar con Gonzalo si la repetición es intencional**. *Arreglo*: `const shown = turnos.filter(t => t.tab === tab && t.id !== now?.id)`.
- **[P1] Tarjeta demasiado alta y con demasiadas capas.** Medido: **435 px** (con Mover/Cancelar) y **500 px** (con bloque de decisión); con 64 px de cabecera y 84 de barra quedan ~696 px útiles → **~1,4 a 1,6 tarjetas por pantalla** (cálculo: 696 / 435 ≈ 1,6; 696 / 500 ≈ 1,4). Cada tarjeta apila hasta ~11 elementos: hora, nombre, chips (Nuevo/Sin cuenta/Confirmado), "Cargado por Colo", "A cargo de", servicio·precio, "Sin avisos", teléfono, "Ver ficha", bloque de acciones, "Mover/Cancelar". *Arreglo*:
  ```
  20:42  Martín Gómez              ✓ Confirmado
  a 21:12  Corte · $ 13.500 · −25 %
           Tel 11 5555-0101 · Ver ficha
  [ ✓ Asistió ] [ ✕ No vino ]  Asistió con otro servicio
  Mover · Cancelar
  ```
  Teléfono y "Ver ficha" en una sola fila (hoy 129×44 y 95×44, dos filas); "Sin avisos" solo cuando es la excepción; "Mover/Cancelar" en fila con las otras acciones secundarias. Objetivo ~340 px por tarjeta (**esto es aproximado, verificar**).
- **[P1] "Ahora" no tiene el "cartel" prometido.** `DESIGN.md` y el brief dicen que "Ahora" lleva el poste animado; el código usa un aro estático de 3 px en poste (`AgendaDay.tsx:188`) y una pastilla roja de 8×20 px junto al título. Funciona, pero es una chapa de esmalte con `PoleBand` como en el prototipo (`prototipo/barbero/page.tsx`) la que le daría el momento de identidad. P2 si se decide que alcanza lo actual.
- **[P1] Ámbar usado como "atención" genérica** (regla "Las tres pinturas"): bloqueos del día (`AgendaDay.tsx:109`), aro y chip "Nuevo" (`:188`, `:198`), paneles "Turnos nuevos en otros días" y "Turnos sin marcar" (`AgendaScreen.tsx:165,183`), error inline en `AttendanceActions.tsx:66` (un **error** pintado de ámbar en vez de `alerta`), aviso de invitado. El ámbar debería hablar solo cuando el dato **es** un estado de espera (Sin confirmar, Por aprobar). *Arreglo*: avisos informativos y "Nuevo" en `bg-esmalte-100` + `Info`/`Sparkles` (esmalte = estructura/selección); errores en `alerta`; ámbar solo para estados de turno y "avisos detenidos" (acción requerida).
- **[P1] Controles <52 px**: teléfono 129×44 y "Ver ficha" 95×44 (`min-h-[44px]`), "Cerrar" 44×44.
- **[P2] La pestaña se llama "Próximos" pero contiene turnos pasados sin marcar** (17:52 con "Asistió/No vino"). *Arreglo*: "Pendientes" o "Por atender".
- **[P2] "Volver a hoy"** agrega un hueco vertical grande (`gap-7` + 44 px).
- **Bien**: un solo rojo ("Asistió" en el turno en curso), Mantener/Liberar y Aprobar/Rechazar en esmalte/secundario, explicación del bloque ("No confirmó. ¿Lo mantenés o liberás el horario?"), pestañas con número, tema oscuro legible.

### 3.7 Cargar turno (`colo/LoadTurno.tsx`) — `e-colo-cargar-full.png`
- Se abre arriba de la agenda y desplaza todo. Paso 1 con búsqueda y "Cliente nuevo": claro. **[P2]** el campo "Buscar cliente" sin placeholder visible y con borde 1,39:1 (ver P0-2). Con la 009 hay que mostrar el descuento estimado en el resumen final (sección 7).
- *No leí `LoadTurno.tsx` completo (478 líneas); revisé encabezado y captura.*

### 3.8 Clientes `/colo/clientes` y ficha — `movil-390--11/12`
- **[P1 para producción, P2 para la demo]** Sin búsqueda ni filtro; lista paginada de 50 ("Ver más"). Ya existe `searchCustomersAction` (usada en Cargar turno): reutilizarla arriba de la lista. *Verificar con cuántos clientes reales arranca Colo.*
- Tarjeta de ~200 px para nombre+teléfono con dos enlaces ("Ver ficha", "Poner sobrenombre"): **[P2]** una fila con nombre, teléfono y chevron; el sobrenombre pasa a la ficha.
- Ficha (`CustomerFileView.tsx`): conducta, contadores, bloquear, historial. **[P2]** el chip de "Conducta" es una tercera implementación de chip (además de `StatusMark` y `StatusChip`). Falta la sección de beneficios (009).

### 3.9 Ajustes `/colo/ajustes` — `movil-390--13`
- ~13 pantallas de largo a 390 px; Horarios repite "Abre/Cierra" en 7 días × franjas. **[P2]** compactar cada franja en una fila `10:00 – 13:00` con las dos entradas de hora; secciones plegables (`<details>`) o sub-rutas.
- **[P2]** chips de ancla de 44 px de alto y casillas "copiar a otros días" de 44 px; h2 de 22 px (en el resto 20; en `AvisosCard` 19).
- `SaveBar` (botones esmalte, deshabilitado hasta que hay cambios): buen patrón; reutilizar en "Beneficios".

### 3.10 Marco: barra, riel y cabecera
- **[P1] El poste animado vive en el riel de escritorio en todas las pantallas** (`AppFrame.tsx:56`: `<div aria-hidden className="poste h-2 …">`). Medido: `poste-gira 1.6s infinite`. `DESIGN.md`: "poste solo en carga, confirmación y Ahora". Movimiento permanente en la visión periférica, y le quita valor a los lugares donde sí debe estar.
- **[P1] Foco rojo sobre esmalte**: `outline-poste` sobre cabecera/barra esmalte da **2,12:1** (claro) y **2,48:1** (oscuro), por debajo de 3:1 (1.4.11). Medido en el logo ("El Colo, inicio": outline 3 px rgb(184,38,47)) y en "Entrar con Google"/"Mostrar contraseña". `Bell` ya usa `outline-sobre-esmalte` (12,13:1): unificar.
- **[P1] Alternador de tema 68×36** (`ThemeControl.tsx:43`) en todas las pantallas; logo-enlace 40×40 (44×44 en el ingreso).
- **[P1] Barra inferior de 84 px** cuando `DESIGN.md` dice 64 (y la 004c lo repite). Es decisión consciente (piso de 20 px por `viewportFit` sin `cover`), pero hay que **documentarla o declarar una variable** y usarla en todo lo anclado abajo.
- **[P2]** `DemoBanner` (`:9`): `#1d1300` sobre `espera #8a5a00` = **3,09:1** (falla). Hoy oculto por la bandera `SHOW_DEMO_BANNER`; arreglar si vuelve a mostrarse.
- **[P2]** `error.tsx`: "No pudimos cargar los horarios" para **cualquier** error (también en Ajustes, Agenda). Copy genérico: "Algo salió mal. Probá de nuevo." + "Probar de nuevo" + "Ir al inicio".

### 3.11 Enlace `/t#token` (sin cuenta)
- Leído en código, no capturado. Estados bien cubiertos (cargando, inválido, error, cancelado, abierto) con `BrandLoader`. **[P2]** el estado "inválido" usa la misma `Plate` blanca que "error": para quien recibe el enlace por WhatsApp, un ícono (`LinkIcon`/`Ban`) y un único botón "Escribirle a Colo" más grande ayudaría. No lo verifiqué renderizado.

---

## 4. Audit técnico

### 4.1 Contrastes (calculados; certeza alta)

Fórmula: luminancia relativa L = 0,2126·R + 0,7152·G + 0,0722·B (con cada canal sRGB linealizado); ratio = (L_claro + 0,05)/(L_oscuro + 0,05). Umbrales: texto 4,5:1 (3:1 si es grande); componentes y límites de controles 3:1 (WCAG 1.4.11).

**Texto — todos pasan**

| Par | Claro | Oscuro |
|---|---|---|
| tinta / porcelana | 14,44 | 16,54 |
| tinta / chapa | 15,81 | 14,86 |
| tinta-suave / porcelana | 7,06 | 8,77 |
| tinta-suave / chapa | 7,73 | 7,88 |
| tinta-suave / esmalte-100 | 6,46 | — |
| sobre-esmalte / esmalte | 12,13 | 12,13 |
| sobre-esmalte-suave / esmalte | 7,57 | 7,57 |
| sobre-esmalte-suave / esmalte-700 | 5,73 | — |
| blanco / poste | 6,26 (hover 8,47) | 5,35 (hover 6,60) |
| ok / ok-fondo | 5,55 | 7,54 |
| espera / espera-fondo | 5,24 | 7,96 |
| alerta / alerta-fondo | 5,11 | 5,78 |
| neutro / neutro-fondo | 5,10 | 7,27 |
| ok / chapa | 6,48 | — |
| espera / chapa | 5,93 | — |
| alerta / chapa | 6,26 | — |

**No texto — fallan (< 3:1)**

| Elemento | Dónde | Claro | Oscuro | Veredicto |
|---|---|---|---|---|
| Borde de campo `--linea` sobre chapa | `Field.tsx:6` (todos los inputs/selects) | **1,39** | **1,35** | ✗ 1.4.11 |
| `--linea` sobre porcelana | límites de placas | 1,27 | 1,50 | decorativo (exento) |
| Switch apagado, casillero vacío (esmalte-100 sobre chapa) | `Field.tsx:80`, `Tally.tsx` | **1,20** | **1,13** | ✗ |
| Foco `poste` sobre esmalte (cabecera, barra) | `ThemeControl.tsx:43`, `SectionNav.tsx:54`, `AppFrame.tsx:39,51,64` | **2,12** | **2,48** | ✗ 1.4.11 |
| **Seleccionado en oscuro**: esmalte sobre chapa | `Segmented`, pestañas de `AgendaDay`, Switch encendido | (13,29 ✓) | **1,27** (1,41 sobre porcelana) | ✗ |
| `DemoBanner` texto | `DemoBanner.tsx:9` | **3,09** | — | ✗ (oculto) |
| Pista de progreso `#c9d3e6` sobre chapa | propuesta 009 | 1,51 | — | necesita borde |

**Pasan** (no texto): esmalte/porcelana 12,13 (claro); poste/porcelana 5,71; poste/chapa 6,26 (claro) y 3,50/3,15 (oscuro).
Placeholder por defecto de Chrome #757575/blanco = 4,61 (pasa; depende del navegador). Borde del botón de Google #747775/blanco = 4,53 (pasa).

**Valores que propongo** (todos calculados):

| Token nuevo | Valor | Contraste |
|---|---|---|
| `--borde-control` claro | `#6f7b90` | 4,28 sobre chapa; 3,90 sobre porcelana |
| `--borde-control` oscuro | `#7083a3` | 4,38 sobre chapa oscura; 4,87 sobre porcelana oscura |
| Anillo de seleccionado en oscuro | `#b9c4da` (ya es `sobre-esmalte-suave`) | 9,59 sobre chapa oscura |
| Relleno de progreso claro | `esmalte` `#1d2f52` | 13,29 sobre chapa |
| Relleno de progreso oscuro | `#8aa4dc` | 6,75 sobre chapa oscura; 5,00 sobre pista `#26344f` |
| Pista de progreso claro | `#c9d3e6` **con** borde `--borde-control` 2 px | borde 4,28; relleno vs pista 6,68 con `#2a4170` |

Escaneo del DOM (`medir2.json`): **0 textos fallan** en 20 combinaciones (ingreso, turnos, reservar, perfil, avisos, colo, clientes, ajustes, claro y oscuro). Los pares renderizados más bajos: "Ingresar" 6,26 (claro) y 5,35 (oscuro), chips de estado 5,24–5,55. Es decir, el problema de contraste **no está en el texto sino en los límites y estados de los controles**.

### 4.2 Objetivos táctiles (medidos con Playwright)

Regla de la casa: **52 px**. WCAG 2.5.8 (AA): 24 px mínimo. Las alturas de 44–48 cumplen AA pero no la casa. *Memoria mía, verificar:* Apple y Material recomiendan 44 y 48 px.

| Elemento | Medida | Dónde | Casa (52) | WCAG AA (24) |
|---|---|---|---|---|
| Alternador de tema | **68×36** | todas las pantallas (`ThemeControl.tsx:43`) | ✗ | ✓ |
| Logo-enlace de cabecera | 40×40 (44×44 en ingreso) | `AppFrame.tsx`, login | ✗ | ✓ |
| Mostrar contraseña | 44×44 | `LoginForm.tsx` | ✗ | ✓ |
| Semana anterior/siguiente | 48×48 | `BookingView.tsx:122,125` | ✗ | ✓ |
| **Celdas de día** | **46×109 (390), 41,7×109 (360), 36×109 (320)** | `BookingView.tsx:153` | ✗ | ✓ |
| Cerrar (tarjeta de avisos) | 44×44 | `AvisosCard.tsx` | ✗ | ✓ |
| Teléfono / Ver ficha en la agenda | 129×44 / 95×44 | `AgendaDay.tsx` | ✗ | ✓ |
| Chips de ancla y casillas "copiar día" (Ajustes) | alto 44 | `ajustes/*` | ✗ | ✓ |
| Campana, flechas de día, "Cargar turno", botones de acción, "Reservar" | 52 | — | ✓ | ✓ |

### 4.3 Foco y teclado
- Orden de Tab en el ingreso (medido): logo → tema → Google → correo → contraseña → mostrar contraseña → Ingresar. Lógico. El anillo es de 3 px con offset 2–3 px, bien salvo sobre esmalte (4.1).
- **Inconsistencia**: `Bell` usa `outline-sobre-esmalte`; el resto de elementos sobre esmalte usan `outline-poste`.
- No encontré enlace "Saltar al contenido" (`grep` de "Saltar"/"skip" en `src/`). **P2**: con riel + barra + cabecera, un usuario de teclado atraviesa varios elementos antes del contenido. Verificar.

### 4.4 Movimiento, desborde, CLS, tipografía
- `prefers-reduced-motion`: `.poste` y el popover lo respetan (`globals.css`); `ThemeControl` y `BrandLoader` también.
- **CLS**: `/turnos` 0, `/reservar` 0, `/perfil` 0,016, `/colo` 0, `/colo/clientes` 0, `/colo/ajustes` 0 (medido en Chromium local, 1,5 s; es un buen resultado, **esto es aproximado: verificar en un celular con 4G**).
- **Desborde horizontal**: ninguno a 320/360/390 px.
- **Fuentes**: Archivo (`.cifra`, letras de chapa) y Atkinson Hyperlegible Next (cero tachado). Mezcla de ceros visible en Reservar (3.3). Detalle de `Archivo` variable: `font-stretch` 62–125 % disponible.
- Detector: ver 4.5.

### 4.5 Detector de Impeccable (Assessment B)
`impeccable detect --json src/app src/ui` → **89 hallazgos, todos `advisory`, ninguno absoluto**.

| Regla | N | Detalle |
|---|---|---|
| `design-system-font-size` | 87 | tamaños fuera de la rampa de `DESIGN.md`: 18 px ×27, 16 px ×12, 22 px ×11, 19 px ×10, 13 px ×10, 21 px ×5, 24 px ×5, 34 px ×3, 26 px ×2, 12 px ×2 |
| `design-system-radius` | 1 | `globals.css:171` `border-radius: 6px` fuera de la escala |
| `design-system-color` | 1 | `layout.tsx:18` `#0b1220`: es `porcelana` oscuro usado en `themeColor`; **falso positivo** (documentarlo en `DESIGN.md`) |

*Lectura*: no son errores, es **deriva del sistema**. La rampa documentada es 40/34/28/20/17/14 (+21–26 para cifras y 13 para días). En la práctica la app usa además 18 (botón principal grande, `ConfirmBox`), 16, 19 y 22. *Recomendación*: ampliar la rampa de `DESIGN.md` con pasos con nombre (`botón-lg 18`, `subtítulo 22`, etc.) en lugar de reescribir 87 sitios. *Regla "Body nunca por debajo de 15 px"*: hay 13 px en etiquetas de la barra y en "N libres"; las etiquetas están permitidas a 14 px: dejar 14 como piso.

### 4.6 Deriva entre `DESIGN.md` y el código (verificar cuál manda)
| `DESIGN.md` dice | El código hace |
|---|---|
| Barra inferior 64 px | 84 px (piso de safe-area de 20 px) |
| Días de 78 px con barra de ocupación | 7 columnas de 36–46 px, texto "N libres" |
| "Ahora" con poste animado | aro estático de poste de 3 px |
| Poste solo en carga/confirmación/Ahora | poste animado permanente en el riel |
| Beneficios con casilleros (Tally) | no hay beneficios en producción todavía; `Tally` casi invisible en oscuro |
| Estados solo cuando el dato es estado | ámbar para avisos informativos (3.6) |

---

## 5. Heurísticas, personas y carga cognitiva

**Heurísticas de Nielsen (0–4; es mi juicio, no una medición)**

| # | Heurística | Nota | Por qué |
|---|---|---|---|
| 1 | Visibilidad del estado | 3 | `StatusMark`, `useLinkStatus`, avisos; falta feedback del botón tapado en Reservar |
| 2 | Lenguaje del mundo real | 3 | voseo y vocabulario del oficio; "Sin lugar" engaña |
| 3 | Control y libertad | 3 | confirmaciones, Mover, corrección 48 h |
| 4 | Consistencia | **2** | 3 chips, variantes de botón a mano, 44/48/52 mezclados, ámbar para todo, deriva con `DESIGN.md` |
| 5 | Prevención de errores | 3 | confirmaciones; faltan topes en descuentos (009) |
| 6 | Reconocer antes que recordar | 3 | pestañas con número, etiquetas visibles |
| 7 | Flexibilidad y eficiencia | **2** | agenda de 1,5 turnos por pantalla; Clientes sin búsqueda; Ajustes largo |
| 8 | Diseño estético y minimalista | **2** | tarjetas de turno con ~11 capas; tira de días con ruido |
| 9 | Recuperación de errores | 3 | `attempt` y "No hay conexión"; `error.tsx` genérico |
| 10 | Ayuda y documentación | **2** | tarjeta de permisos larga; estados vacíos pelados |
| | **Total** | **26/40** | "bueno con huecos concretos" |

**Personas.**
- **Colo, entre cortes (una mano, apuro):** gana con el único botón rojo y la campana de 52 px; pierde con tarjetas de 435–500 px, el turno repetido y los enlaces de 44 px.
- **Cliente de 60+:** gana con texto de 17 px, Atkinson y cifras grandes; pierde con campos de borde 1,39:1 y la tira de días de 36–46 px.
- **Sam (teclado / baja visión / lector):** pierde con el foco rojo sobre esmalte (2,12:1) y el seleccionado en oscuro (1,27:1).
- **Casey (móvil, 4G, distraída):** gana con CLS ~0 y respuesta inmediata; pierde con el botón "Reservar" cortado y la lista de 34 horarios.

**Carga cognitiva.** Agenda: ~11 elementos por tarjeta (el límite de memoria de trabajo recomendado ronda 4±1 grupos: *memoria mía, verificar*). Reservar: 34 opciones visibles a la vez (+ 7 días + 3 servicios). Ambas violan "decisiones por pantalla ≤ ~5".

**Identidad (¿se siente de El Colo?).** **Sí en el marco**: porcelana/esmalte/poste, letras de chapa y cifras en Archivo, logo. **Genérico en el contenido**: las listas son placas blancas con anillo de 1 px, como en cualquier app; el prototipo prometía casilleros y poste en "Ahora", y eso aún no llegó. El detector no halló ningún patrón-cliché (sin degradados en texto, sin tarjetas hero-metric, sin eyebrows).

---

## 6. Flujos críticos

**A. Cliente con cuenta: reservar (RNF-12 "≤ 3 toques desde la pantalla principal")**
1. `/turnos` → toca **Reservar** (barra o botón) → 1.
2. `/reservar` con servicio y primer día con horarios preseleccionados → toca un horario → 2.
3. Toca **Reservar** (hoy 8 px tapado) → 3. Redirige a Inicio con el turno.
→ **3 toques si el día y servicio preseleccionados sirven** (por inspección, sin cronometrar). *Fricción*: la tira de días (celdas chicas, "Sin lugar" engañoso) y el muro de 34 horarios si hay que cambiar de día.

**B. Invitado**: 1 toque para entrar, pero **pide nombre y celular al reservar** (typing) y no suma descuentos (D-12). Hoy el aviso es ámbar y poco claro (3.1). Con demo apagada el invitado es el único camino sin Google: tiene que decir qué pierde.

**C. Ver y cancelar/confirmar un turno**: la placa de esmalte resuelve bien los tres estados (`confirmed`, `unconfirmed`, `booked`). Cancelar abre un panel `alerta` con esmalte/secundario (bien). *Fricción*: botones del estado "sin confirmar" de peso parecido (3.2).

**D. Colo: agenda → Asistió / No vino → ficha → Ajustes**: Asistió es 1 toque desde "Ahora" (bien) pero el turno aparece repetido y la lista requiere mucho scroll. "Asistió con otro servicio" (enlace) es correcto para P-17. La ficha es clara, falta el desglose de descuentos. Ajustes: largo pero guiado por anclas.

---

## 7. Propuesta de diseño — Fidelización (spec 009)

Reglas del análisis que fijan el contenido: RN-18 (4.º corte del mes, **[10 %]**), RN-19 (corte n.º **[10]**, **[15 %]**), cumpleaños P-15 (**[15 %]** la semana del cumpleaños, ±3 días, una vez por año), RN-20 (solo Corte y Completo suman), RN-21 (los descuentos se **suman**, sin tope por ahora), RN-22 (Colo carga porcentajes y condiciones), RN-23 y RF-32 (barra de progreso por beneficio), RN-06b (el precio base se congela al reservar; los descuentos se calculan al marcar Asistió; antes se muestran como **estimados**), RF-30 (aviso + suma de descuentos y precio final en el turno). Los corchetes en el análisis indican valores provisorios y configurables.

### 7.1 Componente reutilizable `BenefitProgress` (`src/ui/BenefitProgress.tsx`)

Reusa `Tally` (casilleros, 3 px de radio; el `DESIGN.md` ya lo reserva para beneficios) y los tokens existentes. **Antes hay que arreglar `Tally`** (A5):
- Casillero **16 px de alto** (hoy 12) y vacío con borde `--borde-control` de 2 px (hoy esmalte-100 con aro de 1 px de `--linea`: 1,2:1 y 1,13:1 en oscuro).
- Relleno con token `--progreso` (claro: `esmalte` 13,29:1; oscuro: `#8aa4dc` 6,75:1).
- Prop `label` para el texto alternativo completo (hoy dice solo "3 de 4").
- Para totales > 12 casilleros: barra continua con el mismo relleno y pista.

```
Tus beneficios                                      ← h2 20 px (no en letras de chapa)
┌────────────────────────────────────────────────┐
│ 4.º corte del mes · 10 % off            3 de 4 │  título bold  ·  cifra Archivo
│ ■■■ ┃ ■■■ ┃ ■■■ ┃ □□□                           │  Tally: 3 hechos + 1 casillero "premio"
│ ✓ Aplica en tu próximo corte                   │  chip ok (estado): ícono + palabra
├────────────────────────────────────────────────┤
│ Corte n.º 10 · 15 % off                7 de 10 │
│ ■■ ■■ ■■ ■■ ■■ ■■ ■■ □□ □□ □□                  │
│ Te faltan 3 cortes.                            │  15 px, tinta-suave
├────────────────────────────────────────────────┤
│ 🎁 Cumpleaños · 15 % off                        │  ícono Gift en esmalte (no en poste)
│ Cargá tu cumpleaños en Mi perfil →             │  enlace de 52 px
└────────────────────────────────────────────────┘
```

**Estados.** Todos con ícono y palabra; el color nunca va solo:
| Estado | Cuándo | Qué se ve |
|---|---|---|
| `progress` | faltan ≥ 2 | casilleros + "Te faltan N cortes." |
| `next` ("ya lo tenés") | falta 1 | chip **ok** `✓ Aplica en tu próximo corte` + "Se aplica solo al reservar" |
| `used` | completó el ciclo | chip neutro "Ya lo usaste" + "Vuelve a empezar el 1 de febrero" (solo el mensual, RN-18) |
| `birthday-active` | semana del cumpleaños | chip ok "Esta semana tenés 15 % off · hasta el sáb 2" |
| `birthday-missing` | sin día y mes cargados | `Gift` + "Cargá tu cumpleaños" (enlaza al campo de `/perfil`) |
| `off` | Colo desactivó la regla | no se muestra (RF-33) |
| vacío total | cliente nuevo, 0 visitas | casilleros vacíos + "Con tu primer corte empezás a sumar." |
| ninguna regla activa | todo desactivado | se oculta la sección; no mostrar una caja vacía |
| invitado | sin cuenta | una línea: "Los invitados no suman beneficios. Creá tu cuenta con Google para empezar." (D-12) |

*Nota de semántica (cálculo)*: "3 de 4 cortes este mes" significa 3 cortes hechos; el **4.º** es el que lleva el descuento. Por eso a 3/4 el estado es `next`. A 4/4 el descuento ya se aplicó este mes → `used`. Para el corte n.º 10: a 9/10 → `next`; tras el 10.º el contador vuelve a 0 (RN-19).

**Accesibilidad (texto alternativo de la barra).**
- `role="img"` con `aria-label` completo, no solo "3 de 4": *"4.º corte del mes: 3 de 4 cortes hechos. Tu próximo corte tiene 10 % de descuento."* El mismo texto tiene que estar **visible** al lado (cifra y frase), para no depender del `aria-label`.
- Uso `role="img"` y no `progressbar`/`meter`: es una foto del estado, no una tarea en curso, y el soporte de `meter` en lectores es desparejo (*esto es de memoria, verificar*).
- Modo de contraste forzado: `forced-colors:border forced-colors:border-[CanvasText]` en los casilleros, hechos con `forced-colors:bg-[Highlight]`.
- Movimiento: cuando Colo marca Asistió y el cliente vuelve a abrir, **un único** relleno de 300 ms del casillero nuevo (ease-out), apagado con `prefers-reduced-motion`. Es el "momento" de la pantalla: P2.
- Anti-patrones a evitar (craft floor de Impeccable): sin "número gigante + etiqueta" (hero-metric), sin anillos de progreso, sin barra lateral de color en la tarjeta.

**Dónde va.** Inicio del cliente (`/turnos`), debajo de la placa del turno (en escritorio, columna derecha, como dice `DESIGN.md`). En `/perfil` una línea de resumen enlaza a Inicio. En la ficha de Colo, la misma pieza en modo compacto.

### 7.2 Resumen en Reservar y Cargar turno (RF-08, RF-30)
El resumen fijo (`ReservarClient`) ya está apretado (140 px y cubierto por la barra): **una sola línea** de descuento, no el desglose.
```
Corte · Sáb 2 de enero, 10:30 a 11:00 · para vos
$ 16.200     10 % off por tu 4.º corte · base $ 18.000     [Estimado]
[ Reservar ]
```
Cálculo del ejemplo: $ 18.000 × (1 − 0,10) = $ 16.200 (exacto con los porcentajes provisorios). "Estimado" va con ícono y palabra porque RN-06b: se confirma al marcar Asistió. Arreglar primero el offset del resumen (C1), si no el botón queda aún más tapado.

### 7.3 Desglose de descuentos en la agenda de Colo y en la ficha
Pieza `PriceBreakdown` (`src/ui/PriceBreakdown.tsx`): una `<dl>` con `grid grid-cols-[1fr_auto] gap-y-1`, valores en `.cifra`.
```
Precio base                          $ 18.000
4.º corte del mes (10 %)            − $ 1.800
Cumpleaños (15 %)                   − $ 2.700
───────────────────────────────────────────── (border-t-2 border-linea)
Precio final · 25 % de descuento     $ 13.500   ← 21 px Archivo
```
Cálculo: 10 % + 15 % = 25 % (RN-21: se suman); $ 18.000 × 0,25 = $ 4.500; $ 18.000 − $ 4.500 = $ 13.500. Exacto, dado que se usan centavos enteros (RNF-08: $ 1.800 = 180.000 centavos × 10 %, sin redondeo).
- **En la tarjeta del turno**: línea colapsada `Corte · $ 13.500 · −25 %` + "Ver detalle" (52 px) que expande el `dl` (~90 px más, **aproximado**). En "Ahora": `Cobrar $ 13.500 · 25 % off` visible siempre, porque es la cifra que Colo necesita en la mano.
- **Antes de Asistió**: chip neutro "Estimado" (ícono reloj). **Después**: se muestra el precio final guardado y el chip desaparece (la ficha conserva el histórico, RF-33).
- **En la ficha**: sección "Beneficios" con `BenefitProgress` compacto + en el historial `Corte · $ 13.500 (−25 %)` con el desglose expandible.
- **Sin descuentos**: no mostrar el desglose (solo `Corte · $ 18.000`).

### 7.4 Ajustes de Colo → sección "Beneficios"
Una placa por regla, con `Switch` y los campos de 52 px de `Field.tsx`, más `SaveBar` (ya existe).
```
Beneficios
Los cambios valen desde ahora. Los turnos ya terminados no cambian.

┌ 4.º corte del mes ─────────────────── [● Activo] ┐
│ Descuento     [ 10 ] %                           │  entrada numérica, inputMode="numeric", 1–100
│ En el corte n.º [ 4 ]                            │  2–10
│ Ejemplo: Corte $ 18.000 → $ 16.200               │  calculado en vivo
├ Corte n.º N ───────────────────────── [● Activo] ┤
│ Descuento [15] %    Cada [10] cortes             │
├ Cumpleaños ────────────────────────── [● Activo] ┤
│ Descuento [15] %    Días antes/después [3]       │
└──────────────────────────────────────────────────┘
Aplican a: Corte y Completo (se cambia en Servicios).
Si coinciden los tres en un mismo corte: 10 % + 15 % + 15 % = 40 % → $ 10.800 en un Corte.
```
- **Pensar esto antes de construir** (hay un supuesto débil): RN-21 dice "sin tope por ahora". Con las tres reglas activas en sus valores por defecto, un corte puede llegar a **40 %** (10 + 15 + 15; el cálculo está arriba). Un tipeo de `100` en cualquier campo regala un corte. La interfaz **debe mostrar el peor caso combinado** (la última línea) y yo recomendaría un validador (por ejemplo, avisar sobre 50 % combinado). Es una decisión de negocio de Colo: la UI no puede decidirla, pero sí hacerla visible.
- Al desactivar un beneficio: texto bajo el switch "Los clientes dejan de verlo; los turnos terminados no cambian." (RF-33).
- Auditoría: ya existe `app.settings_changes`; que "Beneficios" escriba ahí como las otras secciones.
- Esto exige migraciones de esquema (porcentajes configurables, cumpleaños, descuento guardado en el turno): `AGENTS.md` pide preguntar y el coordinador ya respondió que sí (PR sin mergear).

---

## 8. Lista de arreglos priorizada y repartida

**Convenciones.** P0 = rompe la demo o es una falla de accesibilidad grave. P1 = se nota en la demo. P2 = pulido. Los grupos A–D tocan archivos **disjuntos**, salvo lo marcado.

> **Orden recomendado.** (1) **A primero** (tokens y `src/ui/*`; B, C y D los consumen). (2) **B, C y D en paralelo** después de A. (3) Lo marcado **⏭ después de otros agentes** va cuando terminen los que hoy tocan: errores de red/`attempt` en Ajustes, `AgendaDay`, `AttendanceActions`, `InicioClient`, `ReservarClient`, `Dependents`, y el ingreso con demo (`ingresar/*`, `page.tsx`).

### Grupo A — tokens, `globals.css` y `src/ui/*` (transversal; va primero)
| Id | Prio | Arreglo | Archivos |
|---|---|---|---|
| A1 | **P0** | Token `--borde-control` (claro `#6f7b90`, oscuro `#7083a3`) y usarlo en el borde de `TextInput`/`Select`/`Textarea` (`shadow-[inset_0_0_0_2px_var(--borde-control)]`), en el Switch apagado, en `Segmented` y en la casilla vacía de `Tally`. `--linea` queda para divisores. | `globals.css`, `ui/Field.tsx:6,80`, `ui/Segmented.tsx` |
| A2 | **P0** | Seleccionado en oscuro: extraer la constante `SELECTED` de `BookingView` a `ui/selected.ts` (`bg-esmalte text-sobre-esmalte dark:ring-2 dark:ring-sobre-esmalte-suave`) y usarla en `Segmented`, Switch encendido y las pestañas (las pestañas de `AgendaDay` se aplican en D). | `ui/Segmented.tsx`, `ui/Field.tsx` (Switch), `ui/selected.ts` |
| A3 | P1 | Utilidad de foco sobre esmalte (`outline-sobre-esmalte`, 12,13:1) y documentarla; B la aplica. | `globals.css` |
| A4 | P1 | Variable `--alto-barra: calc(64px + max(env(safe-area-inset-bottom), 20px))` definida una vez; B (padding del contenido) y C (sticky de Reservar) la consumen. | `globals.css` |
| A5 | P1 | `Tally`: 16 px de alto, relleno `--progreso`, vacío con borde, prop `label`, barra continua para > 12, `forced-colors`. | `ui/Tally.tsx` (+ test) |
| A6 | P1 | **Crear** `BenefitProgress` y `PriceBreakdown` (sección 7) con sus tests de componente. | `ui/BenefitProgress.tsx`, `ui/PriceBreakdown.tsx` |
| A7 | P2 | Unificar chips: una primitiva `Chip` con tonos (ok/espera/alerta/neutro/esmalte); `StatusMark` la usa. (C y D adoptan `StatusChip` y el chip de "Conducta" después.) | `ui/StatusMark.tsx`, `ui/Chip.tsx` |
| A8 | P2 | `Button`: variante `size="lg"` (56 px/18 px) para reemplazar `RESERVAR`; `placeholder:text-tinta-suave` en `Field`. | `ui/Button.tsx`, `ui/Field.tsx` |
| A9 | P2 | Ampliar la rampa de tipografía de `DESIGN.md` con los pasos reales (18, 22, etc.), documentar `#0b1220` y el radio de 6 px; reconciliar la deriva de 4.6. | `DESIGN.md` |

### Grupo B — ingreso y marco
| Id | Prio | Arreglo | Archivos |
|---|---|---|---|
| **B1** | **P0** | **⏭ después/ con el agente del ingreso y la demo.** Ocultar correo/contraseña y el separador cuando `!DEMO_ENABLED`; Google arriba y principal en visión (blanco con borde, 56 px), invitado como `esmalte` sin rojo y con la frase "Como invitado no sumás descuentos. Con Google, sí."; aviso en `bg-esmalte-100` + `Info`. | `ingresar/LoginForm.tsx`, `ingresar/GuestForm.tsx`, `page.tsx` |
| B2 | P1 | Quitar el poste animado del riel (`AppFrame.tsx:56`) o dejar una barra `bg-poste` quieta de 8 px. | `_sesion/AppFrame.tsx` |
| B3 | P1 | Foco sobre esmalte: `outline-poste` → `outline-sobre-esmalte` (A3) en logo, nav del riel, `SectionNav`, `ThemeControl`. | `_sesion/AppFrame.tsx:39,51,64`, `_sesion/SectionNav.tsx:54`, `_tema/ThemeControl.tsx:43` |
| B4 | P1 | Zona táctil de 52 px sin agrandar lo visible: `ThemeControl` con `before:absolute before:-inset-y-2 before:inset-x-0` (visible 68×36, zona 68×52); logo-enlace con `-m-1.5 p-1.5`. | `_tema/ThemeControl.tsx`, `_sesion/AppFrame.tsx` |
| B5 | P1 | Usar `--alto-barra` (A4) en el padding inferior del contenido y la barra; documentar en `DESIGN.md` que la barra mide 64 + safe-area. | `_sesion/AppFrame.tsx` |
| B6 | P2 | `error.tsx` genérico: "Algo salió mal. Probá de nuevo." con "Probar de nuevo" e "Ir al inicio"; saltar al contenido; `DemoBanner` con `bg-espera-fondo text-tinta` si se reactiva. | `app/error.tsx`, `_sesion/DemoBanner.tsx`, `_sesion/AppFrame.tsx` |
| B7 | P2 | Título repetido (chapa + H1) en Perfil y Avisos: H1 `sr-only` o un H1 útil. | `perfil/page.tsx`, `avisos/page.tsx` |

### Grupo C — pantallas del cliente (`turnos`, `reservar`, `perfil`, `avisos`, `t`, `_reservar/*`)
| Id | Prio | Arreglo | Archivos |
|---|---|---|---|
| C1 | P1 | **⏭ después del agente de errores de red.** Sticky del resumen: `bottom-[var(--alto-barra)]` (o `calc(64px+max(env(safe-area-inset-bottom),20px))` si A4 no llegó). | `reservar/ReservarClient.tsx:263` |
| C2 | P1 | Tira de días: empieza hoy, desplazable, celdas ≥ 72×76 px, segunda línea solo si no hay horarios ("Sin turnos"), sin "N libres". Actualizar `BookingView.test.tsx`; se usa también en `t/LinkContent.tsx` (reprogramar). Si se quiere distinguir cerrado/lleno/pasado, ampliar `DayCount` en `modules/schedule` (decisión de dominio: preguntar). | `_reservar/BookingView.tsx:153-167` |
| C3 | P1 | Resumen de Reservar con precio, descuento estimado y precio final (1 línea) cuando exista la 009 (7.2). | `reservar/ReservarClient.tsx` |
| C4 | P1 | Sección "Tus beneficios" en Inicio con `BenefitProgress` (7.1); estados vacío, invitado y cumpleaños. | `turnos/page.tsx`, `turnos/InicioClient.tsx` ⏭ |
| C5 | P2 | "Voy igual" como único botón lleno; unificar bordes; estado vacío con contexto; `RESERVAR` → `Button size="lg"` (A8). | `turnos/InicioClient.tsx` ⏭ |
| C6 | P2 | Mañana/Tarde y atajo "Primer horario libre" (decisión de producto, ayuda a RNF-12); mezclar ceros: usar Atkinson para títulos de horario o `.cifra` también en los títulos de franja. | `_reservar/BookingView.tsx` |
| C7 | P2 | `AvisosList`: reemplazar la barra lateral de "Sin leer" por punto + palabra "Nuevo". | `avisos/AvisosList.tsx` |
| C8 | P2 | Tarjeta "Los avisos están bloqueados": más corta (3 líneas) y botón "Activar avisos" si el permiso está en `default` (verificar el estado). | `avisos/AvisosCard.tsx` |

### Grupo D — pantallas de Colo (`colo/*`, `colo/clientes`, `colo/ajustes`)
| Id | Prio | Arreglo | Archivos |
|---|---|---|---|
| D1 | P1 | **⏭ después del agente de errores de red.** Excluir el turno "Ahora" de la lista: `shown = turnos.filter(t => t.tab === tab && t.id !== now?.id)` (confirmar con Gonzalo que la repetición no es intencional). | `colo/AgendaDay.tsx:93` |
| D2 | P1 | **⏭ después del agente de errores de red.** Compactar la tarjeta de turno (7.3): teléfono + "Ver ficha" en una fila de 52 px, "Sin avisos" solo si es la excepción, objetivo ~340 px; enlaces de 44 → 52 px. | `colo/AgendaDay.tsx`, `AttendanceActions.tsx` |
| D3 | P1 | Ámbar → esmalte para avisos informativos y "Nuevo" (`AgendaDay.tsx:109,188,198`, `AgendaScreen.tsx:165,183`); errores inline en `alerta` (`AttendanceActions.tsx:66`). | `colo/AgendaDay.tsx`, `AgendaScreen.tsx`, `AttendanceActions.tsx` ⏭ |
| D4 | P1 | Pestañas de la agenda: aplicar A2 (anillo en oscuro) y subir a 52 px; renombrar "Próximos" → "Por atender". | `colo/AgendaDay.tsx` ⏭ |
| D5 | P1 | Desglose de descuentos en la tarjeta (colapsado/expandido, "Estimado") y "Cobrar $ X" en "Ahora" (7.3); sección "Beneficios" en la ficha. | `colo/AgendaDay.tsx` ⏭, `colo/clientes/CustomerFileView.tsx` |
| D6 | P1 | Ajustes → sección "Beneficios" (7.4) con peor caso combinado visible. | `colo/ajustes/BenefitsSection.tsx` (nuevo), `colo/ajustes/page.tsx` ⏭ |
| D7 | P1* | Búsqueda en Clientes (`searchCustomersAction`). *P1 para producción, P2 para la demo.* | `colo/clientes/*` |
| D8 | P2 | "Ahora" como chapa de esmalte con `PoleBand` (el cartel prometido) en lugar del aro de poste; "Volver a hoy" sin hueco. | `colo/AgendaDay.tsx` ⏭ |
| D9 | P2 | Ajustes: franjas en una fila, secciones plegables, h2 de 20 px, chips de ancla y casillas de 52 px. | `colo/ajustes/*` ⏭ |
| D10 | P2 | Tarjeta de cliente de una fila; el chip de "Conducta" pasa a `Chip` (A7). | `colo/CustomerCard.tsx`, `colo/clientes/CustomerFileView.tsx` |

### Conflictos y dependencias a vigilar
- **B1 y todo `ingresar/*`/`page.tsx`**: el agente que apaga la demo ya está ahí; que haga B1 en el mismo cambio.
- **Marcados ⏭**: `AgendaDay`, `AttendanceActions`, `Ajustes/*`, `InicioClient`, `ReservarClient`, `Dependents`: si no, habrá conflictos de merge.
- **A antes que B/C/D**: A1, A2, A3, A4 y A5 son prerrequisitos. D2 y C4 dependen de A6.
- **Se necesita migración** para la 009 (D5, D6, C3, C4): `AGENTS.md` exige preguntar antes y el coordinador ya autorizó el PR sin mergear.

---

## 9. Qué no encontré o no pude confirmar
- No hallé en `src/` una tarjeta o botón "Activar avisos" para el permiso en `default` (solo la tarjeta de "bloqueados"): **verificar**.
- No hallé un enlace "Saltar al contenido": **verificar**.
- No confirmé si el turno "Ahora" repetido es intencional (RF-25 ambiguo).
- No verifiqué producción, iPhone real, VoiceOver/TalkBack ni la reserva completa de punta a punta en esta pasada.
- No leí en profundidad: `Linking.tsx`, `Dependents.tsx`, las secciones `Blocks/Services/Booking/Notices` de Ajustes, `ui/brand/*` (solo `Badge` y `BrandLoader`), `LoadTurno.tsx` (parcial) y `docs/diseno/04-interfaz.md` (solo `grep`).
- Nielsen y los "7/10 → 9/10" son mi juicio; no hay muestra de usuarios.

---

## 10. Entorno

Dejé la app local detenida al terminar. El repo no tiene cambios (`git status` limpio). Scripts y capturas están en `/tmp/claude-0/s/057358231432/scratchpad/capturas-extra/`.
