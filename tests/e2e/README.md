# Pruebas de punta a punta

Corren con Playwright (Python) contra la app levantada en `http://localhost:3100` y la base local:

```bash
npm run db:start
# Variables locales (no son secretos: son las del entorno local de Supabase)
export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH
export DEMO_ENABLED=true IP_HASH_PEPPER=solo-para-pruebas-locales-0123456789abcdef
psql postgresql://postgres:postgres@127.0.0.1:54332/postgres -c "alter role app_server password 'local-test-only'"
export DATABASE_URL=postgresql://app_server:local-test-only@127.0.0.1:54332/postgres
npm run build && npx next start -p 3100
```

Para los scripts de turnos, avisos, enlaces y reloj, exportá también (valores inventados, locales; los secretos son de 32 o más
caracteres y `LINK_TOKEN_SECRET` y `LINK_HASH_PEPPER` tienen que ser distintos): `LINK_TOKEN_SECRET`, `LINK_HASH_PEPPER`,
`CRON_SECRET`, `ACTION_TOKEN_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (`npx web-push generate-vapid-keys --json`) y
`VAPID_SUBJECT=mailto:test@example.invalid`, tanto para `next start` como para los scripts que usan `CRON_SECRET`, `LINK_TOKEN_SECRET`
y `LINK_HASH_PEPPER`. Las `NEXT_PUBLIC_*` se incrustan al construir: exportalas **antes** de `npm run build`.

Las cuentas de prueba son botones que entran de un toque (`signInAsDemo`, hallazgo S-01): ya no hay formulario de correo y
contraseña. Los scripts hacen `pg.click("button:has-text('Colo (barbero)')")` y esperan la pantalla de destino.

| Script | Qué prueba |
|---|---|
| `booking.py` | Página pública: cálculo en el dispositivo, días sin lugar, página abierta (spec 001) |
| `speed.py` | Velocidad de la página pública con 4G lento simulado (RNF-3 de la 001) |
| `login.py` | Ingreso, perfil, invitado, panel de Colo, sobrenombre y accesos (spec 002) |
| `csp.py` | CSP con nonce en las pantallas con sesión (RNF-4 de la 002) |
| `speed_login.py` | Velocidad del ingreso con 4G lento simulado (RNF-6 de la 002) |
| `turnos.py [URL]` | Spec 004: ingreso como principal, reservar, reprogramar, cancelar, agenda de Colo, choques con Ajustes, aviso al cliente y velocidad. En producción no crea invitados y deja todo cancelado |
| `a_cargo.py [URL]` | Spec 004b: personas a cargo en Mi perfil, reservar para otro, "Tus turnos", agenda con "A cargo de", aviso de Colo y quitar. Usa "Cliente de prueba 1" y deja todo como estaba |
| `pestanas.py [URL]` | Pestañas del panel de Colo: la marcada es siempre la de la pantalla, al ir y volver (celular simulado, con y sin 4G lento) |
| `speed_pestanas.py [URL] [--lento]` | Del toque a la pantalla nueva en las pestañas de Colo (primera visita y vueltas) |
| `speed_cliente.py [URL]` | Del toque a la pantalla nueva entre Turnos y Mi perfil, con 4G simulado |
| `agenda_fresca.py` | Solo local: la agenda guardada se pone al día al volver (entra un turno mientras Colo está en Clientes) |
| `manuales.py [URL]` | Spec 005: Colo carga un turno a un cliente nuevo, WhatsApp, el enlace `/t` en otra sesión (cambiar sin ofrecer el horario actual, cancelar, no válido), vincular con "Cliente de prueba 1" y desvincular. Solo local: vinculación automática y aviso a Colo (cambia el celular de "Cliente de prueba 2" y lo devuelve). Necesita `LINK_TOKEN_SECRET` y `LINK_HASH_PEPPER` |
| `confirmacion.py` | Solo local. Spec 007: reloj (`POST /api/cron/tick` con `CRON_SECRET`), pedido de confirmación, confirmar en Inicio, vencimiento, "Voy igual", liberar desde la agenda (`?liberar=`), confirmar en el enlace `/t`, reloj detenido y Ajustes → Avisos. Turnos cargados con SQL (docker `supabase_db_barber-colo`). Necesita `CRON_SECRET`, `LINK_TOKEN_SECRET` y `LINK_HASH_PEPPER` |
| `asistencia.py` | Solo local. Spec 008: Ahora, Asistió con otro servicio, corregir, turnos sin marcar, No vino, 3 faltas → Por aprobar, aprobar en la agenda, rechazar con motivo (`?rechazar=`), ficha, bloquear y desbloquear. Turnos pasados cargados con SQL; usa los dos clientes de prueba y deja todo como estaba |
| `fidelizacion.py [URL]` | Solo local. Spec 009: Ajustes → Beneficios (los tres iniciales, error de suma sobre 100 %, apagar y encender), el 4.º corte del mes marcado con "Cobrar $ 16.200" (sigue a la vista al cambiar de pestaña y al actualizarse la agenda; se va con "Listo", con otro turno marcado, con la corrección a Faltó y al cambiar de día), progreso y aviso del próximo corte del cliente, corrección a Faltó y a Asistió, cumpleaños (aviso del reloj, Inicio, resumen de Reservar sin elegir horario, estimado del próximo turno), ficha con descuentos, invitado (solo la nota), `/t#token` y WhatsApp con solo el precio base (RF-40) y una segunda cuenta que no ve nada de la primera (RF-6). Mide marcar Asistió con 4G lento (RNF-4) y saca capturas a 360 y 1440 px, claro y oscuro, en `SHOTS_DIR` (por defecto `/tmp/shots`, archivos `009-*.png`). Visitas y turnos cargados con SQL; deja todo como estaba, incluidos los tres beneficios. Necesita `CRON_SECRET`. **El aviso de cumpleaños sale desde las 10:00 de Buenos Aires** (`POST /api/cron/tick` usa la hora del servidor): antes de esa hora el script comprueba que el reloj NO avisa y deja ese punto impreso como "PENDIENTE HUMANO"; para probarlo igual, `TICK_URL=http://localhost:PUERTO` apunta el reloj a otra copia de la app con la hora adelantada (después de las 10:00 de Buenos Aires, el mismo día) |
| `google.py [URL]` | Spec 011: el botón "Entrar con Google" (52 px, arriba del invitado), el pedido a Google (redirección con la dirección de vuelta propia, sin hacerle caso a `next`), y la vuelta con código inventado, cancelada o sin código: vuelve al ingreso con el aviso y sin cookie de sesión. La pantalla de Google y el rol de Colo no se automatizan: se prueban a mano en producción (T11). No necesita variables extra |
| `demo_apagada.py [URL]` | Demo apagada de verdad (S-01). Sin URL levanta dos copias del build (`DEMO_ENABLED=false` en :3101 y, de control, `true` en :3102; puertos libres; necesita `npm run build` y las variables de la app) y verifica: (a) el ingreso solo ofrece Google e invitado, (b) ni el HTML, ni los `.js`, ni `.next/static` traen las contraseñas de prueba, (c) `signInAsDemo` armada a mano no entra (y con la demo prendida sí), (d) el invitado sigue entrando, (e) una sesión de una cuenta de prueba creada directo con `signInWithPassword` no da acceso a Colo ni al cliente. Detiene lo que levantó y borra lo que creó. Con URL (producción): solo (a) y (b) |
| `ajustes.py [URL]` | Ajustes de Colo, avisos en la página pública y velocidad (spec 003). Con la URL de producción no crea servicios y deja todo como estaba |
| `demo_video.py [--out CARPETA] [--only 1,2] [--base URL] [--name SALIDA.mp4]` | Solo local (`--base` por defecto `http://localhost:3100`; se niega a correr si no es localhost). Video de demo (MP4) de todo el recorrido, con la fidelización de la spec 009 (capítulos 13 a 17; para el aviso de cumpleaños antes de las 10:00 de Buenos Aires, `TICK_URL` apunta el reloj a una copia de la app con la hora adelantada), grabado con Playwright y unido con ffmpeg (capítulos, carteles de título y cierre con lo que no se muestra). Parte de una base recién reseteada, necesita `CRON_SECRET`, `LINK_TOKEN_SECRET` y `LINK_HASH_PEPPER` y la app en :3100; carga clientes inventados y turnos con SQL y dispara el reloj a mano (fuera de cámara). El video no se guarda en el repositorio. No es una prueba (no verifica nada): para eso están los demás scripts |

## Orden, base limpia y estado compartido

Los scripts comparten la base y la app, así que **no se corren a la vez** ni (todos) en cualquier orden. `reset` = `npm run db:reset`
+ `alter role app_server password 'local-test-only'` + reiniciar la app.

| Necesita | Scripts | Por qué |
|---|---|---|
| Base **sin clientes** (después de un `reset`) | `login.py`, `csp.py`, `speed_login.py` | esperan la base sin clientes (antes de correrlos, un `reset`) |
| Nada especial (ya no necesita base limpia) | `avisos.py` | descubre el nombre del cliente en su perfil y deja a Colo sin avisos sin leer antes de reservar; verificado en una base ensuciada por `turnos.py` y `a_cargo.py` |
| Nada especial | `demo_apagada.py` | levanta sus propias apps (:3101 y :3102) y borra lo que crea |
| Cualquiera | el resto | cada uno deja lo suyo como estaba, pero todos suman avisos sin leer a Colo y varios renombran al cliente de prueba 1 |

- Límite de invitados: 5 por hora por conexión (`app.guest_attempts`). Entran como invitado `login.py` (1), `speed_login.py` (3), `turnos.py` (1)
  y `demo_apagada.py` (1; ese borra su propio intento): una pasada completa llega a 5, así que antes de cada uno,
  `delete from app.guest_attempts`.
- Orden que da todo verde: `reset` → `login`, `csp`, `speed_login` → `reset` → `booking`, `google`, `ajustes`, `turnos`, `a_cargo`, `pestanas`,
  `speed_pestanas`, `speed_cliente`, `agenda_fresca`, `manuales`, `confirmacion`, `asistencia`, `fidelizacion`, `avisos`, `demo_apagada` (y `speed.py` aparte).
- `booking.py` (RF-16, "pasan 40 minutos") ya no usa el reloj falso de Playwright: con él `TZDate` (`@date-fns/tz`) responde en UTC (medido a las
  21:12 del 30/12 en Buenos Aires: día 31, 0 hs, desfase 0; sin reloj falso: día 30, 21 hs, desfase 180) y el chequeo fallaba de noche sin que el
  producto estuviera mal. Ahora adelanta `performance.now` y dispara el latido de 30 s de la pantalla. Solo se puede probar con la agenda abierta
  y un primer horario de hoy cercano (de 10 a 20 hs de Buenos Aires, con aviso mínimo de 30 min): fuera de eso imprime una línea `·` en lugar de un
  `✓` (a esa hora corre 5 chequeos, no 6).
- `agenda_fresca.py` carga un turno con SQL para "hoy": usa el día de Buenos Aires (antes `current_date`, que es el de UTC, y entre las 21 y las
  24 hs locales el turno caía un día después y el script fallaba).

- `login.py`, `csp.py` y `agenda_fresca.py` tenían la URL fija en `:3100`; ahora leen `E2E_URL` (por defecto, la misma `http://localhost:3100`), para correrlos contra otra copia de la app (por ejemplo `:3105` desde un worktree).
- Desde la spec 009, los beneficios iniciales están activos: `asistencia.py` comprueba que el Completo de "Cliente de prueba 1", sin visitas previas, se sigue cobrando $ 20.000 (sin descuento).

Con Cache Components, Next deja **ocultas** en la página las pantallas anteriores: los selectores
tienen que usar `:visible` (por ejemplo `main:visible h1`).
