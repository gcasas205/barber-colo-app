"""Demo apagada de verdad (hallazgo S-01 y gap de la auditoría de diseño: "que no se dibuje con la demo apagada").
Uso: python3 -I tests/e2e/demo_apagada.py [URL]

Sin URL (solo local): levanta DOS copias de la app ya construida (`npm run build`) con `next start`, contra la misma base:
  * :3101 con DEMO_ENABLED=false  → la que se prueba;
  * :3102 con DEMO_ENABLED=true   → el control (prueba que los pedidos armados a mano y las cookies sirven de verdad
    cuando la demo está prendida; sin control, un "no entró" podría ser un pedido mal armado).
Las dos heredan el entorno de quien corre el script (las mismas variables que la app: README de esta carpeta), solo se pisa
DEMO_ENABLED. Si el puerto ya está ocupado no toca nada ajeno y termina. Al final detiene solo lo que levantó, y borra
(por diferencia de ids) lo que el script creó en la base (el invitado y su intento).
Con URL (por ejemplo producción, ya con la demo apagada): solo (a) y (b), sin crear nada. Capturas en $SHOTS_DIR (/tmp/shots).

Qué verifica:
  (a) el ingreso ofrece solo "Entrar con Google" y "Entrar como invitado": sin botones de prueba, sin campo de contraseña
      ni de correo, sin "Modo de prueba";
  (b) ni el HTML ni ningún .js que baja el navegador (ni nada de .next/static) trae las contraseñas de las cuentas de prueba;
  (c) la Server Action `signInAsDemo` armada a mano (el mismo POST que manda el navegador) con la clave `colo` no inicia sesión
      y devuelve el aviso genérico; el control con la demo prendida sí entra;
  (d) "Entrar como invitado" sigue funcionando;
  (e) con las cuentas de prueba existiendo en la base, una sesión creada directo contra Supabase con su cliente JS
      (`signInWithPassword`, con la clave publicable local) no da acceso a Colo ni a la pantalla del cliente; el control sí."""
import json, os, re, signal, socket, subprocess, sys, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
ARG = sys.argv[1].rstrip("/") if len(sys.argv) > 1 else None
FULL = ARG is None  # sin URL: corre todo con apps propias; con URL, solo (a) y (b)
PORT_OFF, PORT_ON = 3101, 3102
OFF = ARG or f"http://localhost:{PORT_OFF}"; ON = f"http://localhost:{PORT_ON}"
SHOTS = os.environ.get("SHOTS_DIR", "/tmp/shots"); os.makedirs(SHOTS, exist_ok=True)
LOGS = os.environ.get("SHOTS_DIR", "/tmp/shots")
DB = os.environ.get("E2E_DB_URL", "postgresql://postgres:postgres@127.0.0.1:54332/postgres")
SB_URL = os.environ.get("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321")
SB_KEY = os.environ.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "")
PASSWORDS = ("colo1234", "cliente1234")                                   # las de supabase/seed.sql
DEMO_EMAILS = ("colo@example.com", "cliente1@example.com", "cliente2@example.com")
fails = []; procs = []

def ok(c, m):
    print(("✓ " if c else "✗ ") + m)
    if not c: fails.append(m)

def sql(q): return subprocess.run(["psql", DB, "-Atc", q], capture_output=True, text=True, check=True).stdout.strip()

# ---- las apps -------------------------------------------------------------------------------------------------------
def busy(port):
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", port)) == 0

def start_app(port, demo):
    if busy(port):
        sys.exit(f"El puerto {port} ya está ocupado: no toco procesos ajenos. Liberalo y volvé a correr el script.")
    log = open(f"{LOGS}/demo-apagada-next-{port}.log", "w")
    proc = subprocess.Popen(["npx", "next", "start", "-p", str(port)], cwd=ROOT, stdout=log, stderr=subprocess.STDOUT,
                            env={**os.environ, "DEMO_ENABLED": "true" if demo else "false"}, start_new_session=True)
    procs.append(proc)
    for _ in range(90):
        if proc.poll() is not None: sys.exit(f"`next start -p {port}` terminó (código {proc.returncode}); mirá {log.name}")
        try:
            urllib.request.urlopen(f"http://localhost:{port}/ingresar", timeout=3); return
        except Exception: time.sleep(1)
    sys.exit(f"`next start -p {port}` no respondió en 90 s; mirá {log.name}")

def stop_apps():
    for proc in procs:                       # solo lo que levantó este script, por su grupo de procesos
        try: os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError: pass
    for proc in procs:
        try: proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            try: os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError: pass

# ---- lo que el script crea en la base (para dejarla como estaba) -----------------------------------------------------
TABLES = {"customers": ("app.customers", "id"), "users": ("auth.users", "id"), "attempts": ("app.guest_attempts", "id"),
          "demo": ("app.demo_accounts", "auth_user_id"), "sessions": ("auth.sessions", "id")}
def snapshot(): return {k: set(sql(f"select {c}::text from {t}").splitlines()) for k, (t, c) in TABLES.items()}

def cleanup(before):
    after = snapshot(); new = {k: after[k] - before[k] for k in TABLES}
    quote = lambda ids: ",".join(f"'{i}'" for i in sorted(ids)) or "null"
    c, u = quote(new["customers"]), quote(new["users"])
    sql(f"delete from app.demo_accounts where auth_user_id::text in ({quote(new['demo'])}) or customer_id::text in ({c}); "
        f"delete from app.guest_devices where auth_user_id::text in ({u}) or customer_id::text in ({c}); "
        f"delete from app.notifications where customer_id::text in ({c}); delete from app.customers where id::text in ({c}); "
        f"delete from auth.users where id::text in ({u}); delete from auth.sessions where id::text in ({quote(new['sessions'])}); "
        f"delete from app.guest_attempts where id::text in ({quote(new['attempts'])})")
    print("  (la base queda como estaba; el script había creado: " + ", ".join(f"{len(new[k])} {k}" for k in TABLES) + ")")

# ---- ayudas del navegador --------------------------------------------------------------------------------------------
def collector(pg):
    """Junta el HTML y cada .js que baja el navegador (como en login.py)."""
    bodies = []
    def keep(r):
        try:
            if r.request.resource_type in ("script", "document"): bodies.append((r.url, r.text()))
        except Exception: pass
    pg.on("response", keep)
    return bodies

def controls(pg):
    """Textos de los controles visibles de la pantalla (sin los campos ocultos que Next agrega a cada formulario)."""
    return pg.locator("main:visible").locator("a, button, input:not([type=hidden]), select, textarea").evaluate_all(
        "els => els.filter(e => e.offsetParent !== null).map(e => (e.innerText || e.getAttribute('aria-label') || e.getAttribute('name') || '').trim())")

def forged_sign_in(pg, action_id, key):
    """El mismo POST que manda el navegador al tocar un botón de prueba (capturado con el botón de la demo prendida)."""
    return pg.evaluate("""async ([id, key]) => {
      // Mismo cuerpo que el del navegador. El orden importa: el campo "0" (los argumentos) va al final, cuando ya están los de `$K1`.
      const fd = new FormData(); fd.append("_1_key", key); fd.append("0", '[{},"$K1"]');
      const r = await fetch("/", { method: "POST", headers: { "Next-Action": id, Accept: "text/x-component" }, body: fd });
      return { status: r.status, redirect: r.headers.get("x-action-redirect"), body: (await r.text()).slice(0, 400) };
    }""", [action_id, key])

NODE_SIGN_IN = """const { createServerClient } = require("@supabase/ssr");
(async () => {
  const jar = new Map();
  const sb = createServerClient(process.env.SB_URL, process.env.SB_KEY, { cookies: {
    getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (l) => l.forEach(({ name, value }) => jar.set(name, value)) } });
  const { data, error } = await sb.auth.signInWithPassword({ email: process.env.SB_EMAIL, password: process.env.SB_PASSWORD });
  console.log(JSON.stringify({ error: error ? error.message : null, user: data?.user?.email ?? null, cookies: [...jar].map(([name, value]) => ({ name, value })) }));
})();"""

def supabase_session(email, password):
    """signInWithPassword con el cliente JS de Supabase (@supabase/ssr) y la clave publicable: las cookies que arma son las reales."""
    out = subprocess.run(["node", "-e", NODE_SIGN_IN], cwd=ROOT, capture_output=True, text=True, timeout=60,
                         env={**os.environ, "SB_URL": SB_URL, "SB_KEY": SB_KEY, "SB_EMAIL": email, "SB_PASSWORD": password})
    if out.returncode != 0: sys.exit(f"No se pudo iniciar sesión contra Supabase con node: {out.stderr[-400:]}")
    return json.loads(out.stdout)

def with_session(b, base, session, viewport=(390, 844)):
    ctx = b.new_context(viewport={"width": viewport[0], "height": viewport[1]})
    ctx.add_cookies([{"name": c["name"], "value": c["value"], "url": base, "httpOnly": True, "sameSite": "Lax"} for c in session["cookies"]])
    return ctx, ctx.new_page()

def colo_nav(pg): return pg.locator("nav[aria-label=Secciones]:visible a:has-text('Ajustes')").count()

# ---- la corrida ------------------------------------------------------------------------------------------------------
before = None
try:
    if FULL:
        if not (ROOT / ".next" / "BUILD_ID").exists(): sys.exit("Falta el build: corré `npm run build` (con las variables de la app) antes.")
        if not SB_KEY: sys.exit("Faltan las variables de la app (NEXT_PUBLIC_SUPABASE_*, DATABASE_URL, …): ver tests/e2e/README.md.")
        before = snapshot()
        start_app(PORT_OFF, False); start_app(PORT_ON, True)
    manifest = json.loads((ROOT / ".next/server/server-reference-manifest.json").read_text()) if FULL else None

    with sync_playwright() as p:
        b = p.chromium.launch()

        # ---- (a) la pantalla de ingreso -----------------------------------------------------------------------------
        ctx = b.new_context(viewport={"width": 390, "height": 844}); pg = ctx.new_page(); bodies = collector(pg)
        pg.goto(OFF + "/", wait_until="networkidle"); html = pg.content(); bodies.append(("(html renderizado)", html))
        pg.screenshot(path=f"{SHOTS}/demo-apagada-ingreso-movil-390.png", full_page=True)
        ok(controls(pg) == ["Entrar con Google", "Entrar como invitado"], f"(a) el ingreso ofrece solo Google e invitado: {controls(pg)}")
        ok(pg.locator("button[name=key], #titulo-demo").count() == 0, "(a) sin botones de cuentas de prueba")
        ok(pg.locator("input[type=password], input[type=email], input[name=password], input[name=email]").count() == 0, "(a) sin campo de contraseña ni de correo")
        ok(re.search(r"Modo de prueba|Colo \(barbero\)|Cliente de prueba|Entrar con una cuenta de prueba", html) is None, "(a) sin 'Modo de prueba' ni los nombres de las cuentas de prueba en el HTML")
        pg.emulate_media(color_scheme="dark"); pg.screenshot(path=f"{SHOTS}/demo-apagada-ingreso-movil-390-oscuro.png", full_page=True)
        big = b.new_context(viewport={"width": 1440, "height": 900}).new_page(); big.goto(OFF + "/", wait_until="networkidle")
        big.screenshot(path=f"{SHOTS}/demo-apagada-ingreso-escritorio-1440.png", full_page=True)
        ok(controls(big) == ["Entrar con Google", "Entrar como invitado"], "(a) lo mismo en escritorio 1440×900")

        # ---- (b) lo que baja el navegador --------------------------------------------------------------------------
        scripts = [u for u, _ in bodies if u.endswith(".js") or ".js?" in u]
        ok(len(scripts) >= 3, f"(b) se juntó el HTML y los scripts del ingreso ({len(bodies)} archivos, {len(scripts)} .js, {sum(len(t) for _, t in bodies) // 1024} KiB)")
        hits = [(u, w) for u, t in bodies for w in PASSWORDS + DEMO_EMAILS if w in t]
        ok(not hits, f"(b) ni el HTML ni los .js traen {PASSWORDS} ni los correos de las cuentas de prueba {hits[:3] if hits else ''}")
        if FULL:
            static = [f for f in (ROOT / ".next/static").rglob("*") if f.suffix in (".js", ".css", ".html")]
            static_hits = [str(f.relative_to(ROOT)) for f in static if any(w.encode() in f.read_bytes() for w in PASSWORDS)]
            ok(len(static) > 10 and not static_hits, f"(b) ningún archivo de .next/static trae las contraseñas ({len(static)} archivos revisados) {static_hits[:3] if static_hits else ''}")

        if FULL:
            # ---- (c) la Server Action armada a mano ---------------------------------------------------------------
            ids = [k for k, v in manifest["node"].items() if v.get("exportedName") == "signInAsDemo"]
            ok(len(ids) == 1, f"(c) la acción signInAsDemo está en el build (id {ids[0][:12]}…)" if ids else "(c) no se encontró signInAsDemo en el build")
            action = ids[0]
            ok(sql("select count(*) from auth.users where email in (" + ",".join(f"'{e}'" for e in DEMO_EMAILS) + ")") == "3", "(c) las 3 cuentas de prueba existen en la base local (seed)")
            ctrl = b.new_context(viewport={"width": 390, "height": 844}); cpg = ctrl.new_page(); cpg.goto(ON + "/", wait_until="networkidle")
            ok(cpg.locator("button[name=key]").count() == 3, "(c) control: con la demo prendida (:3102) se dibujan los 3 botones de prueba")
            r = forged_sign_in(cpg, action, "colo")
            ok(r["status"] == 200 and r["redirect"] == "/colo;push" and any(c["name"].startswith("sb-") for c in ctrl.cookies()),
               f"(c) control: el pedido armado a mano entra como Colo con la demo prendida (redirige a {r['redirect']}, cookie de sesión puesta)")
            c1 = b.new_context(viewport={"width": 390, "height": 844}); c1pg = c1.new_page(); c1pg.goto(ON + "/", wait_until="networkidle")
            r = forged_sign_in(c1pg, action, "cliente1")
            ok(r["status"] == 200 and r["redirect"] == "/turnos;push", f"(c) control: con la demo prendida también entra el cliente de prueba (redirige a {r['redirect']})")
            off = b.new_context(viewport={"width": 390, "height": 844}); opg = off.new_page(); opg.goto(OFF + "/", wait_until="networkidle")
            for key in ("colo", "cliente1", "cliente2"):
                r = forged_sign_in(opg, action, key)
                ok(r["status"] == 200 and r["redirect"] is None and "DEMO_UNAVAILABLE" in r["body"] and not any(c["name"].startswith("sb-") for c in off.cookies()),
                   f"(c) demo apagada: signInAsDemo con la clave '{key}' no inicia sesión y devuelve el aviso genérico (status {r['status']}, redirect {r['redirect']}, cuerpo {r['body'][-60:]!r})")
            opg.goto(OFF + "/colo", wait_until="networkidle")
            ok("No tenés acceso" in opg.inner_text("main:visible h1") and colo_nav(opg) == 0, "(c) y después del intento, /colo sigue sin dejar entrar")

            # ---- (d) invitado --------------------------------------------------------------------------------------
            g = b.new_context(viewport={"width": 390, "height": 844}).new_page(); g.goto(OFF + "/", wait_until="networkidle")
            g.click("button:has-text('Entrar como invitado')")
            try: g.wait_for_url("**/turnos", timeout=15000); entered = True
            except Exception: entered = False
            ok(entered and g.locator("main:visible h1").count() >= 1, f"(d) 'Entrar como invitado' sigue funcionando con la demo apagada (queda en {g.url.replace(OFF, '')})")
            if not entered: print(f"    (si dice 'demasiados intentos': límite de 5 invitados por hora, `delete from app.guest_attempts`) {g.inner_text('main:visible')[:120]!r}")
            g.goto(OFF + "/colo", wait_until="networkidle")
            ok("No tenés acceso" in g.inner_text("main:visible h1") and colo_nav(g) == 0, "(d) el invitado no ve nada de Colo")

            # ---- (e) sesiones de las cuentas de prueba creadas directo contra Supabase ----------------------------------
            colo_session = supabase_session("colo@example.com", "colo1234")
            ok(colo_session["error"] is None and colo_session["user"] == "colo@example.com" and len(colo_session["cookies"]) >= 1,
               f"(e) signInWithPassword contra Supabase local con el cliente JS funciona (cookies: {[c['name'] for c in colo_session['cookies']]})")
            ctx_on, on = with_session(b, ON, colo_session); on.goto(ON + "/colo", wait_until="networkidle")
            ok(on.url.endswith("/colo") and colo_nav(on) == 1, "(e) control: con la demo prendida, esa sesión entra a la agenda de Colo")
            for path in ("/colo", "/colo/clientes", "/colo/ajustes"):
                ctx_off, pg_off = with_session(b, OFF, colo_session); pg_off.goto(OFF + path, wait_until="networkidle")
                if path == "/colo": pg_off.screenshot(path=f"{SHOTS}/demo-apagada-sesion-colo-sin-acceso-movil-390.png")
                ok("No tenés acceso" in pg_off.inner_text("main:visible h1") and colo_nav(pg_off) == 0 and "Clientes" not in pg_off.inner_text("main:visible"),
                   f"(e) demo apagada: la sesión de Colo creada directo en Supabase no da acceso a {path}")
                ctx_off.close()
            cliente_session = supabase_session("cliente1@example.com", "cliente1234")
            ctx_off, pg_off = with_session(b, OFF, cliente_session); pg_off.goto(OFF + "/turnos", wait_until="networkidle")
            ok(pg_off.url.rstrip("/") == OFF and controls(pg_off) == ["Entrar con Google", "Entrar como invitado"], f"(e) demo apagada: la sesión del cliente de prueba vuelve al ingreso desde /turnos (queda en {pg_off.url.replace(OFF, '') or '/'})")
            ctx_on2, on2 = with_session(b, ON, cliente_session); on2.goto(ON + "/turnos", wait_until="networkidle")
            ok(on2.url.endswith("/turnos"), "(e) control: con la demo prendida, esa sesión del cliente entra a /turnos")
        else:
            print("  ((c), (d) y (e) usan el build local y la base local: solo corren sin URL)")
        b.close()
finally:
    stop_apps()
    if before is not None:
        try: cleanup(before)
        except Exception as e: print(f"  (no se pudo limpiar la base: {e})")

print(f"\n{'OK' if not fails else f'{len(fails)} fallas'}")
sys.exit(1 if fails else 0)
