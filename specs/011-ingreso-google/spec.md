# Spec 011 — Ingreso con Google

Estado: aprobada (2026-12-25), con el cambio 01 (nombre de una cuenta sin nombre en Google: ver RF-10) y el cambio 02 (alcance del RF-16)

Origen: spec 002 (RF-2, RF-3, RF-6, RF-7 a RF-7c, RF-15, RF-16: marcados *(Google)* y pasados a "la spec de
publicación" por el cambio 01), `specs/002-login-perfil/clarificacion.md` (puntos 8, 10, 13 y 14), el pedido de
Gonzalo del 2026-12-25 (ingreso con Google para darle la demo a Colo; la dirección propia llega después) y sus
respuestas: la dirección propia se elige más adelante; entran con Google **Colo y los clientes**; los botones
de cuentas de prueba siguen hasta que Google ande.

## Contexto y objetivo

Hoy se entra con las cuentas de prueba o como invitado. Para que Colo pruebe la app como la va a usar de verdad,
tiene que poder entrar con **su** cuenta de Google y ser reconocido como barbero; y los clientes, crear su cuenta
con la suya. La spec 002 ya definió esas reglas y la app ya sabe reconocer a una cuenta de Google como barbero
(por el email de Colo, configurado fuera del código) o como cliente. Falta el ingreso en sí: el botón, la vuelta
de Google, qué pasa cuando sale mal y dejar la configuración lista.

La app va a vivir en la dirección de Vercel durante la demo y después en una dirección propia (todavía no
elegida). Esta spec no puede depender de cuál sea.

## Usuarios

- **Colo (barbero):** entra con su cuenta de Google; la app lo reconoce por su email.
- **Cliente:** entra con su cuenta de Google y completa su perfil una vez (spec 002, RF-9).
- **Invitado:** puede crear su cuenta con Google cuando quiera (spec 002, RF-15).
- **Gonzalo:** configura Google y las variables fuera del código y prueba en producción.

## Historias de usuario

- HU-1. Como Colo, quiero entrar con mi cuenta de Google y ver mi agenda, para usar la app real sin
  contraseñas de prueba.
- HU-2. Como cliente, quiero entrar con mi cuenta de Google, para reservar sin escribir una contraseña.
- HU-3. Como invitado, quiero crear mi cuenta con Google, para acumular visitas para los descuentos.
- HU-4. Como Gonzalo, quiero que el ingreso con Google funcione igual en la dirección de Vercel y en la
  dirección propia que se elija después, para no rehacer nada al cambiarla.

## Definiciones

- **Email verificado:** Google informa que la persona confirmó que ese email es suyo. Sin eso, la cuenta nunca
  es de barbero (spec 002, RF-7b).
- **Cuentas de prueba:** "Colo (barbero)", "Cliente de prueba 1" y "Cliente de prueba 2" (spec 002, RF-22).

## Requisitos funcionales

**Ingreso**
- RF-1. EL SISTEMA muestra "Entrar con Google" en la pantalla de ingreso, encima de "Entrar como invitado", sin
  quitar los botones de cuentas de prueba mientras la demo esté activa.
- RF-2. CUANDO alguien elige "Entrar con Google", EL SISTEMA lo lleva a la pantalla de Google para que elija su
  cuenta y confirme.
- RF-3. CUANDO Google devuelve a la persona con la identidad confirmada, EL SISTEMA inicia su sesión y la lleva
  a su pantalla: a Colo, a su agenda; a un cliente con perfil completo, a sus turnos; a un cliente con perfil
  incompleto, a completar el perfil (spec 002, RF-9). Si es la primera vez, crea su cuenta de cliente (spec 002, RF-2).
- RF-4. SI el ingreso con Google falla o la persona lo cancela en la pantalla de Google, ENTONCES EL SISTEMA
  vuelve a la pantalla de ingreso con el mensaje "No pudimos entrar con Google. Probá de nuevo", sin crear
  ninguna cuenta ni sesión (spec 002, RF-3).
- RF-5. SI Google no informa un email o no lo da por verificado, ENTONCES EL SISTEMA no deja entrar a esa persona
  y le muestra el mismo mensaje de RF-4.
- RF-6. EL SISTEMA decide a qué pantalla va la persona al volver de Google; ningún dato de la dirección de
  vuelta puede mandarla a otro sitio.

**Colo**
- RF-7. CUANDO entra con Google una cuenta con email verificado igual al de Colo (sin importar mayúsculas), EL
  SISTEMA la trata como barbero, sin las marcas de "prueba" (spec 002, RF-6).
- RF-8. MIENTRAS el email de Colo no esté configurado, EL SISTEMA trata a su cuenta de Google como la de un
  cliente cualquiera y nadie tiene rol de barbero (salvo Colo (demo) con la demo activa; spec 002, RF-7).
- RF-9. A Colo con Google no se le pide perfil de cliente (spec 002, RF-9).

**Cuentas de clientes**
- RF-10. CUANDO una cuenta de Google nueva entra, EL SISTEMA le pre-carga el nombre que Google informa (editable)
  y le pide el teléfono. Si Google no informa nombre, el campo aparece **precargado con la parte del email antes
  de la @**, editable, y la persona lo confirma al guardar el perfil (spec 002, RF-9, caso límite 2; *cambio 01,
  2026-12-25: la base exige un nombre de 2 letras como mínimo, así que no puede quedar vacío*). Guarda solo nombre y
  email (constitución, principio 8).
- RF-11. CUANDO un invitado elige "Crear cuenta con Google" desde su perfil, EL SISTEMA le ofrece el mismo
  ingreso con Google. Si el teléfono que cargue coincide con el del invitado, rige la unión de la spec 002 (RF-12).
- RF-12. SI alguien intenta entrar como invitado con el teléfono de una cuenta con Google, ENTONCES EL SISTEMA le
  dice "Ese teléfono ya tiene una cuenta. Entrá con Google" (spec 002, RF-16).
- RF-13. CUANDO una persona con cuenta de Google vuelve a entrar, EL SISTEMA reconoce su cuenta y no crea otra.

**Sesión**
- RF-14. EL SISTEMA mantiene la sesión de Google como las demás: 60 días sin usar la app para clientes, 30 para
  Colo (spec 002, RF-4), y "Salir" la cierra en ese dispositivo (RF-5, RF-5b).

**Configuración y direcciones**
- RF-15. EL SISTEMA funciona con la dirección de Vercel y con la dirección propia, sin cambios de código al pasar
  de una a otra: solo cambia la configuración fuera del código.
- RF-16. SI la app no puede armar el pedido a Google o completar la vuelta (faltan las variables de Supabase, la
  dirección del pedido no es válida, Supabase no responde o falla al canjear el código), ENTONCES EL SISTEMA
  muestra el mensaje de RF-4 y el resto de la app (invitado, cuentas de prueba) sigue andando. *(Cambio 02,
  2026-12-25: queda fuera el caso de que el proveedor Google esté **desactivado en Supabase**. Eso lo contesta
  Supabase, no la app, y la persona vería su error. No se cubre para no sumar un viaje a Supabase en cada ingreso
  (RNF-3); se evita no activando el botón antes de configurar Supabase y no desactivando el proveedor mientras el
  botón esté publicado.)*

## Requisitos no funcionales

- RNF-1. **Seguridad:** la vuelta de Google se verifica (no se acepta una vuelta que la app no pidió) y no
  deja ninguna cookie de sesión si el ingreso falla. Verificable con una prueba que repite una vuelta inventada.
- RNF-2. **Privacidad:** ningún token, código ni email aparece en los registros del servidor ni en la dirección
  de la página a la que llega la persona (constitución, principio 8).
- RNF-3. **Velocidad:** del toque en "Entrar con Google" a la pantalla de Google, menos de 1,5 s con el 4G lento
  simulado (medida a repetir en producción, igual que el RNF-6 de la 002).
- RNF-4. **Accesibilidad y móvil:** el botón mide al menos 52 px de alto, tiene texto visible (no solo el logo)
  y funciona en 360 px (constitución, principio 9; la regla de 52 px es del 2026-12).
- RNF-5. **Las reglas de la CSP no se aflojan** más de lo necesario para llegar a Google y volver.

## Casos límite

1. La persona cierra la pestaña de Google y vuelve a la app → sigue sin sesión; puede reintentar.
2. La persona vuelve con el botón "Atrás" a la pantalla de Google después de entrar → no pasa nada raro.
3. Colo tiene dos cuentas de Google y entra con la que no está configurada → entra como cliente (RF-8). Tiene que
   cerrar sesión y elegir la otra.
4. El email de Colo está en mayúsculas en la configuración y en minúsculas en Google → igual es Colo (RF-7).
5. Alguien con una cuenta de Google con el email de Colo **sin verificar** → es cliente (RF-5, spec 002 RF-7b).
6. Colo cambia el email configurado con una sesión abierta → en su próximo pedido la cuenta anterior ya no es
   de barbero (spec 002, RF-7c).
7. Una cuenta de Google entra en un dispositivo con una sesión de invitado abierta → la sesión de Google
   reemplaza a la de invitado; las cosas del invitado se unen por teléfono (spec 002, RF-12), no solas.
8. Con la demo activa, alguien entra con Google con una cuenta ajena → es un cliente real y crea datos reales
   (la app no distingue; ver Dudas abiertas).
9. La persona abre el ingreso desde la dirección de Vercel, pero ya existe la dirección propia → entra y vuelve
   a la misma dirección desde la que empezó.
10. Un navegador sin cookies → se muestra RF-4 y no queda sesión a medias.
11. Una cuenta de Google sin nombre (ej. `juan.perez@gmail.com`) → el nombre aparece como `juan.perez`, editable (RF-10).
12. El proveedor Google está desactivado en Supabase y alguien toca el botón → Supabase contesta con su propio error
    (no el de la app). Es el costo aceptado del cambio 02; no pasa si se respeta el orden de la puesta en marcha.

## Fuera de alcance

- **La dirección propia** (elegir y comprar el dominio, apuntarlo a Vercel): es configuración, no está elegida.
  Esta spec solo exige que no haya que tocar el código (RF-15). Habrá una tarea de la persona cuando se elija.
- **Apagar las cuentas de prueba y borrar sus datos** (`DEMO_ENABLED`, `demo:purge`): lo decide Gonzalo cuando
  Colo haya entrado con Google en producción (spec 002, RF-24, RF-25).
- Ingreso con otros proveedores (Apple, Facebook) y con correo propio.
- Verificar el teléfono por SMS (spec 002, D-12).
- Eliminar la cuenta y los datos (spec 002, duda abierta).
- Ingreso con Google en las direcciones de vista previa de Vercel (una por rama).
- Cambiar qué ve cada rol (spec 002, RF-8) o el perfil del cliente (spec 002, RF-9 a RF-14).

## Criterios de finalización

- Todos los RF y RNF con tests o evidencia. La pantalla de Google **no se puede automatizar**: se prueba a mano
  en producción (RF-2, RF-3, RF-7, RNF-3); el resto, con pruebas contra una vuelta simulada.
- En producción, Gonzalo entra con una cuenta de Google de cliente (perfil, reserva) y Colo entra con la suya y
  ve su agenda (barbero, sin marca de prueba).
- Las cuentas de prueba siguen funcionando.
- `MEMORY.md` actualizado.

## Dudas abiertas

- [NECESITA ACLARACIÓN] ¿Cuál es la cuenta de Google de Colo? (el email que se configura como barbero). La carga
  Gonzalo en Vercel; no hace falta decírmela a mí.
- [NECESITA ACLARACIÓN] Con la demo activa y Google habilitado, cualquier persona con la dirección puede entrar
  con su Google y crear una cuenta real (RF-1 queda visible para todos). ¿Aceptamos eso durante la demo, o
  limitamos Google a una lista de correos mientras tanto (por ejemplo, Colo y Gonzalo)? *Propuesta mía:* a la
  demo solo entran personas que reciben el enlace, y la pantalla de Google del proyecto queda en modo "prueba"
  con la lista de correos permitidos (lo controla Google, no el código). No lo verifiqué: confirmarlo al
  configurar.
- [NECESITA ACLARACIÓN] Nombre y logo que Google muestra en su pantalla ("El Colo"). Lo define Gonzalo al crear
  el proyecto en Google; hay que decidir cuál.
- [NECESITA ACLARACIÓN] Número de spec: usé 011 porque la 009 (descuentos) y la 010 (seña / estadísticas) ya
  están nombradas en otros documentos.
