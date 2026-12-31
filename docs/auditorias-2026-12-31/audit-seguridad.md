# Auditoría de seguridad y backend — barber-colo

- **Fecha:** 2026-12-30 (UTC). **Rama auditada:** `claude/awesome-darwin-v8fhlh` (igual a `main`).
- **Método:** análisis estático (lectura de código, migraciones, config, CI) + `npm audit --omit=dev` + `git grep`. **No** se ejecutó lint/tests/build, **no** se usó la base ni Docker, **no** se abrió ningún `.env*` con valores (solo `.env.example`, que tiene nombres sin valores), **no** se modificó ningún archivo del repo.
- **Límite importante:** no veo producción (Vercel, Supabase Auth/Data API, variables). Todo lo que dice "producción" y no tiene evidencia en el repo está marcado **NO VERIFICADO**: hay que mirarlo a mano (lista en §7).
- **Escala:** Crítico = acceso total o fuga masiva explotable hoy; Alto = fuga o daño real con condición razonable; Medio = riesgo real pero con condición fuerte o impacto acotado; Bajo = endurecimiento. **Confianza** = qué tan seguro estoy de que el mecanismo existe tal como lo describo (leí el código); no es la probabilidad de que alguien lo explote.

---

## 1. Resumen ejecutivo

**Veredicto:** la base técnica es sólida. La autorización está en el primer renglón de cada caso de uso y de cada página de Colo, la concurrencia está bien resuelta (bloqueos de fila, exclusión en la base, idempotencia del reloj y de la bandeja), el esquema `app` no está expuesto a la API pública, hay CSP con nonce, cookies `httpOnly`, TLS verificado hacia la base y `npm audit` da 0 vulnerabilidades. **Hay un solo bloqueante real para mostrarla en producción: la demo.** Mientras `DEMO_ENABLED=true`, cualquier persona que abra la página entra como Colo (con control sobre la agenda real) porque las contraseñas de las cuentas de prueba están publicadas en el JavaScript del navegador.

Conteo de hallazgos (exacto, según la lista de abajo): **1 Crítico, 2 Altos, 6 Medios, 10 Bajos** (el último Bajo, B-10, es solo informativo).

**Lo que bloquea mostrar en producción (todo se resuelve sin migración):**
1. **S-01 (Crítico)** — apagar la demo de verdad (no alcanza con ocultar los botones) y borrar las cuentas de prueba de Supabase Auth.
2. **S-02 (Alto)** — al apagar la demo, borrar también las suscripciones push de la sesión "Colo demo", si no, los avisos reales de clientes siguen llegando a esos celulares.
3. **S-03 (Alto)** — verificar en el panel de Supabase que no se pueda crear cuentas/invitados sin límite (signup de email, anonymous sign-ins, captcha). Es configuración, no código.

**Lo que puede esperar** (después del sábado/lunes): S-04 a S-09 (Medios) y todos los Bajos. Lo más valioso de esa tanda: manejo de red en los formularios (S-07), borrado/anonimización de datos personales (S-06) y la identidad de invitados por teléfono (S-05).

**Supuestos míos (I am assuming):** que producción corre la misma configuración que el repo (`supabase/config.toml` es el de la base local; la de producción puede diferir), que "ya está todo cargado y desplegado" incluye `IP_HASH_PEPPER` (no figura en `.env.example`, ver B-02) y que `BARBER_EMAIL` es una cuenta `@gmail.com` (la spec 011 lo exige; no puedo ver el valor).

---

## 2. Matriz acción × rol

Roles: **Invitado** = sesión anónima de Supabase; **Cliente** = titular con cuenta Google; **Colo** = `barber` (incluye "Colo demo" mientras la demo esté activa); **Enlace `/t`** = quien tiene el token; **Reloj** = quien tiene `CRON_SECRET`. ✔ = permitido; ✘ = rechazado; — = no aplica. "Dónde se verifica" = archivo:línea de la comprobación.

| Acción | Sin sesión | Invitado | Cliente | Colo | Dónde se verifica |
|---|---|---|---|---|---|
| Ver horarios libres (foto pública de la agenda) | ✔ | ✔ | ✔ | ✔ | público a propósito (spec 001) |
| Reservar / cambiar / cancelar / confirmar **su** turno | ✘ | ✔ (solo turnos reservados desde **su dispositivo**) | ✔ (propio + personas a cargo) | ✘ (redirige a `/colo`) | `src/app/turnos/actions.ts:33`; `appointments/application/access.ts` (`viewerOf`, `ownActive`, `bookedBy`) |
| Cargar turno / crear cliente manual / reenviar por WhatsApp | ✘ | ✘ | ✘ | ✔ | `appointments/application/manual.ts:47,94,117`; `customers/application/manual.ts:33,62`; `appointments/application/confirmation.ts:209` |
| Cancelar / mover turno de otro (agenda) | ✘ | ✘ | ✘ | ✔ | `appointments/application/use-cases.ts:184,247,269,294` |
| Marcar asistió / no vino / corregir | ✘ | ✘ | ✘ | ✔ | `appointments/application/attendance.ts:116,145` |
| Aprobar / rechazar / "Voy igual": mantener o liberar | ✘ | ✘ | ✘ | ✔ | `appointments/application/approval.ts:64,98,177`; `confirmation.ts:150` |
| Vincular / desvincular / aprobar vinculación | ✘ | ✘ | ✘ | ✔ | `customers/application/linking.ts:46,66,107,122` |
| Bloquear / desbloquear cliente | ✘ | ✘ | ✘ | ✔ | `conduct/application/blocks.ts:18,35` |
| Ver ficha de cliente / historial / sobrenombre / buscar clientes | ✘ | ✘ | ✘ | ✔ | `server/customer-file.ts:25`; `appointments/application/history.ts:28`; `customers/application/use-cases.ts:186,208` |
| Ajustes (franjas, paso, bloqueos, servicios, anticipación, avisos) | ✘ | ✘ | ✘ | ✔ | `schedule/application/manage-settings.ts:24`; `pricing/application/manage-services.ts:16,27,68,87,109`; `appointments/application/notice-settings.ts:18,30`; `app/colo/ajustes/actions.ts:53-55` |
| Perfil propio / personas a cargo | ✘ | ✘ (solo nombre+celular al reservar) | ✔ | ✘ (redirige) | `app/perfil/page.tsx:41`; `customers/application/dependents.ts` (`accountOf`) |
| Bandeja de avisos / suscribir push / prueba | ✘ | ✔ (solo su dispositivo) | ✔ | ✔ (audiencia barbero) | `notifications/application/mailbox.ts:6` |
| Páginas `/colo/*` | ✘ (`NoAccess`) | ✘ | ✘ | ✔ | `app/colo/page.tsx:23`, `ajustes/page.tsx:35`, `clientes/page.tsx:24`, `clientes/[id]/page.tsx:20` |
| Ver y operar un turno por enlace `/t#token` | — | — | — | — | token HMAC (256 bits) + nonce + hash en base; límite 20 fallos/10 min por IP-hash (`shared/security/link-token.ts`, `link-page.ts`) |
| `POST /api/cron/tick` | ✘ | ✘ | ✘ | ✘ | solo con `x-cron-secret` (`app/api/cron/tick/route.ts:18-21`; `shared/security/cron-secret.ts:11-14`: sin secreto o sin cabecera nunca coincide) |
| `POST /api/notifications/action` | — | — | — | — | token firmado de un solo uso + endpoint push dueño (`app/api/notifications/action/route.ts:11-15`, `server/notice-actions.ts`) |
| `GET /auth/google`, `GET /auth/callback` | ✔ | ✔ | ✔ | ✔ | públicos; destino de lista cerrada, sin open redirect (`server/auth/google*.ts`) |

**Lectura de la matriz:** no encontré ninguna acción de Colo sin comprobación de rol en el caso de uso. Las páginas de Colo devuelven `NoAccess` sin datos. Los puntos de entrada alternativos (Server Actions) comprueban dentro del caso de uso, no solo en la página (confianza alta; revisé todas las acciones listadas en `src/app/**/actions.ts` y `*-actions.ts`).

**La excepción es S-01:** "Colo demo" es un `barber` completo (`identity/domain/actor.ts:82`) y D-15 dice que opera sobre la agenda real.

---

## 3. Hallazgos

### CRÍTICO

#### S-01 — Puerta trasera de Colo con contraseñas públicas (cuentas de prueba)
- **Severidad:** Crítico mientras `DEMO_ENABLED=true` en producción. **Confianza:** alta en el mecanismo; el valor real de `DEMO_ENABLED` en producción es **NO VERIFICADO**.
- **Bloquea mostrar en producción:** **Sí.**
- **Evidencia:**
  - `src/app/ingresar/LoginForm.tsx:13-19`: `DEMO_USERS` con `colo@example.com / colo1234`, `cliente1@example.com / cliente1234`, `cliente2@example.com / cliente1234`. Es un componente `"use client"`: las contraseñas viajan en el bundle **aunque `showDemoUsers` sea false** (ese flag solo oculta los botones).
  - `src/app/page.tsx:42`: el formulario de correo y contraseña se renderiza siempre (`<LoginForm showDemoUsers={authEnv().DEMO_ENABLED} />`).
  - `src/app/ingresar/actions.ts:19-38` (`signInWithPassword`) → `enterAsDemo` (`customers/application/use-cases.ts:160-177`): con `demoEnabled` y un email de la lista, crea/reconoce la cuenta demo y devuelve `barber`.
  - `identity/domain/actor.ts:62-83`: `classifyDemo` → `{kind:"barber", demo:true}` si la demo está activa. D-15 (MEMORY.md): "la demo cambia la agenda real".
- **Escenario:** una persona cualquiera (o un bot) abre la URL pública, copia `colo@example.com/colo1234` del JavaScript, entra como Colo y puede: ver nombre y celular de todos los clientes, cancelar o mover turnos reales (los clientes reciben el aviso), marcar faltas, bloquear clientes y cambiar horarios y precios de Ajustes.
- **Qué pasa cuando la demo se apaga:** `resolveActor` devuelve `none / demo_disabled` (`actor.ts:81`) y la app deja de darles acceso. **Pero los 3 usuarios siguen existiendo en Supabase Auth con contraseña pública**: cualquiera puede pedir una sesión `authenticated` directo a Supabase con la clave publicable (que también es pública). La app no le da permisos, y el esquema `app` no está expuesto (`supabase/migrations/20261121150000_base.sql:20-29`, `supabase/config.toml:14`), así que el impacto queda acotado, pero es una cuenta válida más. Si en producción hubiera tablas expuestas en `public`: **NO VERIFICADO**.
- **Arreglo mínimo (sin migración):**
  1. **Ahora (persona):** Vercel → Production → `DEMO_ENABLED=false` y redeploy.
  2. **Ahora (persona):** correr `npm run demo:purge` contra producción (`scripts/purge-demo.mts`; lo vi, pero **no lo ejecuté**, y recuerdo que antes hay que borrar `customer_links`, ver MEMORY.md).
  3. **Ahora (persona):** Supabase → Authentication → Users: borrar `colo@example.com`, `cliente1@example.com`, `cliente2@example.com`.
  4. **Código (agente, mismo PR de "apagado de demo"):** sacar `DEMO_USERS` del bundle del cliente y no renderizar el formulario de contraseña si la demo no está activa (que el servidor decida y pase solo lo necesario); o quitar `signInWithPassword` por completo si no se va a volver a usar la demo. Mover las contraseñas fuera de `LoginForm.tsx`.
- **Aviso de coordinación:** este arreglo toca `LoginForm.tsx`, `page.tsx` e `ingresar/actions.ts`, que probablemente también toque el agente de pulido de UI. Que lo haga **un solo agente**.

### ALTO

#### S-02 — Apagar la demo no corta los avisos reales hacia los celulares de "Colo demo"
- **Severidad:** Alto (confidencialidad de datos de clientes reales), **condicional** a que existan suscripciones push de sesiones demo-barbero. **Confianza:** alta en el mecanismo; que existan suscripciones en producción es **NO VERIFICADO** (muy probable si alguien probó Colo demo con push).
- **Bloquea:** **Sí**, como parte del apagado (es un paso de checklist, no código).
- **Evidencia:** `notifications/infrastructure/notifications-store.ts:20` (`subsOf`) y `:113-121` (`subscriptionsFor`): para la audiencia `barber` selecciona **todas** las suscripciones con `audience='barber'`, sin mirar si el usuario sigue siendo un barbero válido. `notifications/application/mailbox.ts:6`: cualquier `barber` (incluido el demo) se suscribe a esa audiencia. Salir con `signOut` borra la suscripción de ese navegador (`ingresar/actions.ts:59-65`) y `signOutEverywhere` borra todas (`:68-71`), pero quien **no cerró sesión** (probó en un celular y cerró la pestaña) sigue suscripto. Cuando la demo se apaga, el actor pasa a `none` pero la fila de `push_subscriptions` queda.
- **Escenario:** un conocido que probó Colo demo en su celular sigue recibiendo notificaciones push con nombre del cliente, servicio y hora de turnos reales de la barbería.
- **Arreglo mínimo (sin migración):** en el apagado, `delete from app.push_subscriptions where auth_user_id in (select auth_user_id from app.demo_accounts)` antes de borrar los usuarios (o confirmar que `purge-demo.mts` ya lo hace: lo leí, no lo ejecuté). Defensa en profundidad (agente, después): `subscriptionsFor` para `barber` debería excluir suscripciones cuyo usuario no esté en la lista de barberos vigentes (requiere decidir cómo saber quién es barbero sin llamar a Auth; **no hecho**, puede esperar).

#### S-03 — Altas de usuarios sin límite efectivo hacia Supabase Auth (invitados anónimos y signup de email)
- **Severidad:** Alto para el negocio (spam de turnos), probabilidad baja-media (hace falta intención). **Confianza:** alta en el código; **NO VERIFICADO** el estado de producción.
- **Bloquea:** **No** si se verifica el panel antes del sábado (es configuración); sí si se muestra en abierto sin haberlo mirado.
- **Evidencia:**
  - `supabase/config.toml:182` `enable_signup = true`, `:185` `enable_anonymous_sign_ins = true` ("Activado también en producción (T1)"), `:234` `[auth.email] enable_confirmations = false`. Son valores de la base **local**; producción **NO VERIFICADO**.
  - El límite de invitados de la app (5/hora por IP-hash, `customers/application/use-cases.ts:91-103`) solo se aplica si se entra por "Entrar como invitado". Quien llama directo a `signInAnonymously()` con la clave publicable (visible en el bundle) lo saltea; queda solo el rate limit propio de Supabase (en `config.toml` local: `anonymous_users = 30` por hora por IP — valor aproximado, verificar en producción).
  - Cada sesión anónima, al reservar (`saveGuestContact`, `use-cases.ts:137-157`), crea un cliente (nombre + celular con formato argentino válido) y puede tener **1 turno futuro** (RN-05). Con celulares distintos, esto da turnos ilimitados.
- **Escenario:** un script crea decenas de invitados y ocupa los horarios libres de los próximos días con turnos falsos; Colo los ve en su agenda y los clientes reales no encuentran horario. Se corrige cancelando uno por uno.
- **Arreglo mínimo:** (a) **persona**, ya: Supabase → Auth → deshabilitar proveedor Email/signup si no se usa (Google no lo necesita); (b) activar captcha (Cloudflare Turnstile / hCaptcha) para anonymous sign-ins en el panel; (c) **código** (después): tope de clientes-invitado creados por día/IP-hash o cuota global de turnos futuros de invitados; (d) límite 5/h hoy usa el primer valor de `x-forwarded-for` (`server/customers.ts:46-55`): es correcto detrás de Vercel pero falsificable en otro hosting (ver D-16). **Sin migración** para (a), (b), (d); (c) probablemente sí.

### MEDIO

#### S-04 — `emailVerified` se toma de `user_metadata` (editable) para dar rol de barbero
- **Severidad:** Medio (el impacto sería total, pero hace falta una condición poco probable). **Confianza:** alta en el mecanismo.
- **Bloquea:** No, **si** `BARBER_EMAIL` es una cuenta `@gmail.com` (**verificar a mano**).
- **Evidencia:** `src/server/auth/claims.ts:18` `emailVerified: claims.user_metadata?.email_verified === true`; `identity/domain/actor.ts:71-72` usa ese valor junto con `provider==="google"` y el email para dar `barber`. `user_metadata` lo edita el propio usuario (`supabase.auth.updateUser({data})`); el mismo repo lo reconoce en `server/auth/google.ts:98-110` (la verificación segura por `identities` solo ocurre en `/auth/callback`, no en cada pedido) y `specs/011-ingreso-google/plan.md` §9 hallazgo 2.
- **Escenario:** alguien con una cuenta de Google cuyo email coincide con `BARBER_EMAIL` pero **sin verificar** (posible solo si `BARBER_EMAIL` no es de Gmail) edita su `user_metadata` y entra como Colo. Con un `@gmail.com` esto no es posible (nadie puede abrir otra cuenta de Google con ese Gmail).
- **Arreglo mínimo:** no confiar en `user_metadata`. Opción A (sin migración): dejar de usar `emailVerified` y exigir `provider==="google"` **y** que `BARBER_EMAIL` sea `@gmail.com` validado en `env.ts` (rechazar otros dominios). Opción B (con migración, preguntar antes): guardar al canjear el código en `/auth/callback` el `userId` del barbero verificado y consultar eso en el actor.

#### S-05 — Toma de identidad de invitado por teléfono sin verificar
- **Severidad:** Medio. **Confianza:** alta en el mecanismo; media en el alcance exacto (depende de `ownActive`/`bookedBy`, que sí leí).
- **Bloquea:** No.
- **Evidencia:** `customers/application/use-cases.ts:137-157`: `saveGuestContact` con `claimPhone("guest", owned(owner,null))` = `same_guest` ⇒ `addGuestDevice(deviceUserId, owner.id)` (línea ~152) asocia el dispositivo del atacante al **cliente existente** con ese celular (incluye clientes cargados por Colo, que son `guest` registrados por `barber`). Hay un oráculo `PHONE_HAS_ACCOUNT` y `getOwnProfile` (`:224`) devuelve el nombre guardado.
- **Qué NO puede hacer** (acotado por `appointments/application/access.ts:38-43`, spec 005 T3): ver o cancelar turnos reservados desde otro dispositivo, ni recibir sus avisos push.
- **Qué sí puede:** (1) averiguar el nombre asociado a un celular; (2) reservar un turno a nombre de ese cliente: ocupa el **único turno futuro** de la víctima (RN-05), y la víctima no lo ve ni puede cancelarlo desde su dispositivo, entonces recibe "ya tiene un turno" y Colo tiene que cancelarlo a mano; (3) si ese turno no se cumple, la falta queda en el historial de la víctima (RN de faltas seguidas); (4) evadir un bloqueo cambiando de celular o creando otro invitado.
- **Arreglo mínimo (sin migración, decisión de producto primero):** no reutilizar el cliente existente cuando el celular ya fue cargado por otra sesión (crear cliente nuevo o pedir verificación por WhatsApp); no devolver el nombre existente en `getOwnProfile`. La política de bloqueo atada al celular es inherentemente evadible: documentarlo.

#### S-06 — No hay flujo de borrado ni anonimización completa de datos personales
- **Severidad:** Medio (cumplimiento/RNF-07; **I am assuming** que aplica la Ley 25.326 de protección de datos personales de Argentina: **verificar con quien corresponda**, no soy asesor legal). **Confianza:** alta.
- **Bloquea:** No para una demo; sí hay que decidirlo antes de operar con datos de terceros de forma sostenida.
- **Evidencia:** `customers/infrastructure/customers-store.ts:361-376` (`anonymize`) solo vacía nombre, cumpleaños y sobrenombre: **no limpia `phone_e164` ni `email`** (hoy solo se usa para personas a cargo, que no tienen teléfono propio, pero es una trampa si se reusa). No hay caso de uso de baja para titulares ni invitados (spec 002: "lo pide por WhatsApp"). `account_user_id` es `on delete restrict` con el check `customers_account_by_role`: borrar un titular real es estructuralmente imposible sin tocar turnos. Retención que vi en `supabase/migrations/20261121200200_retention.sql`: `phone_changes` 12 meses; `guest_attempts`/`link_attempts` 1 día; notificaciones 90 días; invitados anónimos abandonados 60 días (cron `invitados-abandonados`). Los **clientes-invitado con nombre y celular nunca expiran**. Los números son los que lee el código (confianza alta); no los ejecuté.
- **Arreglo mínimo:** (1) runbook escrito de "cómo se da de baja a alguien" (consulta SQL a mano, hoy); (2) caso de uso `anonymizeCustomer` completo (nombre, teléfono, email, notas, `birth_*`) para Colo; (3) política de retención de invitados inactivos. (2) y (3) pueden necesitar **migración** (preguntar antes, AGENTS.md).

#### S-07 — Manejo de errores de red incompleto en los formularios (contrato de errores)
- **Severidad:** Medio para la demo (el celular con 4G flojo es el escenario típico). **Confianza:** alta en el patrón; el conteo es aproximado (verificar).
- **Bloquea:** No, pero es lo que más se va a notar si se corta la red durante la demostración.
- **Evidencia:** MEMORY.md documenta la regla: "Acciones del servidor desde el cliente: envolver con `attempt`" porque en React 19 un `await` que falla dentro de `useTransition` llega al error boundary. Hoy solo 3 componentes importan `attempt`: `colo/CustomerList.tsx`, `colo/LoadTurno.tsx`, `colo/clientes/CustomerFileView.tsx`. Llaman a Server Actions dentro de `useTransition` **sin** `attempt`: `reservar/ReservarClient.tsx:246-256`, `colo/AgendaDay.tsx:377-441` (incluye `freeStartsAction`, cancelar y mover), `colo/AttendanceActions.tsx:28-39` (`useAct`: marcar asistió/no vino, aprobar, rechazar), `turnos/InicioClient.tsx:234-248` (confirmar y cancelar), `perfil/Dependents.tsx:74,115,124`, y las 5 secciones de `colo/ajustes/*Section.tsx` (`saveBookingAction`, `saveNoticeAction`, `saveRangesAction`/`changeStepAction`, `addBlockAction`/`removeBlockAction`, `saveServiceAction` y compañía). **NO VERIFICADO** en cada una si hay otro `try/catch` más arriba (no lo vi). Sí están bien resueltos `t/LinkClient.tsx`, `colo/Linking.tsx` y `avisos/AvisosCard.tsx` (usan `.catch`).
- **Escenario:** en el momento de "Guardar" se corta la red: se muestra la pantalla de error genérica y se pierde lo escrito. `app/error.tsx:7-19` dice "No pudimos cargar los **horarios**" aun si Colo estaba marcando una asistencia. Peor: un `Guardar` que sí llegó al servidor pero cuya respuesta se perdió puede repetirse (los casos de uso son idempotentes o con bloqueo, así que no duplica, pero la persona no lo sabe).
- **Arreglo mínimo (sin migración):** un hook común `useGuardedAction` sobre `attempt` (en `src/app/_sesion/`) y migrar los componentes de a uno; mensaje `NO_CONNECTION` ya existe (`attempt.ts:2`). Texto del `error.tsx` más neutro.

#### S-08 — Cuenta de correo+contraseña "pre-registrada" con el email de Colo (signup email abierto)
- **Severidad:** Medio-Bajo (negación de acceso, no escalada). **Confianza:** media: depende del comportamiento de Supabase al vincular identidades, que **no verifiqué**.
- **Bloquea:** No.
- **Evidencia:** `config.toml:182,226-234` (signup y proveedor Email habilitados, sin confirmación; producción **NO VERIFICADO**). `identity/domain/actor.ts:71` exige `app_metadata.provider === "google"`; para una cuenta creada primero por email, `provider` quedaría `"email"` y la clasificación daría `none/not_allowed` (`:78`).
- **Escenario:** alguien registra `BARBER_EMAIL` con correo+contraseña antes de que Colo entre por Google; si Supabase vincula las identidades, el `provider` principal podría quedar en `"email"` y Colo **no** entraría como barbero. Para Colo sería un bloqueo, no una puerta de entrada.
- **Arreglo mínimo:** el mismo de S-03(a): deshabilitar el proveedor Email en producción. Alternativa de código: comprobar `app_metadata.providers` (lista) en vez de `provider`.

#### S-09 — La verificación de existencia de teléfono permite enumerar clientes (oráculo)
- **Severidad:** Medio-Bajo. **Confianza:** alta (mismo mecanismo que S-05).
- **Evidencia:** respuesta distinta `PHONE_HAS_ACCOUNT` vs. éxito en `saveGuestContact` (`use-cases.ts:150`) y en `saveProfile` (`:76`).
- **Escenario:** un invitado prueba celulares y distingue "tiene cuenta" / "es cliente cargado" / "no existe". En una barbería con pocos cientos de clientes, es enumerable con el límite de invitados saltable (S-03).
- **Arreglo mínimo:** se resuelve junto con S-05 (respuesta uniforme). **Sin migración.**

### BAJO

- **B-01 — `sw.js` `sameOrigin` acepta `/\evil.com`.** `public/sw.js:18-21` solo rechaza `//`; el navegador normaliza `\` a `/`. La URL del push la arma el servidor y la base exige `like '/%' and not like '//%'`, así que **hoy no es explotable** (confianza alta). Endurecer: comparar `new URL(u, self.location.origin).origin === self.location.origin` y si no, `/`. Hay tests del SW en `tests/sw/`.
- **B-02 — `IP_HASH_PEPPER` no está documentada en `.env.example`.** `server/customers.ts:49-50` lanza error en producción si falta: "Entrar como invitado" fallaría. Aparece solo en `docs/diseno/03-backend.md:268` y `shared/config/env.ts:44` (mínimo 32 caracteres). **Verificar que esté cargada en Vercel Production** (no estaba en la lista de variables que me pasó el coordinador). Agregarla al `.env.example` (archivo versionado, sin valores).
- **B-03 — CI instala `vercel@latest` sin fijar versión.** `.github/workflows/ci-cd.yml:150` `npm install --global vercel@latest` en el job que tiene `SUPABASE_DB_URL` y `VERCEL_TOKEN`: riesgo de cadena de suministro. Fijar versión. **AGENTS.md: preguntar antes de tocar `.github/`.**
- **B-04 — Validación de entrada desigual en acciones de Colo.** Ajustes usa zod con límites parciales; el resto valida con `typeof`/`slice` en la acción y el caso de uso real (los ids se validan con regex UUID en los stores). No encontré inyección de SQL (todo parametrizado; `sql` solo con fragmentos estáticos) ni XSS (`dangerouslySetInnerHTML` solo en `app/layout.tsx:46`, script de tema constante cuyo hash está en la CSP). Riesgo real: bajo; es consistencia.
- **B-05 — RLS nominal.** Las tablas `app.*` tienen RLS activada con `policy app_server_all using (true)` para `app_server`; la autorización por fila es solo de la aplicación. Es coherente con el diseño (el esquema no está expuesto a `anon/authenticated`), pero si algún día se expone `app`, no hay segunda barrera. Defensa en profundidad, **no** acción para el sábado.
- **B-06 — RN-05 (un turno futuro por cliente) solo lo garantiza el bloqueo de la app.** `lockCustomer` (`for update`) + `upcomingFor`; no hay constraint en la base. Correcto mientras todo pase por los casos de uso (los dos que escriben turnos lo hacen); frágil ante un script o un caso de uso futuro.
- **B-07 — Rutas de API sin tope propio.** `app/api/notifications/action/route.ts` no limita por IP (la verificación de HMAC es barata y el token es de un solo uso; el cuerpo se valida con zod `max(1000)`). `app/api/cron/tick/route.ts` no declara `maxDuration`: el reloj procesa en lotes con `limit`, pero si el plan de Vercel corta a los 10 s (**I am assuming**, verificar el plan contratado) un tick largo se interrumpe; es idempotente, así que el siguiente minuto retoma.
- **B-08 — Sin `global-error.tsx` ni `not-found.tsx` propios.** `app/error.tsx` no filtra stack ni mensajes técnicos (bien). Falta pulido: textos "No pudimos cargar los horarios" en cualquier pantalla (ver S-07).
- **B-09 — `enterAsGuest` no es atómico.** `use-cases.ts:95-100` cuenta intentos y después registra; dos pedidos simultáneos pueden ver `recent < 5` los dos y pasar. Impacto: 1-2 intentos de más. Solo relevante junto con S-03.
- **B-10 — Informativo, sin acción:** `supabase/seed.sql` crea las cuentas demo con contraseña fija **solo** con `supabase db reset` local (su propio comentario lo declara); no corre en producción. La CA raíz de Supabase embebida (`shared/db/supabase-ca.ts`) vence el 2031-04-26 según el comentario del archivo (no lo verifiqué contra el certificado); se reemplaza con `DATABASE_CA_CERT`.

---

## 4. Lo que está bien (con evidencia)

- **Esquema `app` cerrado a la API pública:** `revoke all on schema app, stats from public, anon, authenticated` y *default privileges* revocados (`supabase/migrations/20261121150000_base.sql:20-29`); `config.toml:14` solo expone `public` y `graphql_public`. `app_server` con permisos mínimos (sin `delete` en turnos, clientes, servicios ni ajustes).
- **Sesión:** `getActor()` es la única lectura de sesión y usa `getClaims()` (verifica firma); cookies `httpOnly`, `sameSite=lax`, `secure` en producción; si `getClaims` lanza = sin sesión.
- **Autorización de Colo:** primer renglón de cada caso de uso (ver matriz) y `NoAccess` sin datos en cada página.
- **Alcance por dueño** para invitados: `ownActive`/`bookedBy` (spec 005 T3).
- **Concurrencia e integridad:** exclusión `gist` `appointments_no_overlap` sobre estados activos; `FOR UPDATE` en `get()`, `lockCustomer`, `lockForDeadline ... skip locked`; `FOR SHARE` de ajustes al reservar; `guarded()` con savepoints (`shared/db/guarded.ts:10-24`); `setStatusIf` y `markLateConfirmed`/`markReminded`/`markConfirmationRequested` con `where marca is null`; `claimRun` con `on conflict do nothing`; bandeja `dedupe_key unique`; `takeDue` con `for update skip locked` + lease de 60 s; `expirePendingApprovals` idempotente.
- **Transporte y base:** TLS verificado hacia la base: sin CA no conecta, no hay forma de apagar la verificación (`shared/db/pool-config.ts:34-48`).
- **Cabeceras:** CSP con nonce + `strict-dynamic`, HSTS 2 años, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, CSP propia del service worker (`next.config.ts`, `src/proxy.ts`).
- **Enlace `/t#token`:** token en el fragmento (no viaja al servidor ni a logs), HMAC-SHA256 con 256 bits, nonce y hash con pepper en la base, `no-referrer` y `noindex`, límite de 20 fallos/10 min por IP-hash, vista limitada a nombre de pila/servicio/hora/precio (sin teléfono ni historial).
- **Comparaciones en tiempo constante** (cron, token de acción, firmas).
- **OAuth:** `/auth/google` y `/auth/callback` con destinos de lista cerrada (`GOOGLE_DESTINATIONS`), `redirectTo` armado desde headers con regex de host, `isAuthorizeUrl` exige origen de Supabase; PKCE: un código ajeno no canjea con la cookie del verificador de la víctima.
- **Vinculación de cuentas con teléfono:** queda **pendiente** hasta que Colo la aprueba (RF-18); un pendiente no mueve turnos.
- **Logs:** solo `console.warn` con códigos de error; ningún teléfono, email ni token (`git grep console.`).
- **Secretos:** solo `.env.example` está versionado (y nunca otro `.env*`, ni en el historial según `git log --diff-filter=A`). Búsqueda de patrones (`sb_secret_`, `eyJhbGciOi`, `sk_live`, `AKIA…`, claves privadas PEM) sin coincidencias reales. **Esto no reemplaza un escaneo completo con gitleaks/trufflehog**, que no corrí (requiere instalarlo).
- **Dependencias:** `npm audit --omit=dev` → **0 vulnerabilidades** (confianza alta en el resultado; es una foto del registro a la fecha de hoy, no incluye `devDependencies`; repetir antes del sábado con `npm audit`). Versiones fijadas en `package.json` para lo que importa (`@supabase/*`, `next`, `pg`, `kysely`, `zod`, `web-push`).
- **Pipeline:** `permissions: contents: read`, migraciones **antes** del deploy (si falla una, no se despliega), entorno `production` con aprobación, `SUPABASE_DB_URL` solo en ese entorno, `supabase db advisors --fail-on warn` (`ci-cd.yml:85`), hooks `pre-push` con `npm run check`.
- **Errores al usuario:** `error.tsx` no muestra detalles técnicos; los casos de uso devuelven `Result` con códigos y los textos salen de `messages.ts` en español.

---

## 5. Arreglos agrupados por archivo (para repartir sin pisarse)

**Regla de reparto:** cada grupo toca archivos distintos; un agente por grupo. Los grupos A y E tocan UI que probablemente también toque el agente de pulido: coordinar quién va primero.

| Grupo | Archivos | Hallazgos | Migración | Bloquea | Notas |
|---|---|---|---|---|---|
| **A. Apagado de demo (código)** | `src/app/ingresar/LoginForm.tsx`, `src/app/page.tsx` (:42), `src/app/ingresar/actions.ts` (:19-38), `src/app/ingresar/page.tsx`, `src/modules/customers/application/use-cases.ts` (`enterAsDemo`, opcional), tests e2e que usan la demo (`tests/e2e/login.py` y similares) | S-01 | No | **Sí** | Quitar `DEMO_USERS` del bundle; no renderizar contraseña si no hay demo; actualizar e2e |
| **A′. Apagado de demo (operación, persona)** | Vercel env, Supabase Auth, `scripts/purge-demo.mts` (solo ejecutar), SQL de `push_subscriptions` | S-01, S-02 | No | **Sí** | Ver checklist §7 |
| **B. Panel de Supabase (persona)** | Auth settings (signup email, anonymous, captcha, redirect URLs) | S-03(a,b), S-08 | No | Verificar antes del sábado | Config, no código |
| **C. Identidad del barbero** | `src/server/auth/claims.ts` (:18), `src/modules/identity/domain/actor.ts` (:71-72), `src/shared/config/env.ts` (validar `BARBER_EMAIL`), tests de identidad | S-04, S-08 (alt.) | No (opción A) / Sí (opción B) | No | Preguntar antes si se elige B |
| **D. Flujo de invitados** | `src/modules/customers/application/use-cases.ts` (`saveGuestContact`, `getOwnProfile`, `enterAsGuest`), `src/modules/customers/domain/phone-claim.ts`, `src/server/customers.ts` (:46-55), tests | S-03(c,d), S-05, S-09, B-09 | Quizá (tope/cuota) | No | Decisión de producto antes de codificar S-05 |
| **E. Errores de red del cliente** | `src/app/_sesion/attempt.ts` (+ hook nuevo en `_sesion/`), `src/app/reservar/ReservarClient.tsx`, `src/app/colo/AgendaDay.tsx`, `src/app/colo/AttendanceActions.tsx`, `src/app/turnos/InicioClient.tsx`, `src/app/perfil/Dependents.tsx`, `src/app/colo/ajustes/{Booking,Notices,Hours,Blocks,Services}Section.tsx`, `src/app/error.tsx` | S-07, B-08 | No | No | Tocan componentes de UI: coordinar con pulido |
| **F. Service worker** | `public/sw.js` (:18-21), `tests/sw/*` | B-01 | No | No | Test con `/\evil.com` |
| **G. Datos personales** | `src/modules/customers/infrastructure/customers-store.ts` (`anonymize`, :361-376), nuevo caso de uso + acción de Colo, `docs/` (runbook), migración de retención | S-06 | **Sí (probable)** | No | **Preguntar antes** (AGENTS.md: cambios de esquema) |
| **H. Documentación y CI** | `.env.example` (agregar `IP_HASH_PEPPER`), `.github/workflows/ci-cd.yml` (:150) | B-02, B-03 | No | No | `.github/` → **preguntar antes** |
| **I. Endurecimiento opcional** | `src/modules/notifications/infrastructure/notifications-store.ts` (`subscriptionsFor`), `src/app/api/cron/tick/route.ts` (`maxDuration`), validación zod uniforme en `src/app/colo/*actions.ts` | S-02 (defensa), B-04, B-07 | No | No | Después del sábado |

---

## 6. Qué NO pude verificar (límites de esta auditoría)

- Estado de **producción**: variables de Vercel, valor de `DEMO_ENABLED`, `BARBER_EMAIL`, `IP_HASH_PEPPER`; configuración de Supabase Auth/Data API; existencia de usuarios y suscripciones demo.
- `supabase db advisors` y los tests de integración (requieren Docker, que me pidieron no usar).
- Lint, tests unitarios y build (no los corrí: tarea de solo lectura).
- Escaneo completo de secretos en el historial de git (solo patrones comunes).
- Comportamiento de Supabase al vincular identidades con el mismo email (S-08): lo dejo marcado como suposición.
- Pruebas dinámicas (fuzzing, intentos de explotación reales): no hechas; todo es lectura de código.

---

## 7. Checklist para hacer a mano antes del sábado (persona)

**Apagado de la demo (bloquea):**
1. Vercel → Project → Settings → Environment Variables → Production: `DEMO_ENABLED=false` → redeploy. Probar: abrir la página en una ventana privada, no deben verse los botones de usuarios de prueba, y entrar con `colo@example.com / colo1234` debe fallar.
2. Hacer un respaldo o anotar qué hay antes de purgar. Correr `npm run demo:purge` contra producción (**no lo corrí yo**; antes de ejecutarlo, leer `scripts/purge-demo.mts` y confirmar qué borra).
3. Borrar suscripciones push de la sesión demo-barbero (S-02): `delete from app.push_subscriptions where auth_user_id in (select auth_user_id from app.demo_accounts)`, **antes** de borrar el usuario de Auth y de vaciar `demo_accounts`.
4. Supabase → Authentication → Users: borrar los 3 usuarios `@example.com`.

**Configuración de Supabase que quiero que miren (S-03, S-04, S-08):**
5. Authentication → Providers: ¿Email habilitado? ¿"Confirm email" activo? Si no se usa, deshabilitar.
6. Authentication → Sign In / Providers → "Allow anonymous sign-ins": ¿activo?, y ¿hay captcha? (Bot and Abuse Protection).
7. Authentication → Rate Limits: ¿cuánto vale "anonymous users" por hora por IP? (en local es 30: **valor aproximado**, verificar).
8. Authentication → URL Configuration: `site_url` y *Redirect URLs* solo con el dominio de producción.
9. Project Settings → Data API: confirmar que los schemas expuestos son solo `public`/`graphql_public` y que `app` **no** está en la lista.
10. `BARBER_EMAIL` en Vercel: confirmar que es una cuenta `@gmail.com` y que está escrita exacta.

**Variables de Vercel Production a confirmar (nombres, no valores):** `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, clave publicable de Supabase, `IP_HASH_PEPPER` (≥ 32 caracteres), `LINK_TOKEN_SECRET` y `LINK_HASH_PEPPER` (distintos entre sí), `ACTION_TOKEN_SECRET`, `CRON_SECRET`, claves VAPID, `BARBER_EMAIL`. Y en Supabase Vault: `app_url` y `cron_secret` (el cron `avisos-tic` solo llama si ambos están).

**Después del sábado (si hay tiempo antes):** repetir `npm audit`, correr `supabase db advisors` y un escaneo de secretos (gitleaks/trufflehog) en una máquina con esas herramientas.
