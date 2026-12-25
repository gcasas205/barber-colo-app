# Plan — Spec 011: Ingreso con Google

Estado: aprobado (2026-12-25), incluida DT-6 (la spec ya la recoge como cambio 01) · Spec: [`spec.md`](spec.md) (aprobada el 2026-12-25)

Decisión de Gonzalo (2026-12-25): Colo prueba la app con **cuentas de Google reales**, él y sus allegados (no
cuentas inventadas). Eso fija el modo de la pantalla de Google (DT-7) y no cambia el código.

## 0. Resumen

El dominio ya reconoce una cuenta de Google (`resolveActor`: barbero si el email verificado es el de
`BARBER_EMAIL`, cliente si no). **Falta todo lo demás**: el pedido de ingreso, la vuelta, crear el cliente de una
cuenta nueva (hoy solo existe `createDemoHolder`, para las cuentas de prueba), el botón y la configuración en
Google, Supabase y Vercel.

El ingreso es una **ruta de servidor** que arma el pedido a Google y una **ruta de vuelta** que lo verifica. El
botón es un enlace común (no un formulario): así la CSP (`form-action 'self'`) no estorba y anda sin JavaScript.
Sin cambios de esquema: la tabla de clientes ya tiene `email`, y el titular único por cuenta ya está protegido por
un índice.

## 1. Cambios de configuración (fuera del código)

| Dónde | Qué | Quién |
|---|---|---|
| Google Cloud | Proyecto, pantalla de consentimiento, cliente OAuth "Aplicación web" | persona (T6) |
| Supabase → Authentication | Proveedor Google (ID y secreto del cliente); "Site URL" y lista de URLs de vuelta | persona (T7) |
| Vercel (Production) | `BARBER_EMAIL` = Gmail de Colo | persona (T8) |
| `supabase/config.toml` | Nada. El de producción se maneja en el panel. Solo se comprueba que la base local siga andando | agente |
| `.env.example`, `tests/e2e/README.md` | Documentar `BARBER_EMAIL` y la prueba nueva | agente (T5) |

No se toca `vercel.json` ni `.github/`. No hay migración.

## 2. Cambios de código

| Archivo | Responsabilidad | RF |
|---|---|---|
| `src/modules/customers/application/ports.ts` | `registerAccount(authUserId, { fullName, email })` en `CustomersTx`: crea el titular (no demo) si no existe y devuelve el cliente; nada si ya existe | RF-3, RF-13 |
| `src/modules/customers/infrastructure/customers-store.ts` y `application/memory-store.ts` | La implementación con Kysely (insert con `on conflict` sobre el índice del titular) y la copia en memoria para los tests | RF-3, RF-13 |
| `src/modules/customers/application/google-entry.ts` (nuevo) | Caso de uso `enterWithGoogle`: dado lo que dice Google y `BARBER_EMAIL`, decide **denegado** (sin email o sin verificar), **barbero** (sin crear cliente) o **cliente** (lo registra o lo reconoce) y a qué pantalla va. Función sobre puertos, sin Next | RF-3, 5, 7, 8, 9, 10, 13 |
| `src/modules/customers/domain/google-name.ts` (nuevo) | Del nombre de Google al nombre guardado: `validateName`, recortado a 40 letras; si Google no da nombre, ver DT-6 | RF-10 |
| `src/server/auth/google.ts` (nuevo) | Pura: la dirección de vuelta a partir de los encabezados del pedido, lo que se acepta de los datos de Google, y los destinos. Sin `server-only` para probarla | RF-6, 15 |
| `src/app/auth/google/route.ts` (nuevo) | `GET`: arma el pedido a Google (`signInWithOAuth`, `skipBrowserRedirect`, `prompt=select_account`) y responde con la redirección. Si falla, vuelve al ingreso con el error | RF-2, 4, 16 |
| `src/app/auth/callback/route.ts` (nuevo) | `GET`: canjea el código (`exchangeCodeForSession`), lee los datos verificados, llama a `enterWithGoogle`. Denegado o error: cierra la sesión local y va a `/?error=google`. Éxito: a `/colo`, `/perfil` o `/turnos`. **Ignora cualquier destino que venga en la dirección** | RF-3, 4, 5, 6, 7, 14, 16, RNF-1, 2 |
| `src/app/page.tsx` | Lee `?error=google` y muestra el aviso; pone el botón de Google | RF-1, 4 |
| `src/app/ingresar/GoogleButton.tsx` (nuevo) | Enlace de 52 px con el texto "Entrar con Google" y el logo oficial de Google (ver DT-8) | RF-1, RNF-4 |
| `src/app/_sesion/messages.ts` | `GOOGLE_FAILED`: "No pudimos entrar con Google. Probá de nuevo"; `PHONE_HAS_ACCOUNT`: "…Entrá con Google." | RF-4, 12 |
| `src/app/_sesion/flags.ts`, `src/app/t/LinkContent.tsx` | `SHOW_ACCOUNT_INVITE = true`; "Creá tu cuenta" lleva a `/auth/google` | RF-11 |
| `src/app/perfil/page.tsx` (bloque del invitado) | "Crear cuenta con Google" | RF-11 |
| `src/shared/config/env.ts` | Sin cambios de forma: `BARBER_EMAIL` ya existe y es opcional | RF-8, 15 |
| `src/proxy.ts`, `src/shared/security/csp.ts` | **No se tocan**: son navegaciones, no formularios ni pedidos de la página. Se agrega una prueba que lo demuestra | RNF-5 |

## 3. Lo que se prueba sin Google y cómo

Google no se puede automatizar (plan de la 002: se verifica a mano). Se parte en dos:

1. **Todo lo que decide la app, con vitest y la copia en memoria**: `enterWithGoogle` (unos 11 casos: sin email, sin
   verificar, el email de Colo en mayúsculas, sin `BARBER_EMAIL`, primera vez, segunda vez sin duplicar, nombre
   válido, nombre largo, sin nombre, Colo sin cliente, perfil completo o incompleto → destino), las funciones puras
   de `google.ts` (dirección de vuelta con encabezados normales, con `x-forwarded-*` y con un `Host` raro) y las dos
   rutas con un cliente de Supabase simulado (código inventado, `error=access_denied`, sin código, la sesión se
   cierra al denegar, el destino de la dirección se ignora).
2. **Contra la base local** (`tests/integration`): `registerAccount` crea una vez y es idempotente; dos pedidos a
   la vez dejan un solo titular; un barbero no deja cliente; el email queda guardado; la fila no es `is_demo`.
3. **E2E local** (`tests/e2e/google.py`, nuevo): `/auth/callback?code=inventado` vuelve al ingreso con el aviso y
   **sin cookies de sesión** (RNF-1); `?error=access_denied` también; con la dirección con `next=https://otro.sitio`
   no sale de la app (RF-6); el botón mide 52 px a 360 px de ancho (RNF-4); `/auth/google` responde una
   redirección a Supabase (con Google desactivado en la base local, Supabase contesta 400 después: ver §9, hallazgo 1).
4. **A mano, en producción** (T9): lo que solo Google puede probar: RF-2, RF-3, RF-7, RNF-3.

## 4. Pasos fuera del código, en orden

Los hace Gonzalo; yo escribo el instructivo exacto cuando llegue cada tarea. **Pueden empezar ya, en paralelo con
el código**: no dependen de él.

| # | Paso | Cómo se verifica | Cómo se vuelve atrás |
|---|---|---|---|
| 1 | Google Cloud: proyecto, pantalla de consentimiento (nombre, correo de contacto, modo según DT-7), cliente OAuth "Aplicación web" con la URI de vuelta de Supabase | Google muestra el ID y el secreto del cliente | Borrar el cliente OAuth |
| 2 | Supabase: activar Google con ese ID y secreto; "Site URL" = la dirección de Vercel; en las URL de vuelta, `https://<dirección de Vercel>/auth/callback` | El proveedor aparece activo | Desactivar el proveedor |
| 3 | Vercel: `BARBER_EMAIL` en Production | Aparece en la lista de variables (sin mostrar el valor) | Borrar la variable: Colo pasa a ser cliente (RF-8), nada se rompe |
| 4 | Merge del PR y deploy | El deploy de producción termina verde | Revertir el PR |
| 5 | Prueba en producción (T9) | Ver T9 | Quitar el botón con una revisión del PR. **No** desactivar el proveedor en Supabase con el botón publicado (la persona vería el error de Supabase: cambio 02 del RF-16) |

**Orden de merge:** el PR se mergea **después** de los pasos 1 a 3. Si no, producción mostraría un botón que falla.
El ingreso con las cuentas de prueba no se toca, así que la demo actual sigue igual hasta entonces.

## 5. Impacto en lo que ya está andando

- **Cuentas de prueba e invitados:** no se tocan. `enterAsDemo`, `signInAsGuest` y `LoginForm` quedan como están;
  el botón nuevo se suma arriba (RF-1).
- **`getActor` y `resolveActor`:** sin cambios. Un cliente nuevo de Google es `customer` con `profileComplete =
  false` hasta que carga el teléfono; Colo es `barber`.
- **Invitado que entra con Google (caso límite 7):** la sesión de Google reemplaza a la anónima; lo que hizo como
  invitado se une por teléfono al guardar el perfil (spec 002, RF-12), que ya existe y se prueba hoy.
- **Regresión:** `npm run check` completo; `tests/e2e/login.py`, `a_cargo.py` y `manuales.py` con la demo
  activa, para comprobar que las cuentas de prueba, el invitado y la agenda siguen igual; y el test de cabeceras
  (`tests/headers.test.ts`) que ya lista `/auth/callback`.
- **Datos reales mezclados con la demo:** con la demo activa y Google habilitado, los allegados de Colo crean
  clientes **reales** en la misma base que los datos de prueba. Antes de abrir la app a clientes de verdad hay que
  correr `demo:purge` (spec 002, RF-25); esta spec no lo hace. Cada cliente real queda sin la marca "(demo)", así
  que `demo:purge` no lo borra.

## 6. Decisiones técnicas

- **DT-1. Ruta de servidor y enlace, no una acción de formulario.** `form-action 'self'` de la CSP puede bloquear
  una redirección a Google que sale de un formulario; un enlace es una navegación y no depende de eso. Además
  anda sin JavaScript. *Descartado:* acción de servidor con `redirect()` a Google.
- **DT-2. Código de un solo uso (PKCE) con el cliente de servidor que ya existe** (`supabaseServer`, cookies
  httpOnly). La cookie del verificador la escribe la propia ruta. *Descartado:* ingreso desde el navegador con
  `supabase-js` (rompería RNF-1 de la 002: el navegador nunca usa Supabase directamente).
- **DT-3. La dirección de vuelta se arma con el pedido (RF-15)**, no con una variable. Así la misma versión sirve
  en la dirección de Vercel y en la propia. La seguridad no depende de eso: Supabase **solo** vuelve a las
  direcciones de su lista (T7). *Supuesto mío, a verificar en T7:* si el pedido trae una dirección que no está en
  la lista, Supabase vuelve a "Site URL", no a la que le pidieron. *Descartado:* una variable `APP_URL` por
  entorno (una cosa más que se desactualiza al cambiar de dirección).
- **DT-4. El destino lo decide el servidor (RF-6).** La ruta de vuelta no lee `next`, `redirect` ni nada parecido.
- **DT-5. El cliente de una cuenta nueva se crea en la vuelta**, no en `getActor`: así `getActor` sigue siendo
  solo de lectura y rápido (las pantallas no hacen escrituras). Idempotente por el índice único del titular.
- **DT-6. Cuenta sin nombre en Google (caso límite 2 de la spec).** La tabla exige un nombre de 2 a 80 letras, así
  que el campo no puede quedar literalmente vacío. **Aprobada el 2026-12-25 (cambio 01 de la spec):** se guarda como
  nombre la parte del email antes de la `@` y el perfil lo muestra **precargado y editable** (RF-10 pide
  "vacío y obligatorio"; lo que se conserva es que el cliente lo ve y lo confirma). *Alternativa:* mostrar el
  campo vacío mientras el perfil esté incompleto y el nombre sea ese; exige comparar en la pantalla y es más
  frágil. Es un caso rarísimo (Google casi siempre da el nombre): no vale una columna nueva.
- **DT-7. Modo de la pantalla de consentimiento de Google.** Gonzalo quiere cuentas reales de Colo y sus
  allegados. Dos formas, el **código es el mismo**:
  (a) **Prueba**: solo entran los correos que Gonzalo agrega en la lista de Google. Controla quién ve la app
  durante la demo. Hay un tope de usuarios de prueba (creo que 100: verificarlo) y cada allegado hay que cargarlo.
  (b) **En producción**: entra cualquier cuenta de Google. Con los permisos básicos (nombre y email) creo que no
  pide revisión de Google: **verificarlo**. Si el nombre de la app no pasó su revisión, Google puede mostrar una
  advertencia de "app no verificada".
  *Recomiendo (a) durante la demo* (la spec marcó el riesgo de abrir la puerta a cualquiera) y pasar a (b) al
  lanzar. Se decide en T6; no cambia el código.
- **DT-8. Botón de Google.** Google exige su logo y su estilo para el botón ("Sign in with Google"): se usa el
  logo oficial en SVG propio, junto al texto "Entrar con Google" (RNF-4: texto visible, no solo el logo). *A
  verificar en T3:* las reglas de marca de Google vigentes (no las tengo a la vista; no las invento).
- **DT-9. Sin dependencias nuevas.** `@supabase/ssr` y `@supabase/supabase-js` ya están.

## 7. Riesgos que veo

1. **La pantalla de Google puede mostrar la dirección de Supabase y no la tuya.** El objetivo de la dirección
   propia es "profesional", y Google vuelve por `<proyecto>.supabase.co/auth/v1/callback`. **No sé** si Google la
   muestra en la pantalla de elegir cuenta o solo el nombre de la app: se ve en la primera prueba (T9). Si
   molesta, Supabase ofrece un dominio propio para el ingreso (add-on pago; **verificar** precio y disponibilidad
   en su documentación). Es el motivo por el que no cierro nada de la dirección propia en esta spec.
2. **Cambiar la dirección propia más adelante** exige sumar la URL nueva a Supabase y a Google (si pide orígenes) y
   volver a probar el ingreso. No exige cambios de código (RF-15). *Supuesto a confirmar al hacerlo.*
3. **Colo entra con otro Gmail del que se configuró** y ve el perfil de cliente (caso límite 3). Se mitiga en
   T9 probando con la cuenta correcta y con `select_account` activo.
4. **El Gmail de Colo mal escrito en `BARBER_EMAIL`** (una letra de menos) deja a Colo como cliente sin ningún
   error. RF-8 lo hace seguro, pero la prueba de T9 lo detecta: Colo tiene que ver su agenda.

## 8. Cobertura

| Parte | RF / RNF |
|---|---|
| `enterWithGoogle` y `registerAccount` | RF-3, 5, 7, 8, 9, 10, 13 |
| Rutas `/auth/google` y `/auth/callback` | RF-2, 3, 4, 5, 6, 14, 15, 16, RNF-1, 2 |
| Botón, aviso y textos | RF-1, 4, 11, 12, RNF-4 |
| Configuración (T6 a T8) | RF-2, 7, 8, 15 |
| Prueba en producción (T9) | RF-2, 3, 7, RNF-3 |
| Prueba de cabeceras y CSP | RNF-5 |

## 9. Hallazgos de la implementación (2026-12-25)

1. **RF-16 no se cumple del todo, y no se puede sin pagar un viaje.** *(Resuelto el 2026-12-25: Gonzalo aceptó la salida (a); la spec lo recoge como cambio 02.)* Si el proveedor Google está **desactivado en
   Supabase**, `/auth/google` igual redirige (la dirección se arma sin llamar a Supabase) y Supabase contesta un
   **400 con JSON** que la persona vería crudo. Lo comprobé en la base local (Google desactivado). En producción solo
   pasa si se mergea antes de T9 o si el proveedor se desactiva después. Salidas: (a) aceptarlo y respetar el orden
   (merge después de T9, ya dicho); (b) un chequeo previo desde el servidor, que suma un viaje a Supabase y gasta
   parte del 1,5 s de RNF-3. **Recomiendo (a)** y acotar el RF-16 a "si la app no puede armar el pedido"; es un
   cambio de la spec, **pendiente de OK de Gonzalo**.
2. **"Email verificado" ahora sale de la identidad de Google, no de `user_metadata`.** Supuesto mío, **a verificar
   en la documentación de Supabase**: cada usuario puede editar su `user_metadata` con su propia sesión (la clave
   publicable es pública), así que no sirve como prueba. La vuelta de Google (T5) lee `identities[].identity_data`.
   Si la respuesta de Supabase no trajera `identities`, **nadie entraría** (falla cerrado): es lo primero que mira
   T11.
3. **Riesgo que sigue abierto (riesgo 5).** `resolveActor` (spec 002, ya en producción) decide si una sesión es de
   barbero con `user_metadata.email_verified` del token en **cada pedido**, y esa parte no se tocó. Alguien con una
   cuenta de Google cuyo email sea el de Colo **sin verificar** podría editar ese dato y pasar por barbero. Solo es
   posible si el email de Colo **no es de Gmail** (nadie puede crear otra cuenta de Google con un `@gmail.com` ajeno).
   Mitigación hoy: **`BARBER_EMAIL` tiene que ser una cuenta `@gmail.com`** (instructivo de T10). Cierre de verdad
   (propuesta, no hecha): que `resolveActor` exija además `provider = google` con la identidad verificada del
   servidor, o una marca en la base puesta por la vuelta. Decisión de Gonzalo.
4. **Logo y estilo del botón de Google: a verificar.** La guía oficial no se leyó entera; la «G» es de memoria. Se
   compara con la guía vigente antes de abrir la app a clientes.
5. **`BARBER_EMAIL` en blanco** ya no tira abajo `authEnv()` (antes lo hacía): cuenta como sin configurar.
6. **Cuentas de Google sin cliente.** Colo entra sin fila de cliente; si alguna vez entra como cliente (otro
   Gmail), esa cuenta sí queda como cliente real.
