# Publicación: checklist para Gonzalo

Escrito el 2026-12-31 al cerrar la spec 009. Es una lista de pasos **en orden**. Cada paso dice quién lo hace: **[persona]** = lo hacés vos en una consola (Vercel, Supabase, GitHub, Google); **[código]** = ya está resuelto en el repositorio y solo hay que saber que existe. Nada de esto usa las claves en este archivo: de las variables se dan **solo los nombres**, nunca los valores.

## Qué es y qué no es este documento

- Es la suma de lo que dejaron las specs 001 a 011, la auditoría de seguridad (`docs/auditorias-2026-12-31/audit-seguridad.md` §7) y la T10 de la 009. **No reemplaza** el instructivo de cada `tasks.md`: los pasos largos (por ejemplo, Google Cloud) siguen ahí y acá se apuntan.
- **No pude verificar el estado real de producción** (no tengo acceso a Vercel, Supabase ni GitHub). Todo lo que sigue sobre qué hay configurado sale de los documentos del repositorio y puede estar desactualizado: **verificalo vos en la consola** antes de darlo por cierto.
- **Supuesto (I am assuming):** "PR A" es la rama `claude/awesome-darwin-v8fhlh` (endurecimiento y pulido, con el ingreso nuevo) y "PR B" es `spec/009-fidelizacion`. En git, la rama de la 009 **contiene** todos los commits de la rama A (0 faltan) más los de la 009. No miré GitHub (no usé `gh`), así que **fijate cuáles son los PR reales y su estado**.

## Un conflicto de orden que tenés que resolver primero

Varias tareas [persona] viejas se prueban **con las cuentas de prueba** (Colo demo y los dos clientes): 001 T10, 004 T9, 004c T5, 005 T10, 006 T10 (secretos VAPID, Vault y celulares), 007 T9 (reloj) y 008 T10 (marcar Asistió en producción). La 011 T8 a T11 (Google) es la salida para probar **sin** la demo. **Si apagás la demo antes de hacerlas, ya no las podés hacer con esas cuentas.** Opciones: (a) hacerlas antes de apagar la demo, o (b) hacerlas con cuentas de Google reales de allegados una vez andando el ingreso con Google. Cualquiera de las dos sirve; lo que no sirve es apagar la demo y olvidarse de que esas pruebas quedaron pendientes.

---

## Parte 1. Antes de mergear

### 1.1 [persona] Consulta previa en la base de producción (solo lectura)

La migración `supabase/migrations/20261230100000_loyalty.sql` **rechaza** (y el deploy se corta, sin dejar nada a medias) si en producción hay un turno Asistió con `final_price_cents <> price_cents` de un invitado que se registró solo. La 008 no debería producirlo, pero **no lo pude comprobar**.

1. Abrí `specs/009-fidelizacion/t2-consulta-previa.sql` y corrélo contra producción con una conexión de **solo lectura** (SQL Editor de Supabase, por ejemplo). Es solo `select`; no cambia nada.
2. Mirá estas columnas: `total`, `de_invitados`, `de_invitados_que_no_sumaran`, `de_prueba`, `con_turno_movido`, `con_precio_final_distinto`.
3. **`con_precio_final_distinto` tiene que dar 0.** Si da más de 0, o si `con_turno_movido` da más de 0, **no mergees**: anotá los números y pasáselos a quien coordina.
4. Si `total` es mayor que 0, la migración los rellena con descuento 0 y los cuenta como visitas según el rol **actual** del cliente (riesgo R-12). `MEMORY.md` dice que en producción solo hay datos de prueba: **verificalo con esta consulta**, no lo des por cierto.

### 1.2 [persona] Las ocho decisiones de la 009

Están en `specs/009-fidelizacion/spec.md`, sección "Decisiones que necesita Gonzalo antes de mergear". Cada una tiene un valor **por defecto**, que es lo que está implementado. Si aceptás el defecto, no hay que hacer nada; si no, **avisá antes de mergear** (se cambia la spec y el código, no el despliegue).

| Decisión | Pregunta | Por defecto (lo que está hecho) |
|---|---|---|
| S-1 | ¿"4.º corte del mes" vale solo en el 4.º, o del 4.º en adelante? | Solo el 4.º |
| S-4 | ¿Los beneficios activos pueden sumar más de 100 %? | No: el máximo es 100 % |
| S-7 | ¿Los clientes que carga Colo a mano (sin cuenta) acumulan visitas y reciben descuentos? | Sí (solo el invitado que se registró solo no) |
| S-10 | ¿El cumpleaños lleva barra de progreso? | No: es un estado con ícono y palabra |
| S-12 | ¿Los tres beneficios nacen activos al desplegar? | Sí: 4.º corte del mes 10 %, corte n.º 10 15 %, cumpleaños 15 % (3 días antes y 3 después) |
| S-15 | ¿Se avisa el cumpleaños a una persona bloqueada? | No |
| S-18 | ¿Se cargan a mano las visitas anteriores a la app? | No: los clientes de siempre arrancan en "0 de 10" |
| S-20 | ¿Se cobra lo calculado al marcar Asistió o lo mostrado al reservar? | Lo calculado al marcar |

- **S-12 y S-18 conviene hablarlos con Colo antes**: con S-12 activos, desde el primer día los clientes reales ven descuentos; con S-18 en "no", un cliente de hace años no tiene su "corte 10" aunque venga hace tiempo.
- **Si S-12 pasa a "que nazcan apagados", hay que editar la migración ANTES de mergear**: en el `insert` de la semilla de `benefit_rules` hay que poner `deactivated_at = now()` (hoy no lo lleva). Una vez aplicada en producción, la migración no se edita (se escribiría una nueva). Avisá y lo hace un agente; no lo hagas a mano sin revisar el test `loyalty-schema.test.ts` ("trae la semilla de los tres beneficios, activos").
- **Una pregunta más, no bloqueante: riesgo R-14.** Dos marcas **a la vez** de turnos **distintos de la misma persona** (por ejemplo, Colo y Colo demo marcando al mismo tiempo) podrían no verse entre sí y perder o repetir un "corte n.º N". Es una **sospecha no confirmada con un test** y el plan la acepta (`plan.md` §4.2). Decidí si te alcanza (con una sola persona marcando es muy improbable) o si se pide bloquear la fila del cliente al marcar.

### 1.3 [persona] Decidir si se mergean A y B juntos o por separado

**Por qué importa:** la rama A cambió la pantalla de ingreso y tiene el texto "Así vas sumando visitas para tus descuentos" (`src/app/page.tsx`, línea 46 en esa rama). Ese texto **promete** los descuentos que existen recién con la 009. Si A se despliega sola, el ingreso promete algo que todavía no anda.

- **Opción 1 (lo que recomiendo, según lo que supongo de A y B):** mergear B, que ya incluye A: un solo despliegue y una sola aprobación del entorno `production`. Contra: B es más grande y todo se prueba junto.
- **Opción 2:** mergear A y B por separado, pero **no aprobar** el `deploy` de A en `production` hasta que B esté lista, así el texto nunca se publica sin la función. Contra: A trae arreglos de seguridad (por ejemplo, que las contraseñas de las cuentas de prueba no queden en el paquete que baja el navegador), y retrasarla es **un costo de seguridad**: con el repositorio como está, mientras no se despliegue la corrección sigue la versión vieja.
- **Opción 3:** cambiar ese texto por uno neutro en A (un cambio de una línea que haría un agente). Es una decisión de producto tuya; **no la tomé**.

Verificá primero con `git log origin/main..<rama>` o en GitHub que A y B son lo que supongo.

### 1.4 [persona] Elegir la ventana de despliegue (riesgo R-11)

El pipeline migra **antes** de desplegar el código. Durante ese lapso, la versión **vieja** de la app corre contra la base **nueva**, y **marcar Asistió o corregir una marca falla** con "No se pudo guardar. Probá de nuevo." (no queda nada a medias). El lapso es de **minutos, sin medir**: medilo en este despliegue y anotalo.

- Mergeá **fuera de los horarios en que Colo marca turnos** y avisale antes.
- Esto no corrompe datos; solo se traba esa acción por un rato.

---

## Parte 2. Mergear

Todo esto es [persona] salvo lo marcado.

1. Que el PR tenga `npm run check` en verde en GitHub Actions (jobs `checks` e `integration`; el segundo corre `supabase db advisors --fail-on warn`). **[código]**: esto lo corre el pipeline; **no se corrió en esta pasada** (ni `build` ni integración).
2. Mergeá el PR. **No hagas push directo a `main`** (está protegida).
3. En GitHub Actions, el job `deploy` **pide tu aprobación** en el entorno `production`. Antes de aprobar, mirá el paso "Migraciones pendientes" (es un `--dry-run`): tiene que listar solo lo esperado (`20261230100000_loyalty.sql`, y las de la rama A si no estaban).
4. **[código]** Las migraciones las aplica el pipeline con `supabase db push` **antes** de desplegar; si una falla, no se despliega. **Nunca las apliques a mano** en producción: la tabla de historial no las registra y el próximo deploy choca con "ya existe" y se corta (pasó con `20261225100000`; el arreglo está en `MEMORY.md`).
5. Si el deploy se corta en las migraciones: **no insistas ni toques la base**; guardá el mensaje del paso y pasáselo a quien coordina.
6. Confirmá que `SUPABASE_DB_URL` existe en el entorno `production` de GitHub: si falta, el pipeline **omite** las migraciones y despliega igual (avisa con una nota). En ese caso la app nueva correría contra la base vieja: **verificalo en el log del paso "Comprobar configuración de la base"**.

---

## Parte 3. Después del merge, antes de abrir la app a clientes reales

### 3.1 [persona] Apagar la demo

Hacelo **después** de las pruebas viejas que usan esas cuentas (ver "Un conflicto de orden" arriba).

1. Vercel → Project → Settings → Environment Variables → **Production**: `DEMO_ENABLED=false` y **redeploy**. Probalo: en una ventana privada no tienen que verse los botones de usuarios de prueba, y entrar con una cuenta de prueba tiene que fallar. **[código]**: los botones solo existen con `DEMO_ENABLED`; las credenciales viven en un solo archivo del servidor (`src/server/auth/demo-logins.ts`) y `tests/demo-bundle.test.ts` falla si llegan al paquete del navegador.
2. Simulacro del borrado (no borra nada; muestra cuántas filas tocaría): `PURGE_DATABASE_URL="<conexión de postgres>" npm run demo:purge`. Leé la lista antes de seguir.
3. Borrado real: el mismo comando con `-- --confirmar` (`npm run demo:purge -- --confirmar`). Corre **en una sola transacción**: si un paso falla, se deshace entero. **[código]** Incluye las suscripciones push de las sesiones de prueba (Colo demo incluido) antes de borrar las cuentas, que era el hallazgo S-02 de la auditoría: sin eso, ese celular seguiría recibiendo los avisos reales de la barbería. Lo vi en `scripts/purge-demo.mts` (paso `push_subscriptions`); la corrida real contra producción **no la hice**.
4. Supabase → Authentication → Users: **borrá a mano** los 3 usuarios `@example.com` (el script no toca Auth; te lo recuerda al final).
5. Después, `app.demo_accounts` y los clientes de prueba tienen que quedar vacíos (el simulacro de nuevo debería dar todo 0).

### 3.2 [persona] Revisar Supabase (hallazgos S-03, S-04, S-08 de la auditoría)

Mirá y anotá lo que ves; si algo no es como abajo, arreglalo o avisá.

1. Authentication → Providers: **¿Email está habilitado? ¿"Confirm email" está activo?** Si no se usa, deshabilitalo.
2. Authentication → Sign In / Providers → **"Allow anonymous sign-ins"**: ¿activo? Si lo está (el invitado de un toque lo usa), ¿hay captcha (Bot and Abuse Protection)?
3. Authentication → Rate Limits: ¿cuánto vale "anonymous users" por hora por IP? En local es 30 (valor **aproximado**, verificá el de producción).
4. Authentication → URL Configuration: `Site URL` y *Redirect URLs* **solo con el dominio de producción**. Para Google: `https://barber-colo.vercel.app/auth/callback` (lo dice la 011).
5. Project Settings → Data API: los schemas expuestos tienen que ser solo `public` y `graphql_public`; **`app` no debe estar**.

### 3.3 [persona] Variables de Vercel (solo nombres; nunca pegues valores acá ni en un chat)

En Vercel → Settings → Environment Variables → **Production**, confirmá que existen (y que no están vacías):

| Variable | Qué tener en cuenta |
|---|---|
| `DATABASE_URL` | Conexión de la app (usuario `app_server`). `DATABASE_CA_CERT` es opcional |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Públicas por diseño |
| `BARBER_EMAIL` | **Tiene que ser un Gmail** y estar escrito exacto (RF-16 de la 011). Solo en Production |
| `IP_HASH_PEPPER` | **Al menos 32 caracteres. Vacía, la app se cae.** Está en `src/shared/config/env.ts`, no en `.env.example`: no te guíes solo por ese archivo |
| `LINK_TOKEN_SECRET`, `LINK_HASH_PEPPER` | 32 o más caracteres y **distintos entre sí** (enlaces `/t`) |
| `ACTION_TOKEN_SECRET`, `CRON_SECRET` | `CRON_SECRET` de 32 o más caracteres |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Para el push |
| `DEMO_ENABLED` | `false` después del paso 3.1 |

Y en **Supabase → Vault**: `app_url` y `cron_secret` (el mismo valor que `CRON_SECRET`). El cron `avisos-tic` (cada minuto) **solo llama si ambos están**; sin ellos no hay avisos ni cumpleaños. Ver `specs/006-pwa-notificaciones/tasks.md` T10 para crearlos.

### 3.4 [persona] Google

- La 011 T8 a T10 (Google Cloud, Supabase, Vercel) y T11 están en `specs/011-ingreso-google/tasks.md`: no las repito. Dos cosas que hay que saber: mientras la app de Google esté **"En prueba"**, **solo entran los usuarios de prueba que cargaste** en la pantalla de consentimiento (cualquier otro recibe un error de Google); y `BARBER_EMAIL` con una cuenta que no es Gmail no reconoce a Colo.
- **No lo verifiqué**: depende de consolas que no veo.

---

## Parte 4. Prueba en producción

### 4.1 [persona] Con qué cuentas

- Con **cuentas de Google reales de allegados** (vos, Colo y gente que sepa que es una prueba). **No uses clientes reales** de Colo para probar.
- Mientras la demo siga encendida, podés usar sus cuentas; **apagala antes de abrir a clientes**.

### 4.2 [persona] Qué probar de la 009 (resumen de la T10 de `tasks.md`, que tiene el detalle)

1. **Ajustes → Beneficios** (`/colo/ajustes#beneficios`, como Colo): los tres, todos Activos ("4.º corte del mes · 10 %", "Corte n.º 10 · 15 %", "Cumpleaños · 15 % · 3 días antes y 3 después").
2. Cambiá "Corte n.º 10" a 95 %: tiene que dar "Los beneficios activos no pueden sumar más de 100 %. Con este sumarían 120 %" (95 + 10 + 15) y **no guardar**. Si guardó, avisá. **Dejalo en 15 %.**
3. **Como cliente:** Inicio, tarjeta **Tus beneficios** "0 de 4 cortes este mes" y "0 de 10 cortes". En Reservar, con persona, servicio y día elegidos (sin horario), el resumen muestra el precio sin descuento.
4. **Marcar un turno como Asistió** (Colo): el aviso dice **"Cobrar $ 18.000"** (un Corte sin descuento) y sigue a la vista al cambiar de pestaña; la ficha muestra base, descuento 0 y final. Si esa persona ya tiene visitas, **"Cobrar $ 16.200" puede ser correcto**: es el 4.º corte del mes o el n.º 10 (mirá el detalle). Un Claritos no suma.
5. **La T10 de la 008** (marcar Asistió en producción) tiene que estar hecha antes de este paso; si no, hacela primero.
6. **Cumpleaños (cuidado).** Solo en **tu propia cuenta** (o una de prueba): cargá **la fecha de hoy** como cumpleaños. Inicio tiene que decir "Tu corte tiene 15 % de descuento hasta el …". El aviso llega a la campana **a partir de las 10:00** (hora de Buenos Aires). Después **borrá el cumpleaños de prueba**.

### 4.3 [persona] Qué NO probar con datos reales

- **No cargues un cumpleaños inventado en la cuenta de un familiar o cliente real:** el aviso es un **push de verdad** a su celular y, si Colo marca Asistió un turno suyo dentro de la ventana, **se gasta el descuento de ese cumpleaños** (uno por cumpleaños).
- **No marques Asistió turnos de clientes reales para "ver cómo anda"**: el cobro y las visitas quedan registrados (y se pueden corregir solo hasta 48 h después).
- **No se puede probar** el 4.º corte del mes en producción (la app no deja marcar turnos que no empezaron ni cargarlos en el pasado). Está probado en el e2e local (T9a).

### 4.4 [persona] Interruptor de emergencia

Si algo sale mal con un cobro: **Ajustes → Beneficios → apagá los tres.** La liquidación vuelve al precio base, como antes de la 009 (los turnos ya marcados no cambian). No toques la base.

---

## Lo que no se pudo verificar (decí "no sé" y andá a mirar)

| Qué | Por qué no |
|---|---|
| Push real en celulares (Android e iPhone) | Solo hay pruebas con Chromium; el push real necesita un celular. La 006 T10 sigue pendiente |
| iPhone y Safari en pantalla completa | No hubo un iPhone. La barra inferior usa `env(safe-area-inset-bottom)`; si queda pegada al borde, probar `viewportFit: "cover"` (ver `MEMORY.md`) |
| Aviso de cumpleaños con el reloj real | Los e2e antes de las 10:00 lo dejan "PENDIENTE HUMANO"; en T9a se probó con una copia de la app con la hora adelantada. Se confirma después de las 10:00 con el reloj de producción |
| Tiempo del despliegue entre migración y código (R-11) | Sin medir |
| Tiempos en producción de las pantallas nuevas | RNF-4 se midió solo en local con 4G simulado (0,21 a 0,39 s) |
| Contrastes y 52 px en un navegador real | Se midieron con un script propio, no con una auditoría |
| Mutaciones y métricas de calidad (`tools/ub/`) | No existe `tools/ub/` en este entorno: crapper, dryer y mutator reales no se corrieron |
| `npm run build`, integración, e2e y `advisors` sobre el estado final | No corrieron en esta pasada (la base y Docker los usaba otro agente); los corre el CI del PR |
| Google "En prueba" y su lista de usuarios | Es una consola que no veo |
| Que en producción solo haya datos de prueba | Lo dice `MEMORY.md`; lo comprueba la consulta del paso 1.1 |

## Orden resumido

1. Consulta previa (1.1) y las ocho decisiones (1.2); decidir A y B (1.3) y la ventana (1.4).
2. Pruebas viejas con la demo (si faltan), mergear (Parte 2).
3. Variables, Vault y Supabase (3.2 y 3.3), Google (3.4).
4. Prueba en producción con cuentas reales de allegados (Parte 4).
5. Apagar y borrar la demo (3.1) y abrir a clientes.
