# Validación base — barber-colo (2026-12-30)

Rama `claude/awesome-darwin-v8fhlh` (= `main`, último commit `18a3bd5`). Node v22.24.0, npm 10.9.9, Python 3.13.18, Playwright 1.63.0 (venv), Chromium 159 de `/opt/pw-browsers`, Supabase CLI 3.3.0 (del package-lock), Docker 29.10.2 (cgroup v1).
**No se tocó código del producto ni se hizo ningún commit.** `git status --short` quedó vacío al empezar, al terminar la pasada de e2e y al cerrar. Solo hay ignorados: `.husky/_/`, `.next/`, `next-env.d.ts`, `node_modules/`, `supabase/.branches/`, `supabase/.temp/`, `tsconfig.tsbuildinfo`.

## Resumen

- **Fallas reales del producto: ninguna.** Todo lo que corrí pasó.
- **Una falla de las pruebas (no del producto), reproducible:** `tests/e2e/avisos.py` falla (2 chequeos) si corre *después* de otros scripts sobre la misma base; solo no falla en base recién reseteada. Detalle abajo.
- Dos pasadas completas de e2e, con resultados idénticos (mismo conteo de ✓ en cada script): sin flaky observado.
- No corrí: nada de lo corrible en local quedó afuera. Lo no corrible (producción real, push real en celulares, Google real) está en la sección "No corrible".

## 1. `npm run check` (lo que corre el CI en el job `checks`)

Corrí los cuatro pasos por separado, en el mismo orden y con los mismos comandos que `check` (`lint && typecheck && test && build`), para medir cada uno. No corrí el alias `npm run check` de una sola vez (es exactamente esa cadena). Sin variables de entorno, como en el CI.

| Paso | Resultado | Tiempo | Evidencia |
|---|---|---|---|
| `npm run lint` (`eslint --max-warnings=0`) | ✓ | 10,4 s | sin salida de errores |
| `npm run typecheck` (`next typegen && tsc --noEmit`) | ✓ | 8,6 s | |
| `npm test` → `vitest run` | ✓ 120 archivos, 1376 tests | 6,9 s | |
| `npm test` → `test:tz` (UTC y Asia/Tokyo, solo `src/`) | ✓ 115 archivos, 1349 tests, ×2 zonas | 2 × ~5,9 s | total `npm test`: 20,1 s |
| `npm run build` | ✓ 26 páginas, 0 advertencias | 18,5 s | `✓ Compiled successfully in 7.8s`, `Finished TypeScript in 8.6s` |

Logs: `/tmp/claude-0/s/057358231432/scratchpad/logs/{lint,typecheck,test,build}.log`.

## 2. Base local, migraciones, integración, advisors, tipos

| Paso | Resultado | Tiempo |
|---|---|---|
| `dockerd` (había que levantarlo: `/var/run/docker.sock` no existía, 0 imágenes) | ✓ en ~12 s | |
| `npm run db:start` (primera vez: bajó las imágenes de ghcr/ecr por el proxy) | ✓ aplicó las 19 migraciones y el seed | 1 min 12 s |
| `npm run db:reset` (migraciones desde cero, puerto 54332) | ✓ 19 migraciones (`20261121150000_base` … `20261225100000_link_approval`) + `seed.sql` | 10 s |
| `npm run test:integration` | ✓ 19 archivos, 149 tests | 7,4 s |
| `npx supabase db advisors --fail-on warn` (comando exacto del workflow) | ✓ `No issues found` | 0,9 s |
| `npm run db:types` + `git diff` de `src/shared/db/types.ts` | ✓ sin cambios (21 tablas; el archivo está al día). No hizo falta restaurarlo | 0,5 s |
| `npm run db:start` con la base ya arriba | ✓ idempotente (0,9 s) | |

Orden del CI: `db:start` → tipos → integración → advisors; yo corrí reset → integración → advisors → tipos. Mismo resultado esperable.

## 3. e2e (`tests/e2e/*.py`) contra `next start` + base local

Preparación: `npm run build` **con** las variables locales (las `NEXT_PUBLIC_*` se incrustan en el build) y `next start -p 3100`; `alter role app_server password 'local-test-only'`; `DEMO_ENABLED=true`, `IP_HASH_PEPPER`, `LINK_TOKEN_SECRET`/`LINK_HASH_PEPPER` (distintos, 32+), `CRON_SECRET`, `ACTION_TOKEN_SECRET` y un par VAPID generado con `npx web-push generate-vapid-keys` (todo local, inventado; en `…/scratchpad/env.sh`). Python: venv en `…/scratchpad/venv` con `playwright==1.63.0` y `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers`.

Tiempos y conteos de la **pasada 2** (con reset de la base entre grupos); la pasada 1 dio los mismos conteos salvo `avisos.py` (ver abajo). "✓" = chequeos que imprimen `✓`; los `speed_*` informativos no tienen chequeos propios.

| Script | Resultado | ✓ / ✗ | Tiempo | Nota |
|---|---|---|---|---|
| `login.py` | ✓ | 16 / 0 | 12,6 s | |
| `csp.py` | ✓ | 4 / 0 | 3,4 s | |
| `speed_login.py` | ✓ | 3 / 0 | 31,3 s | ingreso 523 ms (lím. 2000), invitado 932 ms (lím. 1500), guardar perfil 408 ms (lím. 1000), con 4G lento y CPU 4× |
| `avisos.py` | ✓ **solo en base limpia** | 31 / 0 | 16,8 s | ver "Falla de las pruebas" |
| `booking.py` | ✓ | 6 / 0 | 4,3 s | |
| `google.py` | ✓ | 33 / 0 | 4,3 s | solo lo que no necesita Google real |
| `ajustes.py` | ✓ | 26 / 0 | 25,6 s | abrir Ajustes 829 ms (lím. 1500), guardar 471 ms (lím. 1000) |
| `turnos.py` | ✓ | 24 / 0 | 42,3 s | ingreso 517 ms, reservar 441 ms |
| `a_cargo.py` | ✓ | 19 / 0 | 18,2 s | |
| `pestanas.py` | ✓ | 18 / 0 | 35,6 s | |
| `speed_pestanas.py` | ✓ (exit 0, informativo) | — | 9,5 s | peor 100 ms, mediana 16 ms |
| `speed_cliente.py` | ✓ (exit 0, informativo) | — | 13,4 s | peor 422 ms (primera visita de /perfil y /reservar), mediana 11 ms |
| `agenda_fresca.py` | ✓ | 1 / 0 | 5,2 s | |
| `manuales.py` | ✓ | 38 / 0 | 34,3 s | incluye lo "solo local" (vinculación automática y aviso a Colo, RF-18) |
| `confirmacion.py` | ✓ | 20 / 0 | 12,7 s | reloj `/api/cron/tick` con `CRON_SECRET` |
| `asistencia.py` | ✓ | 26 / 0 | 17,8 s | |
| `speed.py` | ✓ (1 sola corrida, después de las dos pasadas) | 4 / 0 | 44,9 s | carga 529 ms (lím. 2000); cambiar servicio **130 ms (lím. 200)**, día 93 ms, semana 115 ms |
| `capturas.py` | ✓ genera 24 PNG | — | 32 s | ver sección 4 |

Total de chequeos con ✓ en una pasada: 265 (más `speed.py`: 269). Ningún ✗ salvo `avisos.py` en la pasada 1.

### Falla de las pruebas (no del producto): `avisos.py` es dependiente del orden

En la pasada 1 (la corrí última, después de los otros 15 scripts sobre la misma base) falló con 2 ✗:

1. `RF-36: la agenda marca 'Sin avisos'` (`tests/e2e/avisos.py:129-130`). El chequeo busca el nombre `Cliente de prueba 1|Cliente Uno`, pero `login.py` renombra a esa cuenta (en la base quedó `Martín 2 (demo)`, de `speed_login.py`).
2. `RF-15: al abrir la ventana quedan leídos` (`tests/e2e/avisos.py:160`). La campana de Colo arrancaba con **27 sin leer** (acumulados por `turnos.py`, `a_cargo.py`, etc.) y la ventana muestra y marca solo los últimos 8 (`src/app/avisos/actions.ts:10` `POPOVER_ITEMS = 8`; `src/app/avisos/Bell.tsx:235-240`). Esto es lo que dice la spec 006 (RF-14/RF-15: "quedan leídos los que muestra"), así que el producto se comporta como está especificado; el script supone que Colo tiene ≤ 8 sin leer.

Prueba de que no es el producto: `supabase db reset` + `avisos.py` solo → 31 ✓, 0 ✗ (dos veces: justo después de la pasada 1 y dentro de la pasada 2). El log de la corrida que falló no se conservó (se sobrescribió); la salida está citada arriba. En la pasada 2, con reset antes de `avisos.py`, pasó.
El README (`tests/e2e/README.md:35-36`) avisa que `login.py`/`csp.py`/`speed_login.py` quieren la base sin clientes, pero no dice que `avisos.py` también necesita base limpia. Orden que pasa todo (usado en la pasada 2): reset → `login`, `csp`, `speed_login` → reset → `avisos` → reset → el resto.

### Fallas de entorno (no del producto) y contexto

- `dockerd` no estaba corriendo y no había imágenes: hubo que levantarlo y esperar los pulls (ya documentado en MEMORY.md). Funcionó por el proxy.
- Límite de invitados: `app.guest_attempts` llegó a 5/5 después de `a_cargo.py` en la pasada 1. No rompió nada porque los scripts siguientes no entraron como invitado sin antes hacer `delete from app.guest_attempts` (lo hice antes de cada script desde `pestanas.py`; en la pasada 2, antes de todos). Cualquier corrida encadenada sin limpiar fallaría al sexto invitado.
- Ruido del proxy: `eu.i.posthog.com:443` bloqueado (403). Es telemetría del CLI de Supabase/Next; inofensivo.
- `capturas.py` y los demás scripts escriben en `/tmp/shots` (fuera del repo, no ensucia git).

### Observaciones que no son fallas

- `speed.py`: "cambiar de servicio" dio 130 ms contra un límite de 200 ms con CPU 4× más lenta. Margen finito (~35 %); en una máquina más lenta podría ser flaky. Una sola medición.
- `speed_pestanas.py` y `speed_cliente.py` no tienen chequeos: siempre terminan con exit 0, solo imprimen tiempos.
- `.next/` quedó con el último build hecho **con** las `NEXT_PUBLIC_*` locales incrustadas (URL de Supabase 127.0.0.1:54321). Para otro build limpio, `npm run build` de nuevo (el del paso 1 fue sin variables, como el CI).
- La pantalla de ingreso muestra "Modo de prueba" con los 3 botones demo (`DEMO_ENABLED=true` local). Es lo que el pedido original dice que hay que apagar antes del sábado: no es una falla, es una tarea pendiente.
- En las capturas locales, la agenda de Colo muestra "Los avisos automáticos están detenidos" (no hay reloj de cron en local; esperado, `confirmacion.py` lo prueba) y una tarjeta "Los avisos están bloqueados" (Chromium sin pantalla niega el permiso de notificaciones). Son artefactos del entorno, no de producción.
- En las capturas de página completa móvil, la barra inferior aparece a mitad de la imagen: es un artefacto de `full_page` con elementos `fixed`.

## No corrible en local (o no corrido)

- Push real en celulares: `avisos.py` imprime "Chromium sin pantalla no pudo suscribirse al servicio de push: RF-6 y RF-9 quedan para T10" (también en la pasada 2). Es decir, RF-6 (activar avisos) y RF-9 (aviso de prueba) **no se ejercieron**; quedan para prueba manual en celulares (T10 de la 006). No lo verifiqué.
- Google real (pantalla de Google, vuelta con cuenta real, rol de Colo con `BARBER_EMAIL`): `google.py` solo cubre lo automatizable; el resto es manual en producción (T11 de la 011). El usuario dijo en la conversación que lo probó y anda; yo no lo pude verificar.
- Despliegue real (Vercel, `supabase db push` a producción, Vault/cron real con `CRON_SECRET` de producción): no corrido ni verificable desde acá.
- Contra producción (`turnos.py URL`, `ajustes.py URL`, `manuales.py URL`, etc. aceptan URL): no corrí ninguno contra producción.
- `ub-mode` (crapper/dryer/mutator): no corrí (no estaba en el alcance y `tools/ub/` no existe en este entorno, según MEMORY.md).

## Capturas (para la revisión de diseño)

Todas en `/tmp/claude-0/s/057358231432/scratchpad/capturas/` (sin errores de consola/página durante la captura). Datos: el cliente 1 ("Cliente Uno") y el cliente 2 ("Cliente Dos") reservaron un corte cada uno el viernes 1 de enero; Colo con avisos sin leer. Claro, página completa salvo la campana.

**Mi script** (`…/scratchpad/capturas_diseno.py`), móvil 390×844 (`movil-390--*`) y escritorio 1440×900 (`escritorio-1440--*`), 14 pantallas cada uno = 28 PNG:
`01-ingreso`, `02-turnos-vacio` (inicio de cliente sin turno), `03-reservar-inicial`, `04-reservar-elegido` (con resumen), `05-turnos-con-turno`, `06-perfil`, `07-avisos-cliente`, `08-colo-campana-abierta` (solo viewport), `09-colo-agenda-hoy`, `10-colo-agenda-dia-con-turnos`, `11-colo-clientes`, `12-colo-ficha`, `13-colo-ajustes`, `14-avisos-colo`.

**`tests/e2e/capturas.py` sin cambios** (360×800 y 1440×900, claro y oscuro; 24 PNG) en `…/capturas/capturas-py/`: `turnos`, `reservar`, `perfil` (cliente de prueba 1) y `colo`, `colo-clientes`, `colo-ajustes` (Colo), `-{360,1440}-{light,dark}.png`. Original en `/tmp/shots/capturas/`. No cubre ingreso, avisos ni ficha; por eso mi script.

## Cómo reiniciar todo (un solo bloque)

Estado en que lo dejé: `dockerd` corriendo; base local arriba en 54332 (db, rest, auth, kong), recién reseteada (0 clientes, 0 turnos, 3 cuentas demo del seed) y con `app_server` = `local-test-only`; **app detenida** (nada escucha en 3100). Si hay que repetir desde cero (ej. después de que se cierre el entorno):

```bash
# 1) Docker y base local
pgrep dockerd >/dev/null || { nohup dockerd > /tmp/dockerd.log 2>&1 & sleep 12; }
cd /home/user/barber-colo-app
npm run db:start                 # idempotente; la primera vez baja imágenes (~1 min 12 s)
npm run db:reset                 # migraciones desde cero + seed (≈10 s)
psql postgresql://postgres:postgres@127.0.0.1:54332/postgres -qc "alter role app_server password 'local-test-only'"

# 2) Variables locales (inventadas, sin secretos reales) + build + app en :3100
source /tmp/claude-0/s/057358231432/scratchpad/env.sh   # si no existe: ver nota abajo
npm run build
fuser -k 3100/tcp 2>/dev/null; nohup npx next start -p 3100 > /tmp/next-start.log 2>&1 &
sleep 5; curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3100/ingresar   # 307 = anda

# 3) e2e (limpiar el límite de invitados antes de cada script que entre como invitado)
export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
V=/tmp/claude-0/s/057358231432/scratchpad/venv/bin/python
psql postgresql://postgres:postgres@127.0.0.1:54332/postgres -c "delete from app.guest_attempts"
$V -I tests/e2e/login.py        # y así con cada script; ver orden recomendado en la sección 3

# 4) Detener
fuser -k 3100/tcp
```

Atajos que dejé en `/tmp/claude-0/s/057358231432/scratchpad/` (se pierden si se limpia el scratchpad):
- `env.sh`: las variables de arriba.
- `start-app.sh [--build]`: pone la contraseña de `app_server`, mata el 3100, (opcionalmente) construye y levanta `next start`.
- `run-e2e.sh <script.py>`: corre un script con el venv y cuenta ✓/✗.
- `full-pass.sh`: la pasada completa en el orden que pasa todo (con resets).
- `capturas_diseno.py`: mis capturas (requiere base limpia + app arriba).

Si `env.sh` no existe: exportar `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH`, `DEMO_ENABLED=true`, `IP_HASH_PEPPER=<32+ car.>`, `DATABASE_URL=postgresql://app_server:local-test-only@127.0.0.1:54332/postgres`, `LINK_TOKEN_SECRET` y `LINK_HASH_PEPPER` (32+ car., distintos), `CRON_SECRET`, `ACTION_TOKEN_SECRET` (32+ car.) y `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` (`npx web-push generate-vapid-keys --json`) y `VAPID_SUBJECT=mailto:test@example.invalid`. Venv: `python3 -m venv <dir> && <dir>/bin/pip install playwright==1.63.0`.
Cuidado: no correr dos agentes a la vez sobre esta base y esta app (los e2e comparten estado).

Orden de e2e que da todo verde (pasada 2): `reset` → `login`, `csp`, `speed_login` → `reset` → `avisos` → `reset` → `booking`, `google`, `ajustes`, `turnos`, `a_cargo`, `pestanas`, `speed_pestanas`, `speed_cliente`, `agenda_fresca`, `manuales`, `confirmacion`, `asistencia`, (`speed`). Cada `reset` = `npm run db:reset` + `alter role app_server …` + reiniciar la app.

## Logs

`/tmp/claude-0/s/057358231432/scratchpad/logs/`: `lint`, `typecheck`, `test`, `build`, `db-start`, `db-reset*`, `integration`, `advisors`, `db-types`, `e2e-<script>.log` (pasada 1, salvo `avisos`), `pass2-e2e-<script>.log` (pasada 2), `full-pass.log`, `dockerd.log`, `next-start.log`.
