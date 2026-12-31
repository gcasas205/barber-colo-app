"""Demo en video de la app (recorrido guionado y grabado con Playwright). Solo local, contra un entorno de pruebas.

Uso (con la app en :3100 —o en otro puerto local con --base—, la base local recién reseteada y las variables de prueba exportadas):
    python3 -I tests/e2e/demo_video.py [--out CARPETA] [--only 1,2,5] [--no-assemble] [--base http://localhost:PUERTO] [--name SALIDA.mp4]
    --base: URL de la app local (por defecto http://localhost:3100; el guion se niega a correr contra otra cosa que no sea localhost).
    --name: nombre del MP4 final dentro de --out (por defecto demo-barber-colo.mp4).
    TICK_URL (opcional): copia de la app, con la hora adelantada, a la que se le pide el reloj SOLO para el aviso de cumpleaños
    (el paso del reloj corre desde las 10:00 de Buenos Aires; si se graba antes, el cartel del capítulo 17 y el de cierre lo dicen).

Qué hace: ejecuta los capítulos en orden, cada segmento en su propio contexto de Playwright con `record_video_dir`,
y al final convierte cada clip a MP4 (H.264, 30 fps), los normaliza a 1280x720 (los verticales, centrados sobre fondo
liso) y los une en `demo-barber-colo.mp4`. No toca producción: todo es `http://localhost:3100` y la base local.

Honestidad: el video lo dice en el cartel inicial y en el final. Los clientes y turnos son inventados; algunos se cargan
con SQL, fuera de cámara, para mostrar en minutos lo que en la vida real tarda horas o días (el reloj de avisos se dispara
a mano con `POST /api/cron/tick`). Las cuentas de prueba entran de un toque (botones de prueba de la pantalla de ingreso).
Los secretos locales (CRON_SECRET, etc.) salen del entorno y nunca se escriben en pantalla.

Necesita CRON_SECRET (reloj) y, para el reenvío por WhatsApp, LINK_TOKEN_SECRET y LINK_HASH_PEPPER en la app (como
manuales.py y confirmacion.py). El video no se guarda en el repositorio: va a --out."""
import argparse, json, os, re, shutil, subprocess, sys, textwrap, time, traceback, urllib.error, urllib.request
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser()
ap.add_argument("--out", default="/tmp/demo-video")
ap.add_argument("--only", default="")
ap.add_argument("--no-assemble", action="store_true")
ap.add_argument("--base", default="http://localhost:3100")
ap.add_argument("--name", default="demo-barber-colo.mp4")
ARGS = ap.parse_args()

B = ARGS.base.rstrip("/")
TICK_B = os.environ.get("TICK_URL", B).rstrip("/")
for _u in (B, TICK_B):
    if not re.match(r"^http://(localhost|127\.0\.0\.1)(:\d+)?(/|$)", _u):
        sys.exit("Este guion solo corre contra la app local (cambia datos y adelanta horas con SQL).")
SHIFTED = TICK_B != B   # el aviso de cumpleaños sale de una copia de la app con la hora adelantada
OUT = Path(ARGS.out); RAW = OUT / "raw"; CAPS = OUT / "capitulos"; FRAMES = OUT / "cuadros"
for d in (RAW, CAPS, FRAMES): d.mkdir(parents=True, exist_ok=True)
CRON = os.environ["CRON_SECRET"]
BA = ZoneInfo("America/Argentina/Buenos_Aires")
DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
MOBILE, DESKTOP = (390, 844), (1280, 720)
FONT = "'Inter', 'Helvetica Neue', Arial, sans-serif"
NAVY, ORANGE = "#0b1220", "#ffc857"

# ---------------------------------------------------------------- datos y SQL (fuera de cámara)

def sql(q):
    out = subprocess.run(["docker", "exec", "supabase_db_barber-colo", "psql", "-U", "postgres", "-tAqc", q], capture_output=True, text=True, check=True)
    return out.stdout.strip()

def tick(base=None):
    req = urllib.request.Request((base or B) + "/api/cron/tick", method="POST", headers={"x-cron-secret": CRON})
    try:
        with urllib.request.urlopen(req, timeout=20) as r: return r.status
    except urllib.error.HTTPError as e: return e.code

def target_day(offset):
    """Un día de lunes a sábado, `offset` días o más adelante."""
    d = datetime.now(BA).date() + timedelta(days=offset)
    while d.weekday() == 6: d += timedelta(days=1)
    return d

def day_label(d): return f"{DIAS[d.weekday()]} {d.day} de {MESES[d.month - 1]}"
def customer_of(email): return sql(f"select c.id from app.customers c join auth.users u on u.id = c.account_user_id where u.email = '{email}' and c.role = 'holder'")

def new_client(name, phone):
    return sql(f"insert into app.customers (role, full_name, phone_e164, registered_by) values ('guest', '{name}', '{phone}', 'barber') returning id").splitlines()[0]

def turno(customer, start, minutes=30, status="reserved", marked=False, requested_min=None, service="Corte", days_ago=5):
    """`start`: expresión SQL del inicio (por ejemplo "now() - interval '10 min'")."""
    extra = ", marked_at" if marked else ""
    val = f", {start} + interval '{minutes} min'" if marked else ""
    req = "null" if requested_min is None else f"date_trunc('minute', now()) + interval '{requested_min} min'"
    return sql(f"""insert into app.appointments (customer_id, service_id, period, status, price_cents, booked_at, slot_set_at, confirmation_requested_at, reminder_sent_at{extra})
      select '{customer}', id, tstzrange(date_trunc('minute', {start}), date_trunc('minute', {start}) + interval '{minutes} min', '[)'),
             '{status}', price_cents, now() - interval '{days_ago} days', now() - interval '{days_ago} days', {req}, now() - interval '12 hours'{val}
      from app.services where name = '{service}' returning id""").splitlines()[0]

def at_day(d, hhmm): return f"timestamptz '{d.isoformat()} {hhmm}:00-03'"

def day_of(i): return sql(f"select to_char(lower(period) at time zone 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD') from app.appointments where id = '{i}'")
def status(i): return sql(f"select status from app.appointments where id = '{i}'")

# ---------------------------------------------------------------- cartel y toques dentro de la página (quedan grabados)

OVERLAY = r"""
(() => {
  if (window.__demoOverlay) return; window.__demoOverlay = true;
  const css = (e, o) => Object.assign(e.style, o);
  const KEY = '__demo_state';
  const FONT = __FONT__;
  let st = {}; try { st = JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch (e) {}
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} };
  const host = document.createElement('div');
  css(host, { position: 'fixed', left: '0', top: '0', width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: '2147483647', overflow: 'hidden' });
  const dot = document.createElement('div');
  css(dot, { position: 'absolute', left: '0', top: '0', width: '30px', height: '30px', margin: '-15px 0 0 -15px', borderRadius: '50%',
    background: 'rgba(255,200,40,.50)', border: '3px solid #fff', boxShadow: '0 0 0 2px rgba(0,0,0,.55), 0 3px 10px rgba(0,0,0,.45)', display: 'none', transition: 'width .08s, height .08s, margin .08s' });
  const bar = document.createElement('div');
  css(bar, { position: 'absolute', background: 'rgba(8,14,32,.93)', color: '#fff', fontFamily: FONT, borderRadius: '14px',
    border: '1px solid rgba(255,255,255,.22)', boxShadow: '0 6px 22px rgba(0,0,0,.4)', display: 'none', boxSizing: 'border-box' });
  const chapEl = document.createElement('div'); const textEl = document.createElement('div');
  css(chapEl, { fontWeight: '800', letterSpacing: '.09em', textTransform: 'uppercase', color: '__ORANGE__' });
  css(textEl, { fontWeight: '600' });
  bar.append(chapEl, textEl); host.append(dot, bar);
  const phone = () => innerWidth < 700;
  function layout() {
    const p = phone();
    css(bar, p ? { left: '8px', right: '8px', width: 'auto', padding: '7px 12px 8px', transform: 'none' }
              : { left: '264px', right: '150px', width: 'auto', padding: '9px 18px 11px', transform: 'none' });
    css(chapEl, { fontSize: p ? '10.5px' : '12.5px', marginBottom: p ? '2px' : '3px' });
    css(textEl, { fontSize: p ? '16px' : '21px', lineHeight: '1.22' });
    css(bar, st.pos === 'bottom' ? { top: 'auto', bottom: p ? '8px' : '14px' } : { bottom: 'auto', top: p ? '8px' : '10px' });
  }
  function render() {
    layout();
    chapEl.textContent = st.chap || ''; textEl.textContent = st.text || '';
    bar.style.display = st.text ? 'block' : 'none';
  }
  function moveDot(x, y) { st.x = x; st.y = y; css(dot, { display: 'block', transform: 'translate(' + x + 'px,' + y + 'px)' }); save(); }
  function ripple(x, y) {
    const r = document.createElement('div');
    css(r, { position: 'absolute', left: '0', top: '0', width: '70px', height: '70px', margin: '-35px 0 0 -35px', borderRadius: '50%',
      border: '4px solid rgba(255,200,40,.98)', background: 'rgba(255,200,40,.28)', transform: 'translate(' + x + 'px,' + y + 'px) scale(.2)', opacity: '1' });
    host.appendChild(r);
    const a = r.animate([{ transform: 'translate(' + x + 'px,' + y + 'px) scale(.2)', opacity: 1 }, { transform: 'translate(' + x + 'px,' + y + 'px) scale(1.5)', opacity: 0 }], { duration: 700, easing: 'ease-out' });
    a.onfinish = () => r.remove();
  }
  window.__cap = (text, pos) => { st.text = text; if (pos) st.pos = pos; save(); render(); };
  window.__chap = (label) => { st.chap = label; save(); render(); };
  addEventListener('mousemove', e => moveDot(e.clientX, e.clientY), true);
  addEventListener('mousedown', e => { moveDot(e.clientX, e.clientY); css(dot, { width: '22px', height: '22px', margin: '-11px 0 0 -11px' }); ripple(e.clientX, e.clientY); }, true);
  addEventListener('mouseup', () => css(dot, { width: '30px', height: '30px', margin: '-15px 0 0 -15px' }), true);
  addEventListener('resize', render);
  const attach = () => { if (document.body && !host.isConnected) document.body.appendChild(host); };
  attach(); document.addEventListener('DOMContentLoaded', () => { attach(); render(); if (st.x != null) moveDot(st.x, st.y); });
  setInterval(attach, 200); render();
})();
""".replace("__FONT__", json.dumps(FONT)).replace("__ORANGE__", ORANGE)

# ---------------------------------------------------------------- ayudas de cámara

class Seg:
    """Un segmento grabado: un contexto con video. `close()` guarda el clip y devuelve su ruta."""
    def __init__(self, b, name, kind="mobile", scheme="light", state=None, chap=""):
        self.name, self.kind = name, kind
        w, h = MOBILE if kind == "mobile" else DESKTOP
        self.dir = RAW / name; shutil.rmtree(self.dir, ignore_errors=True)
        self.t0 = time.time()
        self.ctx = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=2, color_scheme=scheme, storage_state=state,
                                 record_video_dir=str(self.dir), record_video_size={"width": w, "height": h}, locale="es-AR", timezone_id="America/Argentina/Buenos_Aires")
        self.ctx.add_init_script(OVERLAY)
        self.pg = self.ctx.new_page()
        self.chap = chap; self.ready_at = None
        self.w, self.h = w, h

    def start(self, path, chap=None, text=None, pos="top", wait="networkidle"):
        """Abre la primera pantalla y recién ahí cuenta el inicio del clip (se recorta lo anterior)."""
        pg = self.pg
        pg.goto(B + path if path.startswith("/") else path, wait_until=wait)
        pg.wait_for_timeout(300)
        if chap: self.chap = chap
        evalp(pg, "l => window.__chap(l)", self.chap)
        if text: cap(pg, text, pos)
        pg.mouse.move(self.w * 0.5, self.h * 0.7)
        self.ready_at = time.time() - self.t0
        return pg

    def close(self):
        v = self.pg.video; self.ctx.close()
        path = Path(v.path())
        trim = max((self.ready_at or 0.6) - 0.25, 0)
        return {"path": path, "trim": trim, "kind": self.kind, "name": self.name, "chap": self.chap}

def evalp(pg, js, arg=None):
    for i in range(6):
        try: return pg.evaluate(js, arg)
        except Exception as e:
            if i == 5: raise
            pg.wait_for_timeout(250)

def cap(pg, text, pos="top"): evalp(pg, "([t, p]) => window.__cap(t, p)", [text, pos])
def look(pg, secs): pg.wait_for_timeout(int(secs * 1000))
def main_(pg): return pg.locator("main:visible")

def tap(pg, loc, pause=1.2, steps=22, bottom_safe=None):
    """Mueve el puntero hasta el elemento, lo toca (con la marca visible) y deja una pausa para leer."""
    loc = loc.first
    loc.wait_for(state="visible", timeout=20000)
    vp = pg.viewport_size
    safe = bottom_safe if bottom_safe is not None else (200 if vp["width"] < 700 else 60)
    box = loc.bounding_box()
    if box is None or box["y"] < 120 or box["y"] + box["height"] > vp["height"] - safe:
        loc.evaluate("e => e.scrollIntoView({block: 'center', behavior: 'smooth'})"); look(pg, 0.9); box = loc.bounding_box()
    pg.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, steps=steps)
    look(pg, 0.2)
    loc.click(timeout=15000)
    look(pg, pause)

def point(pg, loc, pause=1.5):
    """Señala un elemento sin tocarlo."""
    loc = loc.first; loc.wait_for(state="visible", timeout=15000)
    box = loc.bounding_box()
    if box["y"] < 120 or box["y"] + box["height"] > pg.viewport_size["height"] - 120:
        loc.evaluate("e => e.scrollIntoView({block: 'center', behavior: 'smooth'})"); look(pg, 0.9); box = loc.bounding_box()
    pg.mouse.move(box["x"] + min(box["width"] / 2, 120), box["y"] + box["height"] / 2, steps=20); look(pg, pause)

def write(pg, loc, text, pause=0.7):
    tap(pg, loc, pause=0.2)
    loc.first.fill("")
    loc.first.press_sequentially(text, delay=70)
    look(pg, pause)

def scroll(pg, dy, pause=1.0):
    pg.evaluate("dy => window.scrollBy({top: dy, behavior: 'smooth'})", dy); look(pg, pause)

def scroll_top(pg, pause=0.8):
    pg.evaluate("() => window.scrollTo({top: 0, behavior: 'smooth'})"); look(pg, pause)

def session(b, account):
    """Entra con una cuenta de prueba fuera de cámara y devuelve el estado (cookies) para los segmentos grabados."""
    ctx = b.new_context(viewport={"width": 390, "height": 844}); pg = ctx.new_page()
    pg.goto(B + "/", wait_until="networkidle")
    pg.click(f"button:has-text('{account}')")
    pg.wait_for_url(lambda u: "/turnos" in u or "/colo" in u, timeout=20000); pg.wait_for_load_state("networkidle")
    st = ctx.storage_state(); ctx.close(); return st

def pick_day_slot(pg, d, nth=0, label=None, cap_day=None, cap_slot=None):
    """En Reservar: toca el día `d` en la tira y el horario (por texto, o el número `nth`). Devuelve la hora."""
    m = main_(pg)
    for _ in range(3):
        btn = m.locator(f"button[aria-label^='{day_label(d)},']")
        if btn.count(): break
        m.locator("button[aria-label='Semana siguiente']").click()
    if cap_day: cap(pg, cap_day); look(pg, 0.8)
    tap(pg, btn, pause=1.0)
    starts = m.locator("button[aria-label$='elegir este horario']")
    starts.first.wait_for(timeout=10000)
    if cap_slot: cap(pg, cap_slot); look(pg, 0.8)
    if label:
        s = m.locator(f"button[aria-label$='elegir este horario']:text-is('{label}')")
    else:
        s = starts.nth(nth); label = s.inner_text().strip()
    tap(pg, s, pause=1.0)
    m.locator(f"aside:has-text('{label}')").wait_for()
    return label

CLIPS = []   # (capítulo, [segmentos])
CHAPTER_ERRORS = []

# ---------------------------------------------------------------- carteles de título y cierre (HTML grabado en el navegador)

def card_html(kicker, title, lead, items, foot="", accent=ORANGE, item_delay=0.9, k=1.0):
    """`k`: factor de tamaño de letra para los carteles con mucho texto (el cierre usa 0.82 para que entre en 720 px)."""
    px = lambda n: f"{n * k:.1f}px"
    lis = "".join(f'<li style="animation-delay:{1.0 + i * item_delay:.1f}s"><span class="dot"></span><span>{t}</span></li>' for i, t in enumerate(items))
    return f"""<!doctype html><html lang="es"><meta charset="utf-8"><body style="margin:0;background:{NAVY};color:#fff;font-family:{FONT};width:1280px;height:720px;overflow:hidden">
<style>
 .wrap{{padding:{px(58)} 84px;box-sizing:border-box;height:720px;display:flex;flex-direction:column;justify-content:center}}
 .k{{color:{accent};letter-spacing:.14em;text-transform:uppercase;font-weight:800;font-size:{px(19)};margin-bottom:{px(16)}}}
 h1{{font-size:{px(56)};line-height:1.08;margin:0 0 {px(16)};font-weight:800}}
 .lead{{font-size:{px(27)};line-height:1.32;color:#d6def0;margin:0 0 {px(30)};max-width:1040px}}
 ul{{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:{px(15)}}}
 li{{display:flex;gap:16px;align-items:flex-start;font-size:{px(25)};line-height:1.3;color:#f3f6ff;opacity:0;animation:in .6s ease-out forwards;max-width:1080px}}
 .dot{{flex:none;width:13px;height:13px;border-radius:50%;background:{accent};margin-top:11px}}
 .foot{{margin-top:{px(30)};font-size:{px(21)};color:#9fb0d4;max-width:1080px}}
 @keyframes in{{from{{opacity:0;transform:translateY(12px)}}to{{opacity:1;transform:none}}}}
 .bar{{position:absolute;left:0;right:0;bottom:0;height:12px;background:repeating-linear-gradient(135deg,#fff 0 22px,#c8202f 22px 44px,#1f3a8a 44px 66px)}}
</style><div class="wrap"><div class="k">{kicker}</div><h1>{title}</h1><p class="lead">{lead}</p><ul>{lis}</ul><div class="foot">{foot}</div></div><div class="bar"></div></body></html>"""

def card_segment(b, name, html, secs):
    s = Seg(b, name, "desktop")
    s.pg.set_content(html, wait_until="load"); look(s.pg, 0.3)
    s.ready_at = time.time() - s.t0
    look(s.pg, secs)
    return s.close()

# ---------------------------------------------------------------- capítulos

TOTAL = {}   # datos compartidos entre capítulos (ids, enlaces, días)

def setup_world(b):
    """Fuera de cámara: sesiones de prueba y clientes inventados con turnos en el día que usa el recorrido."""
    TOTAL["day"] = target_day(1)
    TOTAL["state"] = {k: session(b, a) for k, a in (("colo", "Colo (barbero)"), ("c1", "Cliente de prueba 1"), ("c2", "Cliente de prueba 2"))}
    d = TOTAL["day"]
    ficticios = [("Mateo Sosa", "+5491155550111", "10:00"), ("Franco Ledesma", "+5491155550112", "11:30"),
                 ("Ramiro Acosta", "+5491155550113", "15:00"), ("Nicolás Paz", "+5491155550114", "17:30")]
    for name, phone, hh in ficticios:
        existing = sql(f"select id from app.customers where phone_e164 = '{phone}'")
        cid = existing.splitlines()[0] if existing else new_client(name, phone)
        if not sql(f"select 1 from app.appointments where customer_id = '{cid}' and status = 'reserved'"):
            turno(cid, at_day(d, hh), service="Corte" if hh != "15:00" else "Completo")
    print("  mundo de prueba listo:", day_label(d))

def ch0_titulo(b):
    html = card_html("Recorrido en un entorno de pruebas", "Turnos para El Colo", "Así funciona la app para reservar turnos sin WhatsApp: lo que ve el cliente y lo que usa Colo.",
        ["Esto es un <b>recorrido en un entorno de pruebas local</b>: no es la app publicada ni hay clientes reales.",
         "Los <b>clientes, celulares y turnos son inventados</b>. Algunos se cargaron de antemano para poder mostrar cada pantalla, también los de la fidelización.",
         "Se entra con <b>cuentas de prueba de un toque</b>. Grabado automáticamente con un guion.",
         "Incluye la <b>fidelización</b> (beneficios y descuentos). Los descuentos que se ven al reservar son <b>estimados</b>: se confirman cuando Colo marca Asistió.",
         "Al final, un cartel dice <b>qué no se muestra</b>."], foot="El Colo · Barbería y Peluquería")
    return [card_segment(b, "00-titulo", html, 14.0)]

def ch1_ingreso(b):
    s = Seg(b, "01-ingreso", "mobile", chap="1 · Ingreso")
    pg = s.start("/", text="Pantalla de ingreso: lo principal es Entrar con Google")
    look(pg, 2.2)
    point(pg, pg.locator("main:visible a:has-text('Entrar con Google')"), pause=1.2)
    cap(pg, "El ingreso real con Google no se puede automatizar: acá no se toca")
    look(pg, 3.0)
    cap(pg, "Más abajo: entrar como invitado y las cuentas de prueba"); scroll(pg, 420, pause=2.4)
    point(pg, pg.locator("main:visible button:has-text('Entrar como invitado')"), pause=1.8)
    cap(pg, "Para probar la app hay cuentas de prueba: entran de un toque")
    look(pg, 1.8)
    tap(pg, pg.locator("button:has-text('Cliente de prueba 1')"), pause=0.5)
    pg.wait_for_url("**/turnos", timeout=20000); pg.wait_for_load_state("networkidle")
    cap(pg, "Entramos como cliente: la pantalla de Inicio"); look(pg, 3.0)
    return [s.close()]

def ch2_cliente(b):
    d = TOTAL["day"]
    s = Seg(b, "02-cliente", "mobile", state=TOTAL["state"]["c1"], chap="2 · Cliente: reservar, cambiar, cancelar")
    pg = s.start("/turnos", text="Inicio del cliente: todavía no tiene turno")
    look(pg, 2.2)
    tap(pg, main_(pg).locator("a:has-text('Reservar turno')"), pause=0.5)
    pg.wait_for_url("**/reservar*"); main_(pg).locator("#titulo-reservar").wait_for()
    cap(pg, "Paso 1: elegí el servicio (cada uno con su duración y precio)"); look(pg, 1.6)
    tap(pg, main_(pg).locator("section[aria-labelledby=titulo-servicio] button:has-text('Completo')"), pause=1.4)
    slot = pick_day_slot(pg, d, label="12:00", cap_day="Paso 2: elegí el día en la tira de días", cap_slot="Paso 3: elegí el horario libre")
    cap(pg, "El resumen dice servicio, horario y precio. Tocá Reservar"); look(pg, 1.6)
    aside = main_(pg).locator("aside")
    tap(pg, aside.locator("button:has-text('Reservar')"), pause=1.0)
    if aside.locator("label:has-text('Tu nombre') input").count():
        cap(pg, "La primera vez pide nombre y celular (después los recuerda)")
        write(pg, aside.locator("label:has-text('Tu nombre') input"), "Martín Gómez")
        write(pg, aside.locator("label:has-text('Tu celular') input"), "11 5555-0101")
        tap(pg, aside.locator("button:has-text('Reservar')"), pause=0.5)
    pg.wait_for_url("**/turnos*", timeout=20000); main_(pg).locator("[role=status]").wait_for(timeout=10000)
    cap(pg, "Listo: el turno aparece en Inicio como Reservado"); look(pg, 3.0)
    tap(pg, main_(pg).locator("a:has-text('Cambiar horario')"), pause=0.5)
    pg.wait_for_url("**/reservar?cambiar=*"); main_(pg).locator("h1:text-is('Elegí el horario nuevo')").wait_for()
    cap(pg, "Cambiar el horario: el actual no se vuelve a ofrecer"); look(pg, 1.8)
    pick_day_slot(pg, d, label="12:30")
    cap(pg, "Se confirma el cambio en el resumen")
    tap(pg, main_(pg).locator("aside button:has-text('Cambiar horario')"), pause=0.5)
    pg.wait_for_url("**/turnos*"); main_(pg).locator("text=tu turno pasó").wait_for(timeout=10000)
    cap(pg, "El turno pasó al horario nuevo"); look(pg, 2.6)
    tap(pg, main_(pg).locator("button:has-text('Cancelar turno')"), pause=1.0)
    cap(pg, "Cancelar pide confirmar antes de hacerlo", pos="top")
    look(pg, 1.2)
    tap(pg, main_(pg).locator("button:has-text('Sí, cancelar')"), pause=0.5)
    main_(pg).locator("text=Cancelaste").wait_for(timeout=10000)
    cap(pg, "Turno cancelado: el cliente puede volver a reservar"); look(pg, 3.0)
    return [s.close()]


def ch3_a_cargo(b):
    d = TOTAL["day"]
    s = Seg(b, "03-a-cargo", "mobile", state=TOTAL["state"]["c1"], chap="3 · Personas a cargo")
    pg = s.start("/perfil", text="Mi perfil: acá se cargan las personas a cargo (por ejemplo, un hijo)")
    look(pg, 2.5)
    sec = main_(pg).locator("section[aria-labelledby=titulo-a-cargo]")
    point(pg, sec.locator("h2, h3").first, pause=1.2)
    tap(pg, sec.locator("button:has-text('Agregar persona')"), pause=0.8)
    form = sec.locator("form[aria-label='Agregar persona']")
    cap(pg, "Se carga el nombre y, si se quiere, el cumpleaños")
    write(pg, form.locator("label:has-text('Nombre') input"), "Tomi")
    form.locator("select[aria-label='Día']").select_option("12"); look(pg, 0.5)
    form.locator("select[aria-label='Mes']").select_option("3"); look(pg, 1.0)
    tap(pg, form.locator("button[type=submit]"), pause=0.5)
    sec.locator("text=Agregaste a Tomi").wait_for(timeout=10000)
    cap(pg, "Listo: Tomi queda cargado a cargo de este cliente"); look(pg, 2.4)
    tap(pg, pg.locator("nav[aria-label=Secciones]:visible a:has-text('Reservar')"), pause=0.5)
    pg.wait_for_url("**/reservar*"); main_(pg).locator("#titulo-reservar").wait_for()
    cap(pg, "Al reservar, pregunta para quién es el turno"); look(pg, 1.8)
    tap(pg, main_(pg).locator("[role=radiogroup] [role=radio]:has-text('Para Tomi')"), pause=1.0)
    pick_day_slot(pg, d, label="16:00", cap_day="Se elige el día y el horario como siempre", cap_slot=None)
    cap(pg, "El resumen dice que el turno es para Tomi"); look(pg, 1.8)
    tap(pg, main_(pg).locator("aside button:has-text('Reservar')"), pause=0.5)
    pg.wait_for_url("**/turnos*", timeout=20000); main_(pg).locator("[role=status]").wait_for(timeout=10000)
    cap(pg, "El turno de Tomi aparece en Inicio, junto a los del titular"); look(pg, 3.0)
    a = s.close()
    # Colo lo ve en su agenda
    s2 = Seg(b, "03-a-cargo-colo", "mobile", state=TOTAL["state"]["colo"], chap="3 · Personas a cargo")
    pg = s2.start(f"/colo?dia={d.isoformat()}", text="Del lado de Colo: la agenda del día muestra el turno de Tomi")
    look(pg, 1.5)
    item = main_(pg).locator("li:has(p:has-text('Tomi'))").first
    point(pg, item.locator("text=A cargo de"), pause=0.5)
    cap(pg, "Dice «A cargo de» quién es el titular, con su WhatsApp"); look(pg, 3.0)
    return [a, s2.close()]

def ch4_colo_agenda(b):
    d = TOTAL["day"]
    lucas = new_client("Lucas Benítez", "+5491155550115")
    TOTAL["ahora"] = turno(lucas, "now() - interval '10 min'")
    tick()
    s = Seg(b, "04-agenda", "mobile", state=TOTAL["state"]["colo"], chap="4 · Colo: agenda y cargar turno")
    pg = s.start("/colo", text="Agenda de Colo. Arriba, «Ahora»: el turno que está en curso")
    look(pg, 1.5)
    point(pg, main_(pg).locator("section:has(h2:text-is('Ahora'))"), pause=0.5)
    cap(pg, "(Es un turno de prueba armado para la hora de ahora)"); look(pg, 2.6)
    scroll_top(pg)
    cap(pg, "Pestañas: Próximos, Atendidos, Cancelados y faltas")
    tap(pg, main_(pg).locator("button:has-text('Atendidos')"), pause=1.0)
    tap(pg, main_(pg).locator("button:has-text('Cancelados y faltas')"), pause=1.0)
    tap(pg, main_(pg).locator("button:has-text('Próximos')"), pause=0.8)
    cap(pg, "Con las flechas se pasa de un día a otro")
    tap(pg, main_(pg).locator("button[aria-label='Día siguiente']"), pause=1.6)
    pg.goto(f"{B}/colo?dia={d.isoformat()}", wait_until="networkidle"); look(pg, 0.5)
    cap(pg, "Un día con turnos: cada tarjeta dice hora, cliente, servicio, precio y estado"); look(pg, 1.5)
    scroll(pg, 520, pause=2.2); scroll_top(pg, pause=0.8)
    cap(pg, "«Cargar turno»: Colo anota un turno a mano")
    tap(pg, main_(pg).locator("button:has-text('Cargar turno')"), pause=1.0)
    panel = main_(pg).locator("section[aria-labelledby=titulo-cargar]"); panel.wait_for()
    cap(pg, "Se busca al cliente por nombre o celular")
    write(pg, panel.locator("label:has-text('Buscar cliente') input"), "Santiago López")
    panel.locator("text=No encontramos a nadie con eso.").wait_for(timeout=10000)
    cap(pg, "No existe todavía: se crea como cliente nuevo")
    tap(pg, panel.locator("button:has-text('Cliente nuevo')"), pause=0.8)
    write(pg, panel.locator("input[type=tel]"), "11 5555-0120")
    tap(pg, panel.locator("button:has-text('Guardar cliente')"), pause=0.5)
    panel.locator("ul[aria-label=Servicios]").wait_for(timeout=10000)
    cap(pg, "El cliente queda «Sin cuenta». Ahora el servicio y el horario"); look(pg, 1.8)
    tap(pg, panel.locator("ul[aria-label=Servicios] button:has(span:text-is('Corte'))"), pause=0.8)
    starts = panel.locator("ul[aria-label='Horarios libres'] button"); starts.first.wait_for(timeout=10000)
    tap(pg, panel.locator("ul[aria-label='Horarios libres'] button:text-is('14:30')"), pause=1.0)
    tap(pg, panel.locator("button:has-text('Cargar el turno')"), pause=0.5)
    panel.locator("text=Turno cargado").wait_for(timeout=15000)
    href = panel.locator("a[href^='https://wa.me/']").get_attribute("href")
    TOTAL["link"] = re.search(r"(https?://\S+/t#\S+)", parse_qs(urlparse(href).query)["text"][0]).group(1)
    cap(pg, "Turno cargado: arma el mensaje de WhatsApp con un enlace para el cliente"); look(pg, 3.4)
    tap(pg, panel.locator("button:has-text('Listo')"), pause=1.0)
    item = main_(pg).locator("li:has(p:has-text('Santiago López'))").first
    cap(pg, "La tarjeta dice «Cargado por Colo» y «Sin cuenta»")
    point(pg, item, pause=2.0)
    tap(pg, item.locator("button:has-text('Enviar por WhatsApp')"), pause=0.8)
    item.locator("a:has-text('Abrir WhatsApp')").wait_for(timeout=10000)
    cap(pg, "Se puede reenviar el mensaje las veces que haga falta (acá no se abre WhatsApp)"); look(pg, 2.6)
    return [s.close()]

def ch5_enlace(b):
    s2 = Seg(b, "05-enlace", "mobile", chap="5 · Enlace sin cuenta y vincular")
    pg = s2.start(TOTAL["link"], text="El cliente abre el enlace que le llegó por WhatsApp: sin cuenta ni contraseña", wait="networkidle")
    main_(pg).locator("article[aria-label='Tu turno']").wait_for(timeout=15000); look(pg, 3.0)
    cap(pg, "Ve su turno y puede cambiarlo o cancelarlo")
    tap(pg, main_(pg).locator("button:has-text('Cambiar horario')"), pause=0.5)
    main_(pg).locator("h1:text-is('Elegí el horario nuevo')").wait_for()
    cap(pg, "Cambiar: se elige otro horario libre"); look(pg, 1.2)
    tap(pg, main_(pg).locator("button[aria-label='15:30, elegir este horario']"), pause=0.8)
    tap(pg, main_(pg).locator("aside button:has-text('Cambiar horario')"), pause=0.5)
    main_(pg).locator("text=Listo: tu turno pasó").wait_for(timeout=15000)
    cap(pg, "Listo: el turno pasó a las 15:30. El enlace sigue sirviendo"); look(pg, 3.0)
    pg.reload(wait_until="networkidle"); main_(pg).locator("article[aria-label='Tu turno']").wait_for(timeout=15000)
    tap(pg, main_(pg).locator("button:has-text('Cancelar turno')"), pause=1.0)
    cap(pg, "Cancelar también pide confirmar")
    tap(pg, main_(pg).locator("button:has-text('Sí, cancelar')"), pause=0.5)
    main_(pg).locator("text=Cancelaste tu turno").wait_for(timeout=15000)
    cap(pg, "Cancelado. Colo ve el cambio en su agenda"); look(pg, 3.0)
    b_ = s2.close()

    # Vincular ese cliente con una cuenta.
    s3 = Seg(b, "05-vincular", "mobile", state=TOTAL["state"]["colo"], chap="5 · Enlace sin cuenta y vincular")
    pg = s3.start("/colo/clientes", text="Clientes: Colo puede vincular a un cliente «sin cuenta» con una cuenta")
    look(pg, 1.5)
    c = main_(pg).locator("article:has(h3:has-text('Santiago López'))")
    tap(pg, c.locator("button:has-text('Vincular con una cuenta')"), pause=0.8)
    cap(pg, "Se busca la cuenta del cliente")
    write(pg, c.locator("label:has-text('Buscar la cuenta') input"), "Martín")
    results = c.locator("ul[aria-label='Cuentas encontradas']"); results.wait_for(timeout=10000)
    tap(pg, results.locator("button:has-text('Cuenta')").first, pause=1.0)
    cap(pg, "Pide confirmar y explica qué pasa con el historial"); look(pg, 2.6)
    tap(pg, c.locator("button:has-text('Sí, vincular')"), pause=0.5)
    c.wait_for(state="detached", timeout=15000)
    holder = main_(pg).locator("article:has-text('Vinculados a esta cuenta')").first
    point(pg, holder, pause=0.5)
    cap(pg, "Listo: aparece dentro de la tarjeta de la cuenta, como «vinculado»"); look(pg, 3.2)
    tap(pg, holder.locator("button[aria-label^='Desvincular a Santiago']"), pause=0.8)
    cap(pg, "La unión se puede deshacer cuando haga falta")
    tap(pg, holder.locator("button:has-text('Sí, desvincular')"), pause=0.5)
    main_(pg).locator("article:has(h3:has-text('Santiago López'))").wait_for(timeout=15000)
    cap(pg, "Vuelve a ser un cliente sin cuenta"); look(pg, 2.5)
    return [b_, s3.close()]


def ch6_confirmacion(b):
    one, two = customer_of("cliente1@example.com"), customer_of("cliente2@example.com")
    # Fuera de cámara: se despeja la franja de ahora y se arman dos turnos con horas cercanas; el reloj se dispara a mano.
    sql("update app.appointments set status = 'cancelled' where status in ('reserved', 'confirmed', 'unconfirmed', 'pending_approval') "
        "and lower(period) between now() - interval '2 hours' and now() + interval '4 hours'")
    sql(f"update app.appointments set status = 'cancelled' where customer_id in ('{one}', '{two}') and status in ('reserved', 'confirmed', 'unconfirmed', 'pending_approval')")
    a = turno(one, "now() + interval '55 min'")
    bb = turno(two, "now() + interval '20 min'", requested_min=-31)
    TOTAL["confirm_b"] = bb
    code = tick(); assert code == 200, f"el reloj respondió {code}"
    s = Seg(b, "06-confirma-c1", "mobile", state=TOTAL["state"]["c1"], chap="6 · Confirmación automática")
    pg = s.start("/turnos", text="Una hora antes del turno, la app le pide al cliente que lo confirme")
    main_(pg).locator("text=Tenés hasta las").wait_for(timeout=10000); look(pg, 2.2)
    cap(pg, "En la app real un reloj interno lo hace solo; acá lo disparamos a mano"); look(pg, 3.2)
    cap(pg, "El cliente tiene media hora para confirmar con un toque")
    tap(pg, main_(pg).locator("button:text-is('Confirmar')"), pause=0.8)
    main_(pg).locator("text=Confirmado").first.wait_for(timeout=10000)
    cap(pg, "Confirmado: Colo recibe un aviso y el turno queda firme"); look(pg, 3.0)
    c1 = s.close()

    s2 = Seg(b, "06-confirma-c2", "mobile", state=TOTAL["state"]["c2"], chap="6 · Confirmación automática")
    pg = s2.start("/turnos", text="Otro cliente no confirmó a tiempo: el turno pasa a «Sin confirmar»")
    main_(pg).locator("text=Colo decide si lo mantiene").wait_for(timeout=10000); look(pg, 3.2)
    cap(pg, "Todavía puede avisar «Voy igual»; Colo decide")
    tap(pg, main_(pg).locator("button:text-is('Voy igual')"), pause=0.8)
    main_(pg).locator("text=Le avisamos a Colo que vas igual.").wait_for(timeout=10000)
    cap(pg, "Le avisamos a Colo; el turno sigue «Sin confirmar»"); look(pg, 3.0)
    c2 = s2.close()

    s3 = Seg(b, "06-confirma-colo", "mobile", state=TOTAL["state"]["colo"], chap="6 · Confirmación automática")
    pg = s3.start("/colo", text="Colo ve el turno «Sin confirmar» y decide: mantenerlo o liberar el horario")
    item = main_(pg).locator("li:has-text('Sin confirmar')").first
    point(pg, item, pause=2.6)
    tap(pg, item.locator("button:text-is('Liberar')"), pause=1.0)
    cap(pg, "Liberar pide confirmar: el horario vuelve a quedar libre")
    look(pg, 1.2)
    tap(pg, main_(pg).locator("button:text-is('Sí, liberar')"), pause=0.5)
    pg.wait_for_function("() => !document.body.innerText.includes('¿Liberás el horario')", timeout=10000)
    cap(pg, "Horario liberado: el cliente recibe un aviso"); look(pg, 3.0)
    c3 = s3.close()

    s4 = Seg(b, "06-confirma-c2b", "mobile", state=TOTAL["state"]["c2"], chap="6 · Confirmación automática")
    pg = s4.start("/turnos", text="Así lo ve el cliente")
    main_(pg).locator("text=Colo liberó tu turno").wait_for(timeout=10000); look(pg, 3.4)
    return [c1, c2, c3, s4.close()]


def bell(pg): return pg.locator("header:visible button[aria-haspopup='dialog']")
def ventana(pg): return pg.locator("[role=dialog][aria-labelledby]:visible")

def ch7_avisos(b):
    s = Seg(b, "07-avisos-colo", "mobile", state=TOTAL["state"]["colo"], chap="7 · Avisos")
    pg = s.start("/colo", text="La campana de Colo cuenta los avisos nuevos", pos="bottom")
    look(pg, 1.6)
    point(pg, bell(pg), pause=1.6)
    tap(pg, bell(pg), pause=0.5)
    ventana(pg).wait_for(timeout=8000); ventana(pg).locator("li").first.wait_for(timeout=8000)
    cap(pg, "Se abre una ventana con los últimos avisos: turnos nuevos, cancelaciones, confirmaciones", pos="bottom")
    look(pg, 4.5)
    cap(pg, "Al abrirla, los avisos quedan leídos", pos="bottom"); look(pg, 2.2)
    tap(pg, ventana(pg).locator("a:has-text('Ver todos los avisos')"), pause=0.5)
    pg.wait_for_url("**/avisos"); pg.wait_for_load_state("networkidle")
    cap(pg, "«Ver todos»: la bandeja completa de Colo", pos="bottom"); look(pg, 2.0)
    scroll(pg, 600, pause=2.0); scroll(pg, 600, pause=2.0)
    a = s.close()
    s2 = Seg(b, "07-avisos-cliente", "mobile", state=TOTAL["state"]["c1"], chap="7 · Avisos")
    pg = s2.start("/avisos", text="El cliente tiene su propia bandeja de avisos")
    look(pg, 3.0)
    cap(pg, "En Mi perfil se activan los avisos en el celular (push)")
    pg.goto(B + "/perfil", wait_until="networkidle")
    card = main_(pg).locator("[aria-label='Avisos en el celular']")
    point(pg, card, pause=1.0)
    cap(pg, "Esos avisos reales en el celular no se pueden mostrar en este video"); look(pg, 3.6)
    return [a, s2.close()]

def ch8_asistencia(b):
    one, two = customer_of("cliente1@example.com"), customer_of("cliente2@example.com")
    lucas = sql("select id from app.customers where phone_e164 = '+5491155550115'")
    sql("update app.appointments set status = 'cancelled' where status in ('reserved', 'confirmed', 'unconfirmed', 'pending_approval') and lower(period) between now() - interval '2 hours' and now() + interval '4 hours'")
    sql(f"update app.customer_blocks set unblocked_at = now() where customer_id in ('{one}', '{two}') and unblocked_at is null")
    sql(f"update app.appointments set status = 'cancelled' where customer_id = '{two}' and status in ('reserved', 'confirmed', 'unconfirmed', 'pending_approval')")
    TOTAL["now_t"] = turno(one, "now() - interval '10 min'", minutes=25)
    turno(two, "now() - interval '3 days'", status="no_show", marked=True)
    turno(two, "now() - interval '2 days'", status="no_show", marked=True)
    TOTAL["f3"] = turno(two, "now() - interval '1 day'")
    TOTAL["lucas_y"] = turno(lucas, "now() - interval '1 day' - interval '40 min'")
    tick()
    s = Seg(b, "08-asistencia", "mobile", state=TOTAL["state"]["colo"], chap="8 · Asistencia y faltas")
    pg = s.start("/colo", text="Cuando termina el turno, Colo marca si el cliente vino")
    ahora = main_(pg).locator("section:has(h2:text-is('Ahora'))")
    point(pg, ahora, pause=1.5)
    cap(pg, "«Asistió» para lo normal; «Asistió con otro servicio» si cambió"); look(pg, 2.2)
    tap(pg, ahora.locator("button:text-is('Asistió con otro servicio')"), pause=1.0)
    ahora.locator("select").select_option(label=ahora.locator("select option:has-text('Completo')").inner_text().strip())
    cap(pg, "Se elige el servicio que se hizo: cobra el precio de ese servicio"); look(pg, 2.4)
    tap(pg, ahora.locator("button:text-is('Marcar Asistió')"), pause=0.5)
    pg.wait_for_function("() => ![...document.querySelectorAll('main h2')].some(h => h.textContent.trim() === 'Ahora' && h.offsetParent)", timeout=10000)
    tap(pg, main_(pg).locator("[role=tab]:has-text('Atendidos')"), pause=1.0)
    cap(pg, "Queda en «Atendidos» (con precio final); se puede corregir hasta 48 h después"); 
    point(pg, main_(pg).locator("[role=tabpanel] button:text-is('Corregir')"), pause=3.0)
    scroll_top(pg)
    pg.goto(B + "/colo", wait_until="networkidle"); look(pg, 0.6)
    cap(pg, "Los turnos de días anteriores sin marcar quedan avisados arriba")
    notice = main_(pg).locator("section:has(h2:text-is('Turnos sin marcar'))")
    point(pg, notice, pause=2.0)
    tap(pg, notice.locator("button").first, pause=1.0)
    tp = main_(pg).locator("[role=tabpanel]")
    tp.locator("button:text-is('No vino')").first.wait_for(timeout=10000)
    cap(pg, "Un cliente que vino: «Asistió»")
    tap(pg, tp.locator("li:has-text('Lucas') button:text-is('Asistió')"), pause=1.2)
    cap(pg, "Un cliente que faltó: «No vino». Es su tercera falta seguida")
    look(pg, 1.2)
    tap(pg, tp.locator("li:has-text('Cliente de prueba 2') button:text-is('No vino')"), pause=1.0)
    pg.wait_for_function("() => true"); 
    assert sql(f"select status from app.appointments where id = '{TOTAL['f3']}'") == "no_show"
    tap(pg, main_(pg).locator("[role=tab]:has-text('Cancelados y faltas')"), pause=1.2)
    cap(pg, "Solo cuentan las faltas seguidas; una asistencia las vuelve a cero"); look(pg, 3.2)
    cap(pg, "Con 3 seguidas, desde ahora Colo aprueba las reservas de ese cliente"); look(pg, 3.4)
    return [s.close()]

def ch9_aprobacion(b):
    two = customer_of("cliente2@example.com")
    d2 = target_day(2)
    s = Seg(b, "09-aprobacion-cliente", "mobile", state=TOTAL["state"]["c2"], chap="9 · Aprobación de reservas")
    pg = s.start("/reservar", text="El cliente con 3 faltas seguidas puede reservar, pero Colo tiene que aprobar")
    main_(pg).locator("text=Tus reservas las aprueba Colo porque faltaste a tus últimos 3 turnos").wait_for(timeout=10000)
    look(pg, 3.4)
    pick_day_slot(pg, d2, nth=1, cap_day="Elige día y horario como cualquier cliente", cap_slot=None)
    aside = main_(pg).locator("aside")
    tap(pg, aside.locator("button:has-text('Reservar')"), pause=0.8)
    if aside.locator("label:has-text('Tu nombre') input").count():
        cap(pg, "Pide nombre y celular porque todavía no los cargó")
        write(pg, aside.locator("label:has-text('Tu nombre') input"), "Cliente de prueba 2")
        write(pg, aside.locator("label:has-text('Tu celular') input"), "11 5555-0102")
        tap(pg, aside.locator("button:has-text('Reservar')"), pause=0.5)
    pg.wait_for_url("**/turnos*", timeout=20000)
    main_(pg).locator("text=Colo tiene que aprobarlo").wait_for(timeout=10000)
    cap(pg, "La reserva queda «Por aprobar» y ocupa el lugar mientras tanto"); look(pg, 3.6)
    a = s.close()
    pend = sql(f"select id from app.appointments where customer_id = '{two}' and status = 'pending_approval' order by booked_at desc limit 1")
    TOTAL["pend"] = pend
    rej = turno(two, f"{at_day(target_day(4), '13:00')}", status="pending_approval")
    s2 = Seg(b, "09-aprobacion-colo", "mobile", state=TOTAL["state"]["colo"], chap="9 · Aprobación de reservas")
    pg = s2.start(f"/colo?dia={day_of(pend)}", text="Colo ve la reserva «Por aprobar» en su agenda")
    item = main_(pg).locator("[role=tabpanel] li:has-text('Por aprobar')").first
    point(pg, item, pause=2.6)
    cap(pg, "Si está de acuerdo, toca «Aprobar»: el cliente recibe un aviso")
    tap(pg, item.locator("button:text-is('Aprobar')"), pause=0.8)
    for _ in range(40):
        if status(pend) == "reserved": break
        pg.wait_for_timeout(250)
    assert status(pend) == "reserved"
    cap(pg, "Aprobada: pasa a «Reservado»"); look(pg, 2.6)
    pg.goto(f"{B}/colo?dia={day_of(rej)}", wait_until="networkidle"); look(pg, 0.5)
    item = main_(pg).locator("[role=tabpanel] li:has-text('Por aprobar')").first
    cap(pg, "Otra reserva «Por aprobar»: esta Colo la rechaza")
    point(pg, item, pause=1.6)
    tap(pg, item.locator("button:text-is('Rechazar')"), pause=1.0)
    cap(pg, "Rechazar pide un motivo (se le avisa al cliente)")
    box = main_(pg).locator("input").last
    write(pg, box, "Ese día cierro antes")
    tap(pg, main_(pg).locator("button:text-is('Rechazar la reserva')"), pause=0.5)
    for _ in range(40):
        if status(rej) == "rejected": break
        pg.wait_for_timeout(250)
    assert status(rej) == "rejected"
    cap(pg, "Rechazada con motivo: el horario vuelve a quedar libre"); look(pg, 3.0)
    return [a, s2.close()]


def ch10_clientes(b):
    two = customer_of("cliente2@example.com")
    s = Seg(b, "10-clientes", "mobile", state=TOTAL["state"]["colo"], chap="10 · Clientes: búsqueda, ficha y bloqueo")
    pg = s.start("/colo/clientes", text="Clientes: la lista completa, del más nuevo al más antiguo")
    look(pg, 2.0)
    box = main_(pg).locator("input").first
    cap(pg, "Se busca por nombre o por parte del celular")
    write(pg, box, "Santiago", pause=1.6)
    box.fill(""); look(pg, 0.4)
    write(pg, box, "0102", pause=1.8)
    box.fill(""); look(pg, 0.6)
    cap(pg, "Sobrenombre: una marca privada de Colo para reconocer al cliente")
    tap(pg, main_(pg).locator("button[aria-label^='Poner sobrenombre a Martín']"), pause=0.8)
    write(pg, pg.locator("input[name=nickname]:visible"), "Tino")
    tap(pg, main_(pg).locator("button:has-text('Guardar')").first, pause=0.5)
    main_(pg).locator("h3:has-text('Tino')").wait_for(timeout=10000)
    cap(pg, "El sobrenombre aparece primero. El cliente nunca lo ve"); look(pg, 3.0)
    scroll_top(pg, 0.6)
    pg.goto(f"{B}/colo/clientes/{two}", wait_until="networkidle"); look(pg, 0.5)
    cap(pg, "La ficha: datos, historial y faltas seguidas de cada cliente")
    look(pg, 3.0); scroll(pg, 420, pause=2.4); scroll_top(pg, 0.8)
    m = main_(pg)
    cap(pg, "Colo puede bloquear a un cliente que no respeta los turnos")
    tap(pg, m.locator("button:has-text('Bloquear')"), pause=0.8)
    write(pg, m.locator("input").last, "Faltó tres veces seguidas")
    tap(pg, m.locator("button:text-is('Bloquear')"), pause=0.5)
    m.locator("text=Nota: Faltó tres veces seguidas").wait_for(timeout=10000)
    cap(pg, "Queda la nota y se ve si tiene un turno que sigue reservado"); look(pg, 3.4)
    a = s.close()
    sql(f"update app.appointments set status = 'cancelled' where customer_id = '{two}' and status in ('reserved', 'confirmed', 'unconfirmed', 'pending_approval')")
    s2 = Seg(b, "10-clientes-c2", "mobile", state=TOTAL["state"]["c2"], chap="10 · Clientes: búsqueda, ficha y bloqueo")
    pg = s2.start("/reservar", text="El cliente bloqueado no puede reservar solo: le pide que hable con Colo")
    main_(pg).locator("text=Para reservar un turno, comunicate con Colo.").wait_for(timeout=10000)
    point(pg, main_(pg).locator("a[href^='https://wa.me/']"), pause=3.6)
    c = s2.close()
    s3 = Seg(b, "10-clientes-desbloqueo", "mobile", state=TOTAL["state"]["colo"], chap="10 · Clientes: búsqueda, ficha y bloqueo")
    pg = s3.start(f"/colo/clientes/{two}", text="Y Colo lo puede desbloquear cuando quiera")
    tap(pg, main_(pg).locator("button:text-is('Desbloquear')"), pause=0.8)
    main_(pg).locator("button:has-text('Bloquear')").wait_for(timeout=10000)
    cap(pg, "Desbloqueado: vuelve a poder reservar"); look(pg, 2.6)
    return [a, c, s3.close()]

def ch11_ajustes_horarios(b):
    sat = target_day(1) + timedelta(days=1)
    while sat.weekday() == 6: sat += timedelta(days=1)
    TOTAL["bloqueo_dia"] = sat
    s = Seg(b, "11-ajustes-a", "desktop", state=TOTAL["state"]["colo"], chap="11 · Ajustes: horarios y bloqueos")
    pg = s.start("/colo/ajustes", text="Ajustes: Colo configura su agenda desde la propia app")
    look(pg, 2.0)
    fr = main_(pg).locator("[aria-labelledby=titulo-franjas]").first
    cap(pg, "Horarios: los días y las franjas en que atiende (se pueden copiar de un día a otros)")
    point(pg, fr, pause=1.0); scroll(pg, 330, pause=2.8)
    cap(pg, "Paso de la agenda: cada cuántos minutos puede empezar un turno")
    point(pg, main_(pg).locator("[aria-labelledby=titulo-paso]"), pause=2.6)
    cap(pg, "Bloqueos: feriados o vacaciones, con un aviso para los clientes")
    nuevo = main_(pg).locator("[aria-labelledby=titulo-nuevo-bloqueo]")
    point(pg, nuevo, pause=1.4)
    nuevo.locator("input[type=date]").first.fill(sat.isoformat()); nuevo.locator("input[type=date]").nth(1).fill(sat.isoformat()); look(pg, 0.6)
    write(pg, nuevo.locator("label:has-text('Aviso') input"), "Cerrado por vacaciones (aviso de ejemplo)", pause=1.0)
    tap(pg, nuevo.locator("button:has-text('Bloquear')"), pause=0.5)
    main_(pg).locator("[aria-labelledby=titulo-vigentes]").locator("text=Cerrado por vacaciones").wait_for(timeout=10000)
    cap(pg, f"Bloqueado el {day_label(sat)}: queda en la lista de bloqueos vigentes"); look(pg, 3.0)
    a = s.close()
    s2 = Seg(b, "11-ajustes-cliente", "mobile", state=TOTAL["state"]["c1"], chap="11 · Ajustes: horarios y bloqueos")
    pg = s2.start("/reservar", text="Así lo ve el cliente en la página de reservas")
    look(pg, 1.2)
    m = main_(pg)
    for _ in range(3):
        btn = m.locator(f"button[aria-label^='{day_label(sat)},'], [role=img][aria-label^='{day_label(sat)},']")
        if btn.count(): break
        m.locator("button[aria-label='Semana siguiente']").click()
    point(pg, btn, pause=1.6)
    if m.locator(f"button[aria-label^='{day_label(sat)},']").count(): tap(pg, btn, pause=1.2)
    cap(pg, "El día bloqueado no ofrece horarios y muestra el aviso de Colo")
    look(pg, 3.6)
    scroll(pg, 300, pause=2.2)
    c = s2.close()
    s3 = Seg(b, "11-ajustes-borrar", "desktop", state=TOTAL["state"]["colo"], chap="11 · Ajustes: horarios y bloqueos")
    pg = s3.start("/colo/ajustes#bloqueos", text="El bloqueo se borra con un toque y el día vuelve a ofrecer horarios")
    vig = main_(pg).locator("[aria-labelledby=titulo-vigentes]")
    point(pg, vig, pause=1.2)
    tap(pg, vig.locator("li:has-text('Cerrado por vacaciones') button").first, pause=0.5)
    vig.locator("text=Cerrado por vacaciones").wait_for(state="detached", timeout=10000)
    look(pg, 2.2)
    return [a, c, s3.close()]

def ch12_ajustes_servicios(b):
    s = Seg(b, "12-ajustes-b", "desktop", state=TOTAL["state"]["colo"], chap="12 · Ajustes: servicios, anticipación y WhatsApp")
    pg = s.start("/colo/ajustes#servicios", text="Servicios: nombre, precio y duración de cada uno; se pueden ordenar y sacar")
    sv = main_(pg).locator("#servicios")
    point(pg, sv, pause=2.4)
    tap(pg, sv.locator("button[aria-label='Editar Claritos']"), pause=0.8)
    cap(pg, "Al editar se cambia el precio o la duración (acá lo cerramos sin guardar)")
    ed = sv.locator("[aria-label='Editar Claritos']")
    point(pg, ed, pause=3.0)
    cancel = ed.locator("button:has-text('Cancelar'), button:has-text('Volver')")
    if cancel.count(): tap(pg, cancel, pause=0.8)
    else: tap(pg, sv.locator("button[aria-label='Editar Claritos']"), pause=0.8)
    cap(pg, "Reservas y contacto: anticipación mínima, días a futuro y WhatsApp de Colo")
    rs = main_(pg).locator("#reservas")
    rs.evaluate("e => e.scrollIntoView({block: 'start', behavior: 'smooth'})"); look(pg, 1.2)
    point(pg, rs.locator("label:has-text('Anticipación mínima')"), pause=2.2)
    point(pg, rs.locator("label:has-text('Días a futuro')"), pause=1.6)
    point(pg, rs.locator("label:has-text('WhatsApp')"), pause=2.0)
    cap(pg, "Avisos: a qué hora sale el recordatorio del día anterior y el resumen del día")
    av = main_(pg).locator("#avisos")
    av.evaluate("e => e.scrollIntoView({block: 'start', behavior: 'smooth'})"); look(pg, 1.2)
    point(pg, av, pause=3.4)
    return [s.close()]

# ---------------------------------------------------------------- fidelización (spec 009)

ACTIVE_SQL = "('reserved', 'confirmed', 'unconfirmed', 'pending_approval')"
MONTH_START_SQL = "((date_trunc('month', now() at time zone 'America/Argentina/Buenos_Aires')) at time zone 'America/Argentina/Buenos_Aires')"

def visita(customer, start, minutes=30):
    """Una visita anterior ya liquidada (Asistió, sin descuento): material de partida cargado con SQL, fuera de cámara."""
    return sql(f"""insert into app.appointments (customer_id, service_id, period, status, price_cents, booked_at, slot_set_at, marked_at, final_price_cents, discount_cents, counts_for_benefits)
      select '{customer}', id, tstzrange(date_trunc('minute', {start}), date_trunc('minute', {start}) + interval '{minutes} min', '[)'), 'attended', price_cents,
             date_trunc('minute', {start}) - interval '5 days', date_trunc('minute', {start}) - interval '5 days', date_trunc('minute', {start}) + interval '{minutes} min', price_cents, 0, true
      from app.services where name = 'Corte' returning id""").splitlines()[0]

def hour_of(i): return sql(f"select to_char(lower(period) at time zone 'America/Argentina/Buenos_Aires', 'HH24:MI') from app.appointments where id = '{i}'")
def flat(loc): return re.sub(r"\s+", " ", loc.inner_text()).replace("\u00a0", " ")
def cobrar(pg): return main_(pg).locator("section[role=status]:has-text('Cobrar')")
def card_hour(pg, hh): return main_(pg).locator(f"[role=tabpanel] li:has-text('{hh}')").first
def benefits(pg): return main_(pg).locator("section[aria-labelledby=titulo-beneficios]")
def need(cond, msg):
    """Si lo que se ve no es lo que el cartel va a decir, el capítulo falla (no se graba un cartel falso)."""
    if not cond: raise AssertionError(msg)

def prep_fidelizacion():
    """Fuera de cámara: deja a «Cliente de prueba 1» con 2 visitas del mes ya liquidadas, una 3.ª visita (pasó hace un rato) y una
    4.ª en curso (Ahora), para llegar al 4.º corte del mes sin esperar semanas. Los beneficios tienen que estar en sus valores iniciales."""
    one = customer_of("cliente1@example.com")
    now_ba = datetime.now(BA)
    need(now_ba - now_ba.replace(day=1, hour=0, minute=0, second=0, microsecond=0) > timedelta(hours=4),
         "faltan menos de 4 h desde el 1.º del mes en Buenos Aires: las visitas de partida no entrarían en el mismo mes; grabar después")
    reglas = sql("select kind || '|' || coalesce(n::text, '') || '|' || percent || '|' || (deactivated_at is null) from app.benefit_rules order by kind, n nulls last")
    need(reglas.splitlines() == ["birthday||15|true", "every_nth|10|15|true", "nth_in_month|4|10|true"], f"los beneficios no están en sus valores iniciales: {reglas!r}")
    acct = sql(f"select account_user_id from app.customers where id = '{one}'")
    sql(f"update app.appointments set status = 'cancelled' where customer_id in (select id from app.customers where account_user_id = '{acct}') and status in {ACTIVE_SQL}")
    sql(f"update app.appointments set status = 'cancelled' where status in {ACTIVE_SQL} and lower(period) between now() - interval '3 hours' and now() + interval '1 hour'")
    # Visitas de este mes que ya tenga (por ejemplo, la «Asistió con otro servicio» del capítulo 8): no pueden quedar después del 3.er turno.
    sql(f"""update app.appointments set period = tstzrange(lower(period) - interval '3 hours', upper(period) - interval '3 hours', '[)'),
            marked_at = marked_at - interval '3 hours', booked_at = booked_at - interval '3 hours', slot_set_at = slot_set_at - interval '3 hours'
            where customer_id = '{one}' and status = 'attended' and counts_for_benefits and lower(period) > now() - interval '50 minutes' and lower(period) >= {MONTH_START_SQL} + interval '3 hours'""")
    k = int(sql(f"select count(*) from app.appointments where customer_id = '{one}' and status = 'attended' and counts_for_benefits and lower(period) >= {MONTH_START_SQL}"))
    need(k <= 2, f"el cliente ya tiene {k} visitas este mes: no se puede mostrar el 4.º corte")
    for off in (100, 60)[:2 - k]: visita(one, f"now() - interval '{off} min'")
    t3 = turno(one, "now() - interval '35 min'", minutes=20)
    t4 = turno(one, "now() - interval '5 min'")
    TOTAL.update(one=one, t3=t3, t4=t4, h3=hour_of(t3), h4=hour_of(t4))
    tick()

def ch13_beneficios(b):
    s = Seg(b, "13-beneficios", "desktop", state=TOTAL["state"]["colo"], chap="13 · Fidelización: beneficios en Ajustes")
    pg = s.start("/colo/ajustes#beneficios", text="Fidelización: Colo define los descuentos por fidelidad en Ajustes → Beneficios")
    sec = main_(pg).locator("#beneficios"); sec.wait_for(timeout=15000)
    look(pg, 1.5)
    t = flat(sec)
    need(all(x in t for x in ["4.º corte del mes 10 % de descuento", "Corte n.º 10 15 % de descuento", "Cumpleaños 15 % · 3 días antes y 3 después"]), f"los beneficios iniciales no son los esperados: {t[:300]}")
    point(pg, sec.locator("li:has-text('4.º corte del mes')"), pause=0.6)
    cap(pg, "Hay tres beneficios desde el inicio: 4.º corte del mes (10 %), corte n.º 10 (15 %) y cumpleaños (15 %)"); look(pg, 3.6)
    suma = sec.locator("text=Los beneficios activos suman 40 %.")
    point(pg, suma, pause=0.5)
    cap(pg, "La app avisa cuánto suman los beneficios activos y cuánto sale un Corte en el peor caso"); look(pg, 3.6)
    tap(pg, sec.locator("button[aria-label='Editar 4.º corte del mes']"), pause=0.8)
    cap(pg, "Se puede editar el porcentaje (el tipo de beneficio no se cambia)"); look(pg, 1.6)
    pct = sec.get_by_label("Descuento (%)")
    write(pg, pct, "90", pause=0.6)
    tap(pg, sec.locator("button:text-is('Guardar cambios')"), pause=0.5)
    sec.locator("text=Los beneficios activos no pueden sumar más de 100 %. Con este sumarían 120 %.").wait_for(timeout=10000)
    cap(pg, "Si la suma pasa de 100 %, no deja guardar: dice cuánto sumaría (120 %)"); look(pg, 3.6)
    tap(pg, sec.locator("button:text-is('Cancelar')"), pause=0.8)
    cap(pg, "Se cancela: no se guardó nada"); look(pg, 1.6)
    tap(pg, sec.locator("button[aria-label='Apagar Cumpleaños']"), pause=0.5)
    sec.locator("text=Apagaste Cumpleaños.").wait_for(timeout=10000)
    cap(pg, "También se puede apagar un beneficio: queda «Apagado» y deja de sumar"); look(pg, 3.0)
    tap(pg, sec.locator("button[aria-label='Encender Cumpleaños']"), pause=0.5)
    sec.locator("text=Encendiste Cumpleaños.").wait_for(timeout=10000)
    cap(pg, "Se vuelve a encender con sus valores. Los cambios valen para los turnos que se marquen desde ahora"); look(pg, 3.4)
    return [s.close()]

def ch14_progreso(b):
    prep_fidelizacion()
    s = Seg(b, "14-progreso", "mobile", state=TOTAL["state"]["c1"], chap="14 · El cliente ve su progreso")
    pg = s.start("/turnos", text="Fidelización: en Inicio el cliente ve «Tus beneficios», con una barra de progreso")
    sec = benefits(pg); sec.wait_for(timeout=15000)
    t = flat(sec)
    need("2 de 4" in t and "Te faltan 2 cortes este mes." in t and "2 de 10" in t, f"el progreso no es 2 de 4 / 2 de 10: {t[:300]}")
    look(pg, 1.2)
    point(pg, sec.locator("text=4.º corte del mes").first, pause=0.4)
    cap(pg, "4.º corte del mes: lleva 2 de 4 cortes. La barra se llena con cada visita"); look(pg, 3.4)
    point(pg, sec.locator("text=Corte n.º 10").first, pause=0.4)
    cap(pg, "Corte n.º 10: cuenta todos sus cortes (2 de 10)"); look(pg, 3.0)
    point(pg, sec.locator("text=Cumpleaños").first, pause=0.4)
    cap(pg, "Cumpleaños: todavía «Sin cargar»; se carga en Mi perfil"); look(pg, 3.0)
    return [s.close()]

def ch15_descuento(b):
    TOTAL["cap"] = {}
    a = Seg(b, "15-descuento-a", "mobile", state=TOTAL["state"]["colo"], chap="15 · Colo marca Asistió: descuento y cobro")
    pg = a.start("/colo", text="Colo marca Asistió. Primero la 3.ª visita del mes: todavía sin descuento")
    c3 = card_hour(pg, TOTAL["h3"]); c3.wait_for(timeout=15000)
    point(pg, c3, pause=1.4)
    tap(pg, c3.locator("button:text-is('Asistió')"), pause=0.5)
    cobrar(pg).first.wait_for(timeout=10000)
    pt = flat(cobrar(pg).first)
    need(re.search(r"\$\s*18\.000", pt) and "Descuento total" not in pt, f"el cobro de la 3.ª visita no es $ 18.000 sin descuento: {pt[:150]}")
    scroll_top(pg, pause=1.0)
    cap(pg, "Aparece «Cobrar $ 18.000»: es el precio base, sin descuento"); look(pg, 3.6)
    a_ = a.close()

    s2 = Seg(b, "15-descuento-b", "mobile", state=TOTAL["state"]["c1"], chap="15 · Colo marca Asistió: descuento y cobro")
    pg = s2.start("/turnos", text="El cliente ya ve su avance: 3 de 4 y que su próximo corte tiene descuento")
    sec = benefits(pg); sec.wait_for(timeout=15000)
    t = flat(sec)
    need("3 de 4" in t and "Tu próximo corte tiene 10 % de descuento." in t, f"el cliente no ve 3 de 4 con el aviso del próximo corte: {t[:300]}")
    point(pg, sec.locator("text=Tu próximo corte tiene 10 % de descuento.").first, pause=3.0)
    tap(pg, bell(pg), pause=0.5)
    ventana(pg).wait_for(timeout=8000); ventana(pg).locator("li").first.wait_for(timeout=8000)
    need("Tu próximo corte tiene 10 % de descuento" in flat(ventana(pg)), "el aviso del próximo corte no está en la campana")
    cap(pg, "Y le llegó un aviso: «Tu próximo corte tiene 10 % de descuento»"); look(pg, 3.6)
    b_ = s2.close()

    c = Seg(b, "15-descuento-c", "mobile", state=TOTAL["state"]["colo"], chap="15 · Colo marca Asistió: descuento y cobro")
    pg = c.start("/colo", text="Ahora está en curso el 4.º corte del mes: la tarjeta ya muestra el descuento estimado")
    ahora = main_(pg).locator("section:has(h2:text-is('Ahora'))"); ahora.wait_for(timeout=15000)
    at = flat(ahora)
    need(re.search(r"\$\s*16\.200", at) and "−10 %" in at and "Estimado" in at, f"Ahora no muestra el estimado 16.200 (−10 %): {at[:200]}")
    point(pg, ahora, pause=3.4)
    tap(pg, ahora.locator("button:text-is('Asistió')"), pause=0.5)
    cobrar(pg).first.filter(has_text="16.200").wait_for(timeout=10000)
    pt = flat(cobrar(pg).first)
    need("Descuento total" in pt and "1.800" in pt and "(10 %)" in pt and "4.º corte del mes" in pt and "18.000" in pt, f"el desglose no es el esperado: {pt[:250]}")
    cap(pg, "«Cobrar $ 16.200»: precio base $ 18.000 y 4.º corte del mes − $ 1.800 (10 %)"); look(pg, 4.4)
    cap(pg, "El aviso sigue a la vista aunque se cambie de pestaña")
    tap(pg, main_(pg).locator("[role=tab]:has-text('Atendidos')"), pause=1.0)
    need(cobrar(pg).count() == 1, "el aviso de cobro se perdió al cambiar de pestaña")
    tap(pg, main_(pg).locator("[role=tab]:has-text('Próximos')"), pause=1.0)
    tap(pg, cobrar(pg).first.locator("button:text-is('Listo')"), pause=0.8)
    cap(pg, "«Listo» lo cierra. El descuento definitivo se calcula al marcar Asistió; antes es un estimado"); look(pg, 3.6)
    return [a_, b_, c.close()]

def ch16_ficha_correccion(b):
    one = TOTAL["one"]
    s = Seg(b, "16-ficha", "mobile", state=TOTAL["state"]["colo"], chap="16 · Ficha y corrección")
    pg = s.start(f"/colo/clientes/{one}", text="La ficha del cliente ahora tiene «Beneficios»: su progreso y los descuentos otorgados")
    ft = flat(main_(pg))
    need("4 de 4" in ft and "Descuentos otorgados: 1 ·" in ft and "1.800" in ft, f"la ficha no muestra 4 de 4 y el descuento otorgado: {ft[:300]}")
    point(pg, main_(pg).locator("h2:text-is('Beneficios')"), pause=0.8)
    look(pg, 2.0)
    point(pg, main_(pg).locator("text=Descuentos otorgados").first, pause=0.5)
    cap(pg, "Descuentos otorgados: 1 por $ 1.800 (el 4.º corte de este mes)"); look(pg, 3.4)
    a = s.close()

    c = Seg(b, "16-correccion", "mobile", state=TOTAL["state"]["colo"], chap="16 · Ficha y corrección")
    pg = c.start("/colo", text="Si Colo se equivocó, corrige hasta 48 h después. Acá lo pasa a «No vino»")
    tap(pg, main_(pg).locator("[role=tab]:has-text('Atendidos')"), pause=1.0)
    card = card_hour(pg, TOTAL["h4"]); card.wait_for(timeout=10000)
    tap(pg, card.locator("button:text-is('Corregir')"), pause=0.6)
    need("¿No vino? Se borran el cobro y los descuentos, y se le avisa la falta." in flat(card), "no aparece el texto de la corrección a «No vino»")
    cap(pg, "Corregir a «No vino» borra el cobro y los descuentos, y le avisa la falta"); look(pg, 3.4)
    tap(pg, card.locator("button:text-is('Cambiar a No vino')"), pause=0.8)
    for _ in range(40):
        if status(TOTAL["t4"]) == "no_show": break
        pg.wait_for_timeout(250)
    need(status(TOTAL["t4"]) == "no_show", "la corrección a No vino no se guardó")
    cap(pg, "Corregido: ya no hay cobro ni descuento en ese turno"); look(pg, 2.4)
    d = c.close()

    e = Seg(b, "16-cliente", "mobile", state=TOTAL["state"]["c1"], chap="16 · Ficha y corrección")
    pg = e.start("/turnos", text="Y el progreso del cliente baja: vuelve a 3 de 4")
    sec = benefits(pg); sec.wait_for(timeout=15000)
    t = flat(sec)
    need("3 de 4" in t and "Completaste" not in t, f"el progreso no bajó a 3 de 4: {t[:300]}")
    point(pg, sec.locator("text=3 de 4").first, pause=3.4)
    return [a, d, e.close()]

def ch17_cumple(b):
    one, d = TOTAL["one"], TOTAL["day"]
    today = datetime.now(BA).date(); birthday = today + timedelta(days=2)
    s = Seg(b, "17-cumple-a", "mobile", state=TOTAL["state"]["c1"], chap="17 · Cumpleaños")
    pg = s.start("/perfil", text="Cumpleaños: el cliente lo carga en Mi perfil (es opcional, sin año)")
    form = main_(pg).locator("form:has(select[name=birthDay])")
    form.locator("select[name=birthDay]").wait_for(timeout=15000)
    cap(pg, "Para el ejemplo, un cumpleaños que cae dentro de dos días"); look(pg, 1.2)
    point(pg, form.locator("legend:has-text('Cumpleaños')"), pause=0.8)
    form.locator("select[name=birthDay]").select_option(str(birthday.day)); look(pg, 0.6)
    form.locator("select[name=birthMonth]").select_option(str(birthday.month)); look(pg, 0.8)
    tap(pg, form.locator("button[type=submit]"), pause=0.5)
    main_(pg).locator("[role=status]:has-text('Guardado')").wait_for(timeout=10000)
    cap(pg, "Guardado. El descuento de cumpleaños vale 3 días antes y 3 días después"); look(pg, 2.4)
    pg.reload(wait_until="networkidle")
    form = main_(pg).locator("form:has(select[name=birthDay])")
    need(form.locator("select[name=birthDay]").input_value() == str(birthday.day) and form.locator("select[name=birthMonth]").input_value() == str(birthday.month), "el cumpleaños no quedó guardado al reabrir Mi perfil")
    point(pg, form.locator("legend:has-text('Cumpleaños')"), pause=0.5)
    cap(pg, "Al volver a abrir Mi perfil, el cumpleaños sigue cargado"); look(pg, 2.6)
    a = s.close()
    # Fuera de cámara: el aviso de cumpleaños lo emite el reloj (paso del reloj desde las 10:00 de Buenos Aires).
    tick(TICK_B)
    sent = int(sql(f"select count(*) from app.notifications where customer_id = '{one}' and kind = 'birthday_week'"))
    need(sent == 1, f"el reloj no emitió el aviso de cumpleaños ({sent}); grabar después de las 10:00 de Buenos Aires o con TICK_URL a una copia con la hora adelantada")

    s2 = Seg(b, "17-cumple-b", "mobile", state=TOTAL["state"]["c1"], chap="17 · Cumpleaños")
    pg = s2.start("/turnos", text="Ya está dentro del período: Inicio muestra el cumpleaños como «Disponible»")
    sec = benefits(pg); sec.wait_for(timeout=15000)
    t = flat(sec)
    need("Disponible" in t and "Tu corte tiene 15 % de descuento hasta el" in t, f"el cumpleaños no figura Disponible: {t[-250:]}")
    point(pg, sec.locator("text=Disponible").first, pause=3.0)
    tap(pg, bell(pg), pause=0.5)
    ventana(pg).wait_for(timeout=8000); ventana(pg).locator("li").first.wait_for(timeout=8000)
    need("Tu cumpleaños tiene descuento" in flat(ventana(pg)), "el aviso de cumpleaños no está en la campana")
    cap(pg, "Y le llegó el aviso «Tu cumpleaños tiene descuento»"); look(pg, 3.4)
    b_ = s2.close()

    s3 = Seg(b, "17-cumple-c", "mobile", state=TOTAL["state"]["c1"], chap="17 · Cumpleaños")
    pg = s3.start("/reservar", text="Al reservar, el descuento se estima apenas se elige el día: todavía sin horario")
    m = main_(pg)
    radio = m.locator("[role=radiogroup] [role=radio]:has-text('Para mí')")
    if radio.count(): tap(pg, radio, pause=0.8)
    for _ in range(3):
        btn = m.locator(f"button[aria-label^='{day_label(d)},']")
        if btn.count(): break
        m.locator("button[aria-label='Semana siguiente']").click()
    tap(pg, btn, pause=1.0)
    aside = m.locator("aside")
    at = flat(aside)
    need("elegí un horario" in at and "Estimado" in at and re.search(r"\$\s*15\.300", at) and "−15 %" in at, f"el resumen no muestra el estimado 15.300 (−15 %): {at[:250]}")
    need("El descuento se confirma cuando Colo marca tu turno." in at, "falta la aclaración de que el descuento se confirma al marcar")
    cap(pg, "Sin elegir horario ya dice: Total $ 15.300 (−15 %), «Estimado»")
    point(pg, aside, pause=3.2)
    tap(pg, aside.locator("summary:has-text('Ver detalle')"), pause=0.8)
    need(re.search(r"\$\s*2\.700", flat(aside)) and "Cumpleaños (15 %)" in flat(aside), "el detalle no muestra Cumpleaños (15 %) − $ 2.700")
    cap(pg, "El detalle: precio base $ 18.000, cumpleaños − $ 2.700. Se confirma cuando Colo marca el turno"); look(pg, 4.0)
    starts = m.locator("button[aria-label$='elegir este horario']"); starts.first.wait_for(timeout=10000)
    cap(pg, "Se elige el horario y se reserva como siempre")
    s_ = starts.nth(2); label = s_.inner_text().strip()
    tap(pg, s_, pause=0.8)
    m.locator(f"aside:has-text('{label}')").wait_for()
    tap(pg, m.locator("aside button:has-text('Reservar')"), pause=0.5)
    pg.wait_for_url("**/turnos*", timeout=20000)
    art = main_(pg).locator("article[aria-label='Tu próximo turno']"); art.wait_for(timeout=15000)
    at = flat(art)
    need("antes $" in at and re.search(r"\$\s*15\.300", at) and "estimado" in at, f"Inicio no muestra el estimado en el próximo turno: {at[-250:]}")
    cap(pg, "En Inicio, el turno muestra «antes $ 18.000» y $ 15.300 «estimado»"); look(pg, 4.0)
    return [a, b_, s3.close()]

def ch18_estetica(b):
    d = TOTAL["day"]
    s = Seg(b, "18-escritorio", "desktop", scheme="light", state=TOTAL["state"]["colo"], chap="18 · Escritorio y tema oscuro")
    pg = s.start(f"/colo?dia={d.isoformat()}", text="En computadora, el panel de Colo usa un riel lateral con las secciones")
    look(pg, 3.0)
    tap(pg, pg.locator("button[role=switch][aria-label='Tema oscuro']"), pause=1.0)
    cap(pg, "Tema oscuro: un interruptor arriba, disponible para todos"); look(pg, 3.0)
    tap(pg, pg.locator("nav[aria-label=Secciones]:visible a:has-text('Clientes')"), pause=1.0)
    pg.wait_for_url("**/colo/clientes"); pg.wait_for_load_state("networkidle")
    cap(pg, "Clientes, en oscuro y en pantalla ancha"); look(pg, 2.6)
    tap(pg, pg.locator("nav[aria-label=Secciones]:visible a:has-text('Agenda')"), pause=1.0)
    look(pg, 1.5)
    a = s.close()
    s2 = Seg(b, "18-escritorio-cliente", "desktop", scheme="dark", state=TOTAL["state"]["c1"], chap="18 · Escritorio y tema oscuro")
    pg = s2.start("/turnos", text="El cliente también puede usar la app en computadora, con tema oscuro")
    look(pg, 3.6)
    tap(pg, pg.locator("nav[aria-label=Secciones]:visible a:has-text('Reservar')"), pause=1.0)
    pg.wait_for_url("**/reservar*"); look(pg, 2.6)
    return [a, s2.close()]

def ch19_cierre(b):
    cumple = ("El <b>aviso de cumpleaños</b> lo emitió una copia de la app con la hora adelantada: el reloj real lo envía desde las 10:00 de Buenos Aires y se grabó de madrugada. No se vio con el reloj real de producción."
              if SHIFTED else "El <b>aviso de cumpleaños</b> salió del reloj de la app local, que lo envía desde las 10:00 de Buenos Aires. No se vio con el reloj de producción.")
    html = card_html("Para tener en cuenta", "Qué NO se vio en este video", "Este recorrido fue en un entorno de pruebas local, con datos inventados. Falta o no se muestra:",
        ["<b>Ingreso real con Google</b>: no se puede automatizar; se prueba a mano. Acá se entró con cuentas de prueba.",
         "<b>Notificaciones push reales en el celular</b>: solo se vio la campana y la bandeja de avisos. " + cumple,
         "<b>Descuentos estimados</b>: lo que se ve al reservar o en Inicio es una estimación; el descuento definitivo se calcula cuando Colo marca Asistió.",
         "Para mostrar en minutos lo que tarda horas o días (pedido de confirmación, turnos de ayer, faltas anteriores, <b>visitas del mes para llegar al 4.º corte</b>), esos turnos de prueba se cargaron de antemano en la base y el reloj de avisos se disparó a mano.",
         "Los horarios, precios, duraciones y porcentajes que se ven son los cargados hasta ahora y se editan en Ajustes."],
        foot="Gracias por mirar · El Colo · Barbería y Peluquería", item_delay=1.0, k=0.8)
    return [card_segment(b, "19-cierre", html, 22.0)]

CHAPTERS = [
    (0, "Presentación", ch0_titulo),
    (1, "Ingreso", ch1_ingreso),
    (2, "Cliente: reservar, cambiar, cancelar", ch2_cliente),
    (3, "Personas a cargo", ch3_a_cargo),
    (4, "Colo: agenda y cargar turno", ch4_colo_agenda),
    (5, "Enlace sin cuenta y vincular", ch5_enlace),
    (6, "Confirmación automática", ch6_confirmacion),
    (7, "Avisos", ch7_avisos),
    (8, "Asistencia y faltas", ch8_asistencia),
    (9, "Aprobación de reservas", ch9_aprobacion),
    (10, "Clientes: búsqueda, ficha y bloqueo", ch10_clientes),
    (11, "Ajustes: horarios y bloqueos", ch11_ajustes_horarios),
    (12, "Ajustes: servicios, anticipación y WhatsApp", ch12_ajustes_servicios),
    (13, "Fidelización: beneficios en Ajustes", ch13_beneficios),
    (14, "El cliente ve su progreso", ch14_progreso),
    (15, "Colo marca Asistió: descuento y cobro", ch15_descuento),
    (16, "Ficha y corrección", ch16_ficha_correccion),
    (17, "Cumpleaños", ch17_cumple),
    (18, "Escritorio y tema oscuro", ch18_estetica),
    (19, "Cierre", ch19_cierre),
]

# ---------------------------------------------------------------- armado final

def run_chapters(only):
    results = {}
    with sync_playwright() as p:
        b = p.chromium.launch()
        setup_world(b)
        for num, title, fn in CHAPTERS:
            if only and num not in only: continue
            t = time.time(); print(f"== Capítulo {num}: {title}")
            try:
                tick()
                segs = fn(b)
                results[num] = (title, segs)
                print(f"   ok ({time.time() - t:.0f} s de guion)")
            except Exception:
                CHAPTER_ERRORS.append((num, title, traceback.format_exc()))
                print(f"   ✗ FALLÓ el capítulo {num}:\n" + textwrap.indent(traceback.format_exc(), "   "))
        b.close()
    return results

def ff(*args):
    r = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args], capture_output=True, text=True)
    if r.returncode: raise RuntimeError(r.stderr)

def probe(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)], capture_output=True, text=True).stdout.strip()
    return float(out or 0)

def assemble(results):
    clips = []
    for num in sorted(results):
        title, segs = results[num]
        parts = []
        for i, sg in enumerate(segs):
            out = CAPS / f"{num:02d}-{i}.mp4"
            vf = "fps=30,format=yuv420p"
            if sg["kind"] == "mobile":
                n, _, ttl = sg["chap"].partition(" · ")
                lf = CAPS / f"txt-{num:02d}-title.txt"; lf.write_text("\n".join(textwrap.wrap(ttl, 17)))
                kf = CAPS / f"txt-{num:02d}-kick.txt"; kf.write_text(f"CAPÍTULO {n}")
                rf = CAPS / "txt-right.txt"; rf.write_text("ENTORNO DE PRUEBAS\nDatos inventados\nCuentas de prueba")
                fb, fs = "/usr/share/fonts/opentype/inter/Inter-Bold.otf", "/usr/share/fonts/opentype/inter/Inter-SemiBold.otf"
                vf = (f"scale=-2:720:flags=lanczos,pad=1280:720:(ow-iw)/2:0:color=0x{NAVY[1:]},"
                      f"drawtext=fontfile={fb}:textfile={kf}:fontcolor=0xffc857:fontsize=22:x=56:y=250,"
                      f"drawtext=fontfile={fb}:textfile={lf}:fontcolor=white:fontsize=40:line_spacing=12:x=56:y=290,"
                      f"drawtext=fontfile={fs}:textfile={rf}:fontcolor=0x7f8fb3:fontsize=21:line_spacing=10:x=870:y=330,"
                      f"fps=30,format=yuv420p")
            ff("-ss", f"{sg['trim']:.2f}", "-i", str(sg["path"]), "-vf", vf, "-r", "30", "-c:v", "libx264", "-crf", "20", "-preset", "medium", "-an", str(out))
            parts.append(out)
        chap = CAPS / f"capitulo-{num:02d}.mp4"
        if len(parts) == 1: shutil.copy(parts[0], chap)
        else:
            lst = CAPS / f"lista-{num:02d}.txt"; lst.write_text("".join(f"file '{p}'\n" for p in parts))
            ff("-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", str(chap))
        for p_ in parts: p_.unlink()
        dur = probe(chap)
        clips.append((num, title, chap, dur))
        ff("-ss", f"{min(dur * 0.55, dur - 0.1):.2f}", "-i", str(chap), "-frames:v", "1", str(FRAMES / f"capitulo-{num:02d}.png"))
        print(f"  capítulo {num:>2} · {title}: {dur:.1f} s")
    lst = OUT / "lista.txt"; lst.write_text("".join(f"file '{c[2]}'\n" for c in clips))
    final = OUT / ARGS.name
    ff("-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", "-movflags", "+faststart", str(final))
    return final, clips

if __name__ == "__main__":
    only = {int(x) for x in ARGS.only.split(",") if x.strip()}
    results = run_chapters(only)
    if not ARGS.no_assemble and results:
        final, clips = assemble(results)
        print(f"\nVideo: {final} · {probe(final):.1f} s")
    if CHAPTER_ERRORS:
        print("\nCapítulos con error:", [(n, t) for n, t, _ in CHAPTER_ERRORS]); sys.exit(1)
