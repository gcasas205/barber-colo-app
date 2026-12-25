# Tareas — Spec 011: Ingreso con Google

Estado: borrador (2026-12-25, pendiente de aprobación de Gonzalo) · Plan: [`plan.md`](plan.md) · Spec:
[`spec.md`](spec.md) · Rama: `spec/011-ingreso-google`

Salen **11 tareas** (la regla de la skill es 10 como máximo antes de proponer dividir la spec). No propongo dividir:
7 son de código, encadenadas, y 4 son pasos cortos de configuración en consolas (T8 a T10) y la prueba final (T11).

**Orden.** T1 → T2 → T3 (T3 puede ir en paralelo con T1 y T2) → T4 → T5 → T6 → T7. **T8, T9 y T10 no dependen del
código: Gonzalo puede empezarlas ya.** T11 va al final y **el PR se mergea recién cuando T8, T9 y T10 estén hechas**
(si no, producción mostraría un botón que falla).

Cada tarea de código: tests primero (en rojo), después el código, `npm run check` en verde, tarea marcada y se para.

- [x] **T1. [agente] Registrar la cuenta de un cliente nuevo y el nombre que viene de Google.** RF-3, RF-10, RF-13
  - Hecho cuando: `src/modules/customers/domain/google-name.ts` (nuevo) devuelve el nombre guardado a partir de lo
    que informa Google (`validateName`, recortado a 40 letras, sin caracteres de control; sin nombre válido, la
    parte del email antes de la `@`; DT-6) y su test cubre: nombre normal, con tildes, de más de 40 letras, solo
    espacios, con salto de línea, vacío con email `juan.perez@gmail.com` (→ `juan.perez`) y vacío con una parte
    local de 1 letra (→ un nombre válido de 2 letras). `registerAccount(authUserId, { fullName, email })` existe en
    el puerto `CustomersTx`, en la copia en memoria y en la tienda con Kysely: crea el titular (`is_demo` falso,
    email guardado, sin teléfono) o devuelve el que ya existe, sin duplicar. Un test de integración contra la base
    local (`tests/integration`) comprueba: crea una vez, la segunda llamada devuelve el mismo, **dos llamadas a la
    vez dejan un solo titular**, el email queda guardado y la fila no es de prueba. `npm run check` en verde.
  - Nota: Hecha (2026-12-25, agente A; `993d2ff`). `googleDisplayName` (9 casos) y `registerAccount` en el puerto, la copia en memoria y Kysely; integración: 4 casos contra Postgres (crea una vez, es idempotente, dos a la vez dejan un titular, email guardado, no demo); sin la cláusula `onConflict` fallan 2. Decisión fuera del plan: con una parte local de 1 letra el nombre es "Cliente" (la base exige 2).

- [x] **T2. [agente] El caso de uso `enterWithGoogle`.** RF-3, RF-5, RF-7, RF-8, RF-9, RF-10, RF-13
  - Hecho cuando: `src/modules/customers/application/google-entry.ts` (nuevo, exportado por el módulo) recibe lo que
    dice Google (id de la cuenta, email, `emailVerified`, nombre) y el email de Colo configurado y devuelve
    **denegado** (sin email o sin verificar), **barbero** (sin crear ningún cliente) o **cliente** (lo registra o
    lo reconoce) con el destino: `/colo`, `/perfil` (perfil incompleto) o `/turnos`. Su test, con la copia en
    memoria, cubre: sin email, email sin verificar, el email de Colo en mayúsculas y con espacios, el email de Colo
    **sin verificar** (es denegado: no entra como cliente con ese email), sin `BARBER_EMAIL` (Colo es cliente),
    primera vez, segunda vez sin duplicar, Colo sin fila de cliente, cliente con perfil completo y con perfil
    incompleto, y un cliente con un nombre inválido de Google. `npm run check` en verde.
  - Nota: Hecha (agente A; `b79b39e`). `enterWithGoogle`, 17 casos; el email de Colo sin verificar es denegado; guarda el email en minúsculas; más de 254 caracteres se deniega. Mutaciones a mano: 3, todas detectadas.

- [x] **T3. [agente] Funciones puras de la vuelta de Google.** RF-6, RF-15
  - Hecho cuando: `src/server/auth/google.ts` (nuevo, sin `server-only`, para poder probarlo) tiene: la dirección de
    vuelta a partir de los encabezados del pedido (con `host` normal, con `x-forwarded-host` y `x-forwarded-proto`, y
    rechazando un `host` con caracteres raros, con una ruta o con credenciales); la lectura de los datos de la
    sesión que informa Supabase (nombre de `full_name` o de `name`, email, `email_verified`, proveedor) tolerando
    campos que faltan o de otro tipo; y la lista cerrada de destinos válidos. Su test cubre cada una, incluida la
    dirección con `next=https://otro.sitio` que **no** cambia nada. `npm run check` en verde.
  - Nota: Hecha (agente B; `7866831`). `src/server/auth/google.ts`, 37 casos. Después, en T5: `readGoogleUser` toma "verificado" de la identidad de Google y no de `user_metadata` (ver plan §9).

- [x] **T4. [agente] La ruta `/auth/google` (el pedido a Google).** RF-2, RF-4, RF-15, RF-16, RNF-2
  - Hecho cuando: `src/app/auth/google/route.ts` (nuevo) responde `GET` con una redirección al pedido de Supabase
    para Google (código de un solo uso, `prompt=select_account`, dirección de vuelta de T3). Si Supabase falla o
    lanza, redirige a `/?error=google`, sin sesión. No escribe nada en los registros del servidor que contenga
    direcciones de vuelta, códigos o emails (se prueba espiando `console`). Su test usa un cliente de Supabase
    simulado e inyectado: pedido normal (la redirección va a donde dijo Supabase), error de Supabase, excepción, y
    que la cookie del verificador PKCE queda en la respuesta. `npm run check` en verde.
  - Nota: Hecha (agente B; `6b6cddb`). `/auth/google`; cookies escritas con `createCookieJar`. Probada contra la base local (302, `redirect_to` propio aunque venga `next`, `prompt=select_account`, cookie del verificador, POST 405). **Hallazgo sobre RF-16: ver plan §9.**

- [x] **T5. [agente] La ruta `/auth/callback` (la vuelta).** RF-3, RF-4, RF-5, RF-6, RF-7, RF-14, RF-16, RNF-1, RNF-2
  - Hecho cuando: `src/app/auth/callback/route.ts` (nuevo) canjea el código, lee los datos verificados de la
    sesión (no del pedido), llama a `enterWithGoogle` (T2) y redirige: éxito a `/colo`, `/perfil` o `/turnos`;
    denegado, código inválido, `error=access_denied`, sin código o cualquier excepción: cierra la sesión local y
    va a `/?error=google` **sin cookies de sesión nuevas**. Ignora `next` y cualquier destino del pedido. Test con
    el cliente de Supabase simulado: éxito de cliente nuevo, de cliente que vuelve, de Colo, email sin verificar,
    código inventado, cancelado en Google, sin código, y un pedido con `next=https://otro.sitio` que termina en la
    pantalla correcta de la app. Sin tokens, códigos ni emails en `console`. `npm run check` en verde.
  - Nota: Hecha (`d7c3ba1`). `/auth/callback` con `handleGoogleCallback` (18 casos + 4 de cableado); mutaciones: sin `applyTo`, sin lista cerrada de destinos y sin el chequeo de `error`, todas detectadas. Además: "verificado" por identidad y `BARBER_EMAIL` en blanco = sin configurar.

- [x] **T6. [agente] El botón, el aviso y las invitaciones a crear cuenta.** RF-1, RF-4, RF-11, RF-12, RNF-4
  - Hecho cuando: `src/app/ingresar/GoogleButton.tsx` (nuevo; un enlace a `/auth/google` de 52 px de alto como
    mínimo, con el texto "Entrar con Google" y el logo de Google) aparece en `/` **encima de "Entrar como
    invitado"**, con los botones de cuentas de prueba intactos. `/?error=google` muestra "No pudimos entrar con
    Google. Probá de nuevo" (`messages.ts`, `GOOGLE_FAILED`). `PHONE_HAS_ACCOUNT` dice "Ese teléfono ya tiene una
    cuenta. Entrá con Google." `SHOW_ACCOUNT_INVITE` pasa a `true` y "Creá tu cuenta" de la página del turno y
    "Crear cuenta con Google" del perfil del invitado llevan a `/auth/google`. Se actualizan los tests que hoy
    afirman que no hay invitación (`LinkContent.test.tsx`). Se mira el resultado en 360 px y en oscuro. Antes de
    elegir el logo y el estilo del botón se leen las reglas de marca de Google vigentes (no se asumen; DT-8). `npm
    run check` en verde.
  - Nota: Hecha (agente C; `2c0f2c0`). Botón (328×52 px a 360), aviso, textos RF-12 y las dos invitaciones. **El logo y el estilo de Google quedan A VERIFICAR** (la guía oficial no se leyó entera; ver plan §9).

- [x] **T7. [agente] Prueba de punta a punta, documentación y regresión.** RF-6, RF-16, RNF-1, RNF-4, RNF-5
  - Hecho cuando: existe `tests/e2e/google.py` y pasa en local: `/auth/callback?code=inventado` vuelve al ingreso
    con el aviso y **sin cookie de sesión**; `?error=access_denied` también; una vuelta con `next=https://otro.sitio`
    no sale de la app; el botón mide 52 px o más a 360 px; `/auth/google` responde una redirección a Supabase
    (con Google desactivado en la base local, Supabase contesta 400 después: la app no puede saberlo antes; ver plan §9). `tests/headers.test.ts` sigue en verde y una
    prueba nueva demuestra que la CSP de `/auth/*` no cambió (RNF-5). Corren en verde con la demo activa:
    `login.py`, `a_cargo.py` y `manuales.py` (el tramo de "Cambiar horario" que ya falla en `main` se anota, no se
    arregla acá). `.env.example` documenta `BARBER_EMAIL` y `tests/e2e/README.md` suma `google.py`. Se prueba que
    sacando el código nuevo `google.py` falla (el test mide algo). Se abre el PR (sin mergear). `npm run check` en
    verde.
  - Nota: Hecha. `tests/e2e/google.py`: 33 chequeos en verde en local; contra un build de `main` (sin el código) falla en el primero. Con la demo activa: `login.py` 16 ✓, `a_cargo.py` 19 ✓, `manuales.py` 37 ✓ (se actualizó su chequeo de "sin invitación", que ahora es RF-11). PR: ver abajo.

- [ ] **T8. [persona] Google Cloud: proyecto, pantalla de consentimiento y cliente OAuth.** RF-2, RF-15
  - Hecho cuando: Gonzalo tiene en un lugar privado (administrador de contraseñas) el **ID de cliente** y el
    **secreto** de un cliente OAuth "Aplicación web" de Google, y me confirma —**sin pasarme el secreto**— que
    existe, el modo de la pantalla de consentimiento (prueba o producción) y los correos cargados.
  - **Instructivo** (los nombres de los menús de Google cambian seguido: si algo no coincide, avisame y lo
    ajustamos; no lo verifiqué hoy):
    1. Entrar a https://console.cloud.google.com con la cuenta de Google que **quedará como dueña del proyecto**
       (conviene una cuenta tuya o de la empresa, no la de Colo ni una personal que se pueda perder). Crear un
       proyecto nuevo, por ejemplo "El Colo".
    2. Configurar la pantalla de consentimiento (hoy aparece como "Google Auth Platform" o "OAuth consent screen"):
       - Nombre de la app: el que Google va a mostrar a los clientes (propongo **El Colo Barbería**; decidilo vos).
       - Correo de asistencia: uno tuyo.
       - Público: **Externo**.
       - Estado de publicación: **En prueba** (recomendado para la demo, DT-7): agregá como "usuarios de prueba"
         el Gmail de Colo, el tuyo y el de cada allegado que lo vaya a probar. *Para pasar a "En producción" más
         adelante no hace falta rehacer el cliente.*
       - Permisos (scopes): solo los básicos que ya vienen (`openid`, `email`, `profile`). **No agregues otros.**
    3. Credenciales → Crear credenciales → **ID de cliente de OAuth** → tipo **Aplicación web**, nombre "Supabase".
       En "URI de redireccionamiento autorizados" pegar la dirección que te muestra Supabase en
       Authentication → Providers → Google, campo **Callback URL (for OAuth)** (termina en
       `/auth/v1/callback`). **No hace falta cargar "Orígenes autorizados de JavaScript"**: el ingreso lo hace el
       servidor.
    4. Copiar el **ID de cliente** y el **secreto** y guardarlos en tu administrador de contraseñas. No los pegues
       en el chat, en un archivo del repo ni en un mensaje.
  - Evidencia que traigo de vuelta: captura de la lista de usuarios de prueba y de la pantalla de consentimiento
    (con el secreto tapado o fuera de la captura).

- [ ] **T9. [persona] Supabase: activar Google y cargar las direcciones.** RF-2, RF-15
  - Hecho cuando: en el proyecto de producción de Supabase el proveedor Google está activo con el ID y el secreto
    de T8, "Site URL" es la dirección de Vercel y `https://<dirección de Vercel>/auth/callback` está en la lista de
    URL de vuelta.
  - **Instructivo** (nombres a verificar al hacerlo):
    1. Supabase → tu proyecto de **producción** → Authentication → Sign In / Providers → **Google** → activar →
       pegar el ID de cliente y el secreto de T8 → Guardar. (Dejá desactivada cualquier opción que diga
       "skip nonce check" o "allow users without email".)
    2. Authentication → URL Configuration: **Site URL** = `https://barber-colo.vercel.app` (la dirección
       actual de producción; confirmala en Vercel).
    3. En **Redirect URLs** agregar `https://barber-colo.vercel.app/auth/callback`. No agregues comodines
       (`*`) ni la dirección de las vistas previas de Vercel. Cuando exista la dirección propia, se suma la nueva
       acá y en Google si hiciera falta (spec, "Fuera de alcance").
    4. **No desactives el proveedor Google mientras el botón esté publicado**: la persona vería el error de Supabase
       (cambio 02 del RF-16). Si hay que apagarlo, primero se quita el botón con una revisión del PR.
    5. **Verificá una suposición mía (DT-3):** buscá en la documentación de Supabase qué pasa si el pedido de
       ingreso trae una dirección de vuelta que no está en esta lista (creo que vuelve a "Site URL"). Si dice otra
       cosa, avisame antes de seguir.
  - Evidencia que traigo de vuelta: captura de "URL Configuration" y del proveedor Google activo (sin el secreto).

- [ ] **T10. [persona] Vercel: el Gmail de Colo.** RF-7, RF-8
  - Hecho cuando: `BARBER_EMAIL` existe en el entorno **Production** de Vercel con el Gmail de Colo.
  - **Instructivo:**
    1. Vercel → el proyecto → Settings → Environment Variables → agregar `BARBER_EMAIL` = el Gmail de Colo, **solo
       en Production**. **Tiene que ser una cuenta `@gmail.com`** (ver plan §9, riesgo 5). Escribilo copiando y pegando el correo que Colo te confirme (una letra de menos lo deja
       como cliente sin ningún error: riesgo 4 del plan).
    2. Las variables nuevas valen para los deploys **siguientes**: el del merge de T11 ya la va a tomar.
  - Evidencia que traigo de vuelta: confirmás que está cargada (no el valor).

- [ ] **T11. [persona] Merge y prueba en producción.** RF-2, RF-3, RF-7, RNF-3 y los criterios de finalización
  - Hecho cuando: con T7 hecha, el CI en verde y T8 a T10 hechas, Gonzalo mergea el PR, el deploy de producción
    termina verde (corre las migraciones: esta spec no trae ninguna) y se comprueba lo de abajo.
  - **Instructivo** (usar un navegador sin sesión abierta o una ventana privada):
    1. **Cliente nuevo:** en la dirección de Vercel, "Entrar con Google" con **tu** cuenta de prueba → elegís
       cuenta → volvés a la app → te lleva a Mi perfil (perfil incompleto) con tu nombre precargado → cargás el
       teléfono → reservás un turno.
    2. **Colo:** con el Gmail configurado, "Entrar con Google" → ve la **agenda**, sin la marca de prueba (RF-7).
       Probá también que con **otra** cuenta de Google de la lista Colo entra como cliente (RF-8).
    3. **Cancelar:** en la pantalla de Google, volver con "Cancelar" → vuelve al ingreso con "No pudimos entrar
       con Google. Probá de nuevo" y sin sesión.
    4. **Cuentas de prueba:** "Colo (barbero)" y un invitado siguen entrando como antes.
    5. **Una cuenta que no está en la lista de usuarios de prueba** (si elegiste el modo "En prueba"): Google la
       rechaza y la app muestra el aviso, sin sesión.
    6. **Lo que Google muestra (riesgo 1 del plan):** captura de la pantalla de elegir cuenta y de la de
       consentimiento. Anotá si aparece la dirección `supabase.co`. Con eso decidimos si hace falta algo más para
       la dirección propia.
    7. **Velocidad (RNF-3):** en Chrome, herramientas del desarrollador → Network → "Slow 4G"; medí con el
       cronómetro del toque en "Entrar con Google" hasta que se ve la pantalla de Google. Es una medida a mano:
       anotá varias y decime la peor. El criterio es menos de 1,5 s.
  - Evidencia que traigo de vuelta: capturas de 1, 2, 3 y 6, y los tiempos de 7.
  - **Después, no ahora:** apagar las cuentas de prueba (`DEMO_ENABLED=false`) y correr `demo:purge` **solo** cuando
    Colo haya entrado con Google y decidas abrir la app a clientes de verdad. Con la demo activa, los allegados que
    entren con Google crean clientes reales en la misma base que los datos de prueba.
