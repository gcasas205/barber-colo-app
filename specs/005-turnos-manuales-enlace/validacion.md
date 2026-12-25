# Validación — Spec 005: Turnos manuales, enlace secreto y vinculación

Fecha: 2026-12-25 (rehecha después de la revisión independiente de ese día). Recorrido RF por RF contra los tests y el e2e
local. Falta T10 (producción): nada de lo de abajo se verificó todavía en el entorno real.

**Evidencia usada**
- `npm run check`: 727 tests unitarios y de componentes, más las corridas en UTC y Tokio, y el build.
- Integración contra la base local (como `app_server`): 100 tests, dos corridas seguidas.
- e2e local en un navegador real a 360 px: `manuales.py` 69, `avisos.py` 24, `login.py` 16, `turnos.py` 24, `a_cargo.py` 19,
  `ajustes.py` 26, `pestanas.py` 18 y `csp.py` 4, todos sin fallas.
- CI de GitHub (PR #30): lint/tipos/tests/build, base de datos con integración y los avisos de seguridad de Supabase
  (`db advisors --fail-on warn`) pasaron en la última corrida registrada (antes de la migración del 2026-12-25).
- Calidad: sin código duplicado; mutator al 100 % en los archivos nuevos de la 005 (en `use-cases.ts` quedan solo los 6
  equivalentes que ya había antes de la 005).

Los tests "en memoria" usan dobles de la base; los "de integración" corren contra Postgres real. Para cada RF se dice cuál
prueba qué.

| RF | Cómo se verifica | Resultado |
|---|---|---|
| RF-1 | `appointments/manual.test.ts` (`barberSlots`; sin anticipación mínima y sin ventana, pero no en el pasado), `slot-list.test.ts` (agrupa por franja); e2e | ✅ |
| RF-2 | `customers/manual.test.ts` (nombre sin tildes, celular, tope de 10, solo cuentas); integración (SQL: por nombre y celular, **excluye vinculados y dados de baja**, y con solo cuentas trae a la cuenta aunque haya 10 sin cuenta); e2e | ✅ |
| RF-3 | `customers/manual.test.ts`; integración; e2e | ✅ |
| RF-4 | `customers/manual.test.ts` (celular de un titular, y carrera con otro pedido); e2e | ✅ |
| RF-5 | `appointments/manual.test.ts`; integración (origen, evento de Colo, hash en la base); e2e | ✅ |
| RF-6 | Nada que advertir hasta la spec 008 (no existen bloqueos ni aprobación por faltas) | ⏸ depende de la 008 |
| RF-7 | `appointments/manual.test.ts` (caso 11); e2e | ✅ |
| RF-8 | `domain/link.test.ts` (el texto); e2e (`wa.me/549…` con el enlace, token después de `#`). **El texto lo aprobás vos: ver abajo** | ✅ técnico · ⏳ texto |
| RF-9 | `shareFor` (mismo enlace y texto; no si terminó o se canceló); e2e. Solo en los turnos que cargó Colo (ver spec) | ✅ |
| RF-10 | `appointments/manual.test.ts` (caso 12: titular y persona a cargo); integración (titular, **y persona a cargo con el celular y el nombre del titular**) | ✅ |
| RF-11 | `link.test.ts`, `LinkPage.test.tsx`, e2e | ✅ |
| RF-12 | `link.test.ts` (plazos de la 004, dos cambios, tercero no); `actions.test.ts`; integración (sin sesión); e2e | ✅ |
| RF-13 | No se ofrece confirmar desde el enlace (llega con la 006 y la 007) | ⏸ depende de la 006 y 007 |
| RF-14 | `link.test.ts` (casos 3, 5 y 15); e2e | ✅ |
| RF-15 | `link.test.ts` (caso 6: con 20 fallos no se busca ni un enlace bueno; pasada la ventana, sí); integración (`link_attempts` con hash de la IP); en el e2e se vio el bloqueo real | ✅ |
| RF-16 | `link.test.ts` e integración (Colo movió, Colo canceló, **y el aviso desaparece si el cliente lo cambia después**); e2e | ✅ |
| RF-17 | **En pausa** (2026-12-25): la invitación está oculta hasta que esté Google. El componente se sigue probando y el e2e comprueba que no se muestra | ⏸ oculto a propósito |
| RF-18 | `linking.test.ts`, integración y e2e (2026-12-25): la cuenta queda unida pero **pendiente**; el turno y el enlace siguen como estaban; Colo **aprueba** (turnos a la cuenta, enlace muerto) o **rechaza** (a la cuenta se le saca el celular); rechazo con la cuenta o el cliente dados de baja; con el celular tomado por otro | ✅ |
| RF-19 | `linking.test.ts`, `Vinculos.test.tsx`; e2e | ✅ |
| RF-20 | `linking.test.ts` e integración (todos los turnos se mueven, queda guardado cuáles); e2e | ✅ |
| RF-21 | `linking.test.ts` (caso 9); integración (dos vinculaciones a la vez: una sola) | ✅ |
| RF-22 | `use-cases.test.ts` e integración (la cuenta ve los dos turnos y **no puede reservar otro, por el límite**); e2e (dos tarjetas, "Tu otro turno") | ✅ |
| RF-22b | `linking.test.ts`; integración (devuelve los turnos con enlace nuevo; **`PHONE_TAKEN` real contra el índice único**); e2e | ✅ |
| RF-23 | Un test "solo Colo" en cada caso de uso. Las acciones de la hoja y de Clientes (`cargar-actions.ts`, `colo/actions.ts`) **no tienen tests propios**: dependen de los casos de uso y del e2e | ✅ casos de uso · ⚠️ acciones sin test |
| RF-24 | T3 (un invitado solo ve lo que sacó su dispositivo); integración (**el token de un turno abre y cancela solo ese turno, no el de otro cliente**); `actions.test.ts` | ✅ |
| RF-25 (campanita) | `avisos.test.ts`, `AvisosBell.test.tsx`, `getNewByDay` en `use-cases.test.ts`; e2e `avisos.py` | ✅ |
| RNF-1 | `link-token.test.ts` (token de 256 bits —un HMAC—, hash con pepper, nonces distintos; la aleatoriedad propia es el nonce de **128 bits**, que cumple el mínimo); `headers.test.ts` y `proxy.test.ts`; e2e (sin Referer, sin caché, sin indexar, CSP con nonce, sin cookies, el token no viaja). La búsqueda es por hash con índice único: no hay comparación de textos | ✅ |
| RNF-2 | La página no muestra celular ni historial; el token no está en ninguna dirección; la app no usa `console`. **No verificado en los logs reales de Vercel** | ✅ local · ⏳ producción |
| RNF-3 | Integración con `Promise.all` (carga y reserva a la vez; dos vinculaciones a la vez). **Más débiles de lo que sugiere el nombre**: no fuerzan la carrera, y pasarían igual si las transacciones se serializaran por casualidad; lo que garantiza el resultado es la restricción de la base | ✅ (con esa salvedad) |
| RNF-4 | Hora local: tests en UTC y Tokio. 360 px sin desborde; contraste medido con el navegador (textos ≥ 5,7:1; ver hallazgos); un solo botón rojo por pantalla (test) | ✅ parcial |

## Casos límite

| # | Verificación | Resultado |
|---|---|---|
| 1 | `customers/manual.test.ts` | ✅ |
| 2 | Integración (carga y reserva a la vez) | ✅ |
| 3 | `link.test.ts`; e2e | ✅ |
| 4 | `link.test.ts` (dos cambios, el tercero no; mismo enlace) | ✅ |
| 5 | `link.test.ts`; e2e (con RF-16: si Colo canceló, muestra el motivo) | ✅ |
| 6 | `link.test.ts`; integración | ✅ |
| 7 | `linking.test.ts`, integración y e2e (pendiente, aprobar y rechazar) | ✅ |
| 8 | `linking.test.ts` (con una persona a cargo); integración | ✅ |
| 9 | `linking.test.ts` | ✅ |
| 10 | T3 prueba que un invitado de **otro dispositivo** no ve el turno (002 RF-17). El enunciado del caso ("no puede usar el enlace de otro para ver sus datos") no tiene un test que combine sesión de invitado y enlace; lo cubre el hecho de que el enlace solo abre su turno (RF-24) y no usa sesión | ⚠️ indirecto |
| 11 | `appointments/manual.test.ts`; e2e | ✅ |
| 12 | `appointments/manual.test.ts`; integración | ✅ |
| 13 | `linking.test.ts`, `use-cases.test.ts`, integración, e2e | ✅ |
| 14 | `linking.test.ts`; integración; e2e | ✅ |
| 15 | `domain/link.test.ts` en las tres zonas (16:29 sirve, 16:30 no) | ✅ |

## Qué corrigió la revisión independiente (2026-12-25)

Siete agentes con siete skills revisaron la rama (los informes completos están en la conversación, no en el repositorio). Esta
validación decía cosas que no se sostenían; ya están corregidas arriba:
- Citaba un test de "un token no sirve para otro turno" **que no existía**; ahora existe (integración).
- Decía que el `PHONE_TAKEN` de desvincular estaba probado en integración **y no lo estaba**; ahora sí.
- Marcaba como probadas con la base cosas que solo se probaban en memoria (la búsqueda sin vinculados ni dados de baja, el
  celular del titular para una persona a cargo); ahora hay integración.
- "256 bits" y "comparación en tiempo constante" no eran precisos (ver RNF-1).
- El test de integración de RF-22 no comprobaba **por qué** no se podía reservar; ahora sí.
- La cifra de tests estaba desactualizada y no incluía la campanita ni `avisos.py`.

Defectos que encontró y que se corrigieron (con tests): la búsqueda de "Vincular con…" decía "no encontramos a nadie" si había 10
clientes sin cuenta con ese nombre; `/t` decía "Colo cambió tu turno" aunque el cliente lo hubiera movido después; `/t` decía "Hoy:"
en vez de "Tu turno ahora:"; un fallo de red en medio de una acción tiraba la pantalla entera; un aviso descartado de la campanita
podía reaparecer; cambiar el `#` en la misma pestaña de `/t` mostraba un turno y actuaba sobre otro; cerrar la hoja mientras se
cargaba un turno perdía el WhatsApp; a un cliente ya vinculado se le podía cargar un turno; `getNewByDay` contaba turnos de hoy ya
terminados; en modo oscuro lo elegido en la hoja casi no se distinguía; "Seguir" quedaba fuera de la pantalla en el paso 2; el foco
rojo sobre el azul del encabezado no se veía (2,1:1); botones de texto sangrados 20 px y varios objetivos táctiles menores a 52 px.
Y una decisión de seguridad: la vinculación automática por celular pasa a necesitar la aprobación de Colo (clarificación 17).

## Hallazgos que siguen abiertos

1. **Vocabulario partido**: el mismo cliente es "Sin cuenta" (agenda de turnos cargados por Colo y la hoja), "Invitado" (Clientes y
   los que reservaron solos) y "Con cuenta". Falta elegir una palabra (decisión de diseño tuya).
2. **La tarjeta del turno tiene dos íconos de WhatsApp** (el celular, que abre un chat vacío, y "Enviar por WhatsApp", que manda el
   enlace).
3. **"Seguir" de "Cliente nuevo" ya crea el cliente**: si Colo abandona después, queda un cliente sin turno en la lista.
4. **Las acciones de la hoja y de Clientes no tienen tests propios** (RF-23).
5. **Desvincular una vinculación ya aprobada por el sistema** sigue dando `PHONE_TAKEN` mientras la cuenta tenga ese celular (el
   celular es único): hay que pedirle a la cuenta que lo cambie primero. Lo explica el mensaje.
6. **Rendimiento a futuro**: `getNewByDay` lee 90 días de agenda cada vez que aparece una pantalla de Colo; hoy son milisegundos y
   crece con los años. Conviene una consulta que cuente por día.
7. `getActor` hace 4 consultas seguidas por pedido (spec 002, afecta a todas las pantallas).
8. Bordes de campos y botones secundarios con 1,4:1 de contraste (es del sistema de diseño entero, no de esta spec).

## No verificado

- **Producción:** nada. Falta T10: cargar `LINK_TOKEN_SECRET`, `LINK_HASH_PEPPER`, `APP_URL` (y confirmar `IP_HASH_PEPPER`) en Vercel,
  tu aprobación del deploy, aplicar la migración nueva y correr `manuales.py` contra la URL real.
- **`/t` con un enlace válido, en modo oscuro**, y las tarjetas de la agenda en oscuro (solo se midió por colores y se vieron
  capturas en claro). Lectores de pantalla, teclado y gestos táctiles reales.
- **WhatsApp real:** el e2e comprueba que se abre `wa.me` con el celular y el texto; no que el mensaje llegue.
- **Que un fallo de red tire la pantalla** (el agente de código lo dedujo de cómo funciona React 19): se arregló con un
  `try/catch` común, pero no lo reproduje cortando la red.
- **`booking.py` (spec 001)** falla de madrugada por depender de la hora del día; **`agenda_fresca.py`** necesita `psql`.

## Texto del WhatsApp (para que lo apruebes)

Con enlace (cliente sin cuenta):

> Hola Juan! Te anoté el turno con Colo: Corte, el jueves 3 de diciembre a las 16:00. Precio: $ 18.000.
> Desde acá lo podés ver, cambiar o cancelar: https://barber-colo.vercel.app/t#…

Para un titular (sin enlace):

> Hola Lucas! Te anoté el turno con Colo: Corte, el jueves 3 de diciembre a las 16:00. Precio: $ 18.000.
> Lo ves en la app.

Para una persona a cargo (se le escribe al titular):

> Hola Lucas! Te anoté el turno de Tomi con Colo: Corte, el jueves 3 de diciembre a las 16:00. Precio: $ 18.000.
> Lo ves en la app.

El precio sale "$ 18.000" (con espacio), como en el resto de la app.

## Veredicto

La spec se cumple **en local**. Pendiente de tu lado: aprobar el texto del WhatsApp, decidir el vocabulario ("Sin cuenta" /
"Invitado"), y T10. "Crear mi cuenta" y la franja "Modo de prueba" quedaron ocultos por decisión tuya (clarificación 14 y 15).
