# Validación — Spec 005: Turnos manuales, enlace secreto y vinculación

Fecha: 2026-12-25. Recorrido RF por RF contra los tests y el e2e local. Falta T10 (producción): nada de lo de abajo
se verificó todavía en el entorno real.

**Evidencia usada**
- `npm run check`: 673 tests unitarios y de componentes, más las corridas en UTC y Tokio, y el build.
- Integración contra la base local (como `app_server`): 91 tests, dos corridas seguidas.
- e2e local en un navegador real a 360 px: `tests/e2e/manuales.py` (63 comprobaciones). Sin regresiones en `login.py` (16),
  `turnos.py` (24), `a_cargo.py` (19), `ajustes.py` (26), `pestanas.py` (18) y `csp.py` (4).
- Calidad: sin código duplicado; CRAP < 10 en los módulos; mutator al 100 % en todos los archivos nuevos de la 005
  (en `use-cases.ts` quedan solo los 6 equivalentes que ya había antes de la 005).

| RF | Cómo se verifica | Resultado |
|---|---|---|
| RF-1 | `appointments/manual.test.ts` (`barberSlots`: libres del día, sin anticipación mínima; ocupados y servicios largos); e2e (hoja de 3 pasos, horarios libres) | ✅ |
| RF-2 | `customers/manual.test.ts` (nombre sin tildes, parte del celular, hasta 10, titulares, personas a cargo y sin cuenta); integración (SQL); e2e (lo encuentra, con el tipo en palabras) | ✅ |
| RF-3 | `customers/manual.test.ts` (crea cliente sin cuenta, de prueba si Colo lo es, errores por campo); integración; e2e | ✅ |
| RF-4 | `customers/manual.test.ts` (celular de un titular: devuelve ese; carrera con otro pedido); e2e ("Ese celular ya es de…") | ✅ |
| RF-5 | `appointments/manual.test.ts` (origen Colo, precio congelado, evento de Colo, enlace solo sin cuenta); integración (hash en la base); e2e | ✅ |
| RF-6 | Nada que advertir hasta la spec 008 (bloqueos y aprobación por faltas; no existen todavía) | ⏸ depende de la 008 |
| RF-7 | `appointments/manual.test.ts` (caso 11); e2e ("ya tiene un turno" y "Ver ese turno") | ✅ |
| RF-8 | `domain/link.test.ts` (texto con día, hora, servicio, precio y enlace); e2e (`wa.me/549…` con el enlace, token después de `#`). **El texto lo aprobás vos (clarificación 6): ver abajo** | ✅ técnico · ⏳ texto |
| RF-9 | `shareFor` (mismo enlace y texto; no sirve si el turno terminó o se canceló); e2e (reenvía desde la agenda y se abre WhatsApp) | ✅ |
| RF-10 | `appointments/manual.test.ts` (caso 12: titular y persona a cargo, sin enlace, al celular del titular nombrándola); integración | ✅ |
| RF-11 | `link.test.ts`, `LinkPage.test.tsx` (nombre de pila, sin celular); e2e (la página y que no hay celular en el texto) | ✅ |
| RF-12 | `link.test.ts` (plazos de la 004, dos cambios, tercero no); `actions.test.ts`; integración (sin sesión: evento sin usuario); e2e (cambia y cancela; el enlace sigue o deja de servir) | ✅ |
| RF-13 | No se ofrece confirmar desde el enlace (llega con la 006 y la 007) | ⏸ depende de la 006 y 007 |
| RF-14 | `link.test.ts` (casos 3, 5 y 15: inventado, de nadie, cancelado, terminado, vinculado: la misma respuesta); e2e (enlace inventado y `/t` sin nada, sin datos) | ✅ |
| RF-15 | `link.test.ts` (caso 6: 20 fallos en 10 min bloquean aunque el enlace sea bueno; pasada la ventana, sirve); integración (`link_attempts` con hash de la IP); en el e2e se vio el bloqueo real | ✅ |
| RF-16 | `link.test.ts` e integración (Colo movió: dos horas y motivo; Colo canceló: motivo, sin poder cambiarlo); e2e | ✅ (con el cambio del 2026-12-02) |
| RF-17 | **En pausa** por decisión del 2026-12-25: la invitación está oculta hasta que esté Google. El componente se sigue probando (`LinkPage.test.tsx`) y el e2e comprueba que no se muestra | ⏸ oculto a propósito |
| RF-18 | `linking.test.ts` y integración (caso 7: se vincula sola con sus turnos, con aviso); e2e (la cuenta cambia su celular, Colo ve el aviso, el enlace deja de servir, el aviso se cierra al verlo) | ✅ |
| RF-19 | `linking.test.ts`, `Vinculos.test.tsx`; e2e (busca titulares y personas a cargo, explica qué va a pasar, vincula) | ✅ |
| RF-20 | `linking.test.ts` e integración (se mueven todos los turnos, quedan guardados cuáles); e2e (el turno se ve en la app de la cuenta) | ✅ |
| RF-21 | `linking.test.ts` (caso 9: vinculado, consigo mismo, con otro sin cuenta, dado de baja, que no existe); integración (dos vinculaciones a la vez: una sola) | ✅ |
| RF-22 | `linking.test.ts` (caso 13); `use-cases.test.ts` e integración (la cuenta ve los dos turnos; no puede reservar otro); e2e (dos tarjetas, "Tu otro turno", sin "Reservar turno") | ✅ (ver hallazgo 1) |
| RF-22b | `linking.test.ts` e integración (casos 14: vuelve con sus turnos y enlace nuevo; el viejo no vuelve; `PHONE_TAKEN`); e2e (desvincula, y con el celular tomado no deja y dice por qué) | ✅ |
| RF-23 | Un test "solo Colo" en cada caso de uso (cargar, buscar, crear cliente, reenviar, vincular, desvincular, avisos, listar vinculados) y en las acciones | ✅ |
| RF-24 | T3: un invitado solo ve y maneja lo que sacó su dispositivo (caso 10); `actions.test.ts` y `link.test.ts` (un token solo abre su turno) | ✅ |
| RNF-1 | `link-token.test.ts` (256 bits, hash con pepper, nonces distintos); `headers.test.ts` y `proxy.test.ts`; e2e (sin Referer, sin caché, sin indexar, CSP con nonce, sin cookies, el token no viaja en ninguna dirección ni `Referer`) | ✅ |
| RNF-2 | La página no muestra celular ni historial (tests y e2e). El token no está en ninguna dirección y la app no usa `console` en ningún lado. **No verificado en los logs reales de Vercel** | ✅ local · ⏳ producción |
| RNF-3 | Integración: Colo carga y un cliente reserva el mismo horario a la vez (caso 2); dos vinculaciones del mismo cliente a la vez | ✅ |
| RNF-4 | Hora local: tests en UTC y Tokio (`check`). 360 px: sin desborde, capturas revisadas. Un solo botón rojo por pantalla (test). Ver "No verificado" abajo | ✅ parcial |

## Casos límite

| # | Verificación | Resultado |
|---|---|---|
| 1 | `customers/manual.test.ts` | ✅ |
| 2 | Integración (carga y reserva a la vez) | ✅ |
| 3 | `link.test.ts`; e2e | ✅ |
| 4 | `link.test.ts` (dos cambios, el tercero no; mismo enlace) | ✅ |
| 5 | `link.test.ts`; e2e | ✅ |
| 6 | `link.test.ts`; integración | ✅ |
| 7 | `linking.test.ts`; integración; e2e (con el cambio de RF-18: se vincula sola) | ✅ |
| 8 | `linking.test.ts` (con una persona a cargo); integración | ✅ |
| 9 | `linking.test.ts` | ✅ |
| 10 | Tests de la T3 | ✅ |
| 11 | `appointments/manual.test.ts`; e2e | ✅ |
| 12 | `appointments/manual.test.ts`; integración | ✅ |
| 13 | `linking.test.ts`, `use-cases.test.ts`, integración, e2e | ✅ |
| 14 | `linking.test.ts`; integración; e2e | ✅ |
| 15 | `domain/link.test.ts` en las tres zonas (16:29 sirve, 16:30 no) | ✅ |

## Hallazgos durante la validación

1. **RF-22 no se cumplía** (encontrado al validar, corregido). La clarificación 4 dice que al vincular, si el cliente queda
   con dos turnos futuros, "ve los dos en su app y puede cancelar uno". Pero `getMyAppointments` traía un solo turno por
   persona: la cuenta habría visto solo el primero. El e2e de la T6/T9 no lo detectó porque la cuenta de prueba tenía un
   único turno. Ahora trae todos, Inicio los dibuja con "Tu otro turno" y hay tests, integración y e2e.
2. **Regresión en Clientes** (encontrada por `login.py`, corregida). Al reescribir la lista guardé las tarjetas en un
   estado propio y guardar un sobrenombre dejó de actualizarse. Los tests de componentes no lo podían ver (renderizan una
   vez). Ahora la primera tanda es lo que manda el servidor.
3. **Dos huecos de tests míos**, cerrados: no había test de que un cliente no pueda cancelar un turno inexistente o ya
   cancelado (lo reescribí en la T3), ni de que la agenda mire las marcas de "visto" desde ayer (mi arreglo del CI).
4. **Desvincular a quien se vinculó solo al registrarse casi siempre da `PHONE_TAKEN`**: la cuenta tiene ese celular por
   definición, y el celular es único. Para deshacerlo, la cuenta tiene que cambiarlo primero. Es lo que dice el plan
   (RF-22b) y el mensaje se lo explica a Colo; pero conviene que lo sepas, porque "Desvincular" en el aviso no va a andar
   hasta entonces.
5. **El e2e consume 5 de los 20 fallos permitidos** por conexión (a propósito: usa enlaces inválidos). Dos corridas
   seguidas están bien; cinco no. Está en el README de e2e.

## No verificado

- **Producción:** nada. Falta T10: cargar `LINK_TOKEN_SECRET`, `LINK_HASH_PEPPER` y `APP_URL` en Vercel, tu aprobación del
  deploy y correr `manuales.py` contra la URL real.
- **Modo oscuro** de las pantallas nuevas: se usan los mismos colores del tema, pero solo revisé capturas en claro.
- **Lector de pantalla, teclado y contraste AA:** no los medí con herramienta ni a mano. Hay `role="status"`/`alert`,
  etiquetas y foco visible, y la hoja es un `<dialog>` nativo, pero no es una verificación de accesibilidad.
- **WhatsApp real:** el e2e comprueba que se abre `wa.me` con el celular y el texto; no que el mensaje llegue.
- **`booking.py` (spec 001)** falla hoy por una razón ajena a la 005: espera que, pasados 40 minutos, cambie el primer
  horario de hoy, y a las 4 de la mañana (el local abre a las 10) no cambia. Depende de la hora a la que se corre.
  **`agenda_fresca.py`** necesita `psql`, que no está en esta Mac.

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

Ojo con el precio: sale "$ 18.000" (con espacio), como en el resto de la app; el plan lo mostraba como "$18.000".

## Veredicto

La spec se cumple **en local**. Quedan pendientes de tu lado: aprobar el texto del WhatsApp, y T10. ("Crear mi cuenta" y la franja "Modo de prueba" quedaron ocultos por decisión tuya, ver clarificación 14 y 15.)
