"""Pruebas de punta a punta de la spec 009 (fidelización: beneficios, descuentos y progreso). Solo local:
python3 -I tests/e2e/fidelizacion.py [URL]. Usa la app en :3100 (ver README) con CRON_SECRET exportado y la base local
(docker `supabase_db_barber-colo`). Las visitas anteriores y los turnos "Ahora" se cargan con SQL (la app no deja reservar en
el pasado). Usa "Cliente de prueba 1", "Cliente de prueba 2", "Colo (barbero)" y un invitado; deja todo como estaba, incluidos
los tres beneficios en sus valores iniciales (4.º corte del mes 10 %, corte n.º 10 15 %, cumpleaños 15 % con 3 días).

Recorre: Ajustes → Beneficios (iniciales, error de suma sobre 100 %, apagar y encender), el 4.º corte del mes marcado con
"Cobrar $ 16.200" (que sigue a la vista al cambiar de pestaña y al actualizarse la agenda, y se va con "Listo", con otro
turno marcado, con la corrección a Faltó y al cambiar de día), el progreso del cliente y el aviso del próximo corte, la
corrección a Faltó que baja el progreso, el cumpleaños (aviso del reloj, Inicio, resumen de Reservar sin elegir horario,
estimado del próximo turno), la ficha, el invitado (solo la nota), el enlace `/t#token` y el mensaje de WhatsApp (solo el
precio base, RF-40) y la segunda cuenta que no ve nada de la primera (RF-6). Mide marcar Asistió con 4G lento (RNF-4).

Reloj (RF-35): el aviso de cumpleaños sale desde las 10:00 de Buenos Aires y `POST /api/cron/tick` usa la hora del
servidor. Antes de esa hora la corrida comprueba que el reloj NO avisa y deja el aviso como "pendiente humano"; para probarlo
de todos modos, `TICK_URL=http://localhost:PUERTO` apunta el reloj a otra copia de la app con la hora adelantada (mismo día de
Buenos Aires, después de las 10:00). Capturas a 360 y 1440 px, claro y oscuro, en SHOTS_DIR (por defecto /tmp/shots)."""
import os, re, subprocess, sys, time, json, random, string, urllib.error, urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

B = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100").rstrip("/")
TICK_B = os.environ.get("TICK_URL", B).rstrip("/")
CRON = os.environ["CRON_SECRET"]
SHOTS = os.environ.get("SHOTS_DIR", "/tmp/shots"); os.makedirs(SHOTS, exist_ok=True)
BA = ZoneInfo("America/Argentina/Buenos_Aires")
DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
SUF = "".join(random.choice(string.ascii_lowercase) for _ in range(5)).capitalize()
MANUAL = f"Fidelidad Enlace {SUF}"
fails, pendientes, medidas = [], [], {}
class Skip(Exception): pass

def ok(c, m):
    print(("✓ " if c else "✗ ") + m)
    if not c: fails.append(m)

def pend(m):
    """Un criterio que esta corrida no pudo automatizar: se dice, no se omite."""
    print("~ PENDIENTE HUMANO: " + m)
    pendientes.append(m)

def sql(q):
    out = subprocess.run(["docker", "exec", "supabase_db_barber-colo", "psql", "-U", "postgres", "-tAqc", q], capture_output=True, text=True, check=True)
    return out.stdout.strip()

def tick():
    req = urllib.request.Request(TICK_B + "/api/cron/tick", method="POST", headers={"x-cron-secret": CRON})
    try:
        with urllib.request.urlopen(req, timeout=30) as r: return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e: return e.code, None

def login(b, account, scheme="light", width=360):
    ctx = b.new_context(viewport={"width": width, "height": 800}, color_scheme=scheme)
    pg = ctx.new_page()
    pg.goto(B + "/", wait_until="networkidle")
    pg.click(f"button:has-text('{account}')")
    pg.wait_for_url(lambda u: "/turnos" in u or "/colo" in u, timeout=15000); pg.wait_for_load_state("networkidle")
    return ctx, pg

def main_(pg): return pg.locator("main:visible")
def text_of(pg): return re.sub(r"\s+", " ", main_(pg).inner_text())
def customer_of(email): return sql(f"select c.id from app.customers c join auth.users u on u.id = c.account_user_id where u.email = '{email}' and c.role = 'holder'")
def money(text, pesos): return re.search(r"\$\s*" + re.escape(pesos), text) is not None  # "16.200" con o sin espacio duro

# ── capturas: la misma página a 360 y 1440 px, en claro y oscuro ──
VARIANTS = [(360, "claro"), (360, "oscuro"), (1440, "claro"), (1440, "oscuro")]
shots_taken = []
def shots(pg, name, mode="alta", section=None):
    """`alta`: la página entera (la ventana se estira al alto del contenido: las barras fijas quedan donde las ve la persona);
    `ventana`: lo que se ve sin desplazarse; `seccion`: la sección (selector `section`) arriba de la ventana."""
    for w, scheme in VARIANTS:
        pg.emulate_media(color_scheme="dark" if scheme == "oscuro" else "light")
        pg.set_viewport_size({"width": w, "height": 900}); pg.evaluate("window.scrollTo(0, 0)"); pg.wait_for_timeout(300)
        if mode == "alta":
            for _ in range(2):
                h = pg.evaluate("document.documentElement.scrollHeight")
                pg.set_viewport_size({"width": w, "height": max(700, min(h, 2800))}); pg.wait_for_timeout(250)
        elif mode == "seccion":
            pg.evaluate("(sel) => { const e = document.querySelector(sel); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 84); }", section)
            pg.wait_for_timeout(200)
        path = f"{SHOTS}/009-{name}-{w}-{scheme}.png"
        pg.screenshot(path=path)
        shots_taken.append(path)
    pg.set_viewport_size({"width": 360, "height": 800}); pg.emulate_media(color_scheme="light"); pg.wait_for_timeout(200)

# ── datos con SQL ──
def visita(customer, start, minutes=30):
    """Un turno Asistió ya liquidado sin descuento (una visita anterior). `start`: expresión SQL del inicio."""
    return sql(f"""insert into app.appointments (customer_id, service_id, period, status, price_cents, booked_at, slot_set_at, marked_at, final_price_cents, discount_cents, counts_for_benefits)
      select '{customer}', id, tstzrange(date_trunc('minute', {start}), date_trunc('minute', {start}) + interval '{minutes} min', '[)'), 'attended', price_cents,
             date_trunc('minute', {start}) - interval '5 days', date_trunc('minute', {start}) - interval '5 days', date_trunc('minute', {start}) + interval '{minutes} min', price_cents, 0, true
      from app.services where name = 'Corte' returning id""").splitlines()[0]

def turno(customer, start, minutes=30, status="reserved"):
    return sql(f"""insert into app.appointments (customer_id, service_id, period, status, price_cents, booked_at, slot_set_at)
      select '{customer}', id, tstzrange(date_trunc('minute', {start}), date_trunc('minute', {start}) + interval '{minutes} min', '[)'), '{status}', price_cents,
             now() - interval '5 days', now() - interval '5 days'
      from app.services where name = 'Corte' returning id""").splitlines()[0]

def status(i): return sql(f"select status from app.appointments where id = '{i}'")
def kinds(i): return sql(f"select coalesce(string_agg(audience || ':' || kind, ',' order by created_at), '') from app.notifications where appointment_id = '{i}'")
def hour_of(i): return sql(f"select to_char(lower(period) at time zone 'America/Argentina/Buenos_Aires', 'HH24:MI') from app.appointments where id = '{i}'")
def settle_of(i): return sql(f"select status || '|' || coalesce(final_price_cents::text, '') || '|' || coalesce(discount_cents::text, '') || '|' || coalesce(counts_for_benefits::text, '') from app.appointments where id = '{i}'")
def details_of(i): return sql(f"select coalesce(string_agg(kind || ':' || coalesce(n::text, '') || ':' || percent || ':' || amount_cents, ',' order by kind), '') from app.settlement_discounts where appointment_id = '{i}'")
def rules(): return sql("select kind || '|' || coalesce(n::text, '') || '|' || percent || '|' || coalesce(window_days::text, '') || '|' || (deactivated_at is null) from app.benefit_rules order by kind, n nulls last")

def wait_status(i, want, secs=10):
    end = time.time() + secs
    while time.time() < end:
        if status(i) == want: return True
        time.sleep(0.2)
    return False

def tab_count(m, name): return m.locator(f"[role=tab]:has-text('{name}') span").inner_text().strip()
def panel(m): return m.locator("section[role=status]:has-text('Cobrar')")
def card_by_hour(m, hh): return m.locator(f"[role=tabpanel] li:has-text('{hh}')").first

def timed_mark(pg, locator, amount):
    """Toca y mide hasta que aparece el aviso 'Cobrar' con `amount` (lo que Colo necesita)."""
    t = time.time(); locator.click()
    main_(pg).locator(f"section[role=status]:has-text('Cobrar'):has-text('{amount}')").first.wait_for(timeout=10000)
    return time.time() - t

def rtt(pg):
    """Una ida y vuelta al servidor con la red como esté: con el 4G simulado tiene que dar más de 150 ms (si no, la simulación no se aplicó)."""
    return pg.evaluate("async () => { const t = performance.now(); await fetch('/favicon.ico', { cache: 'no-store' }); return performance.now() - t; }") / 1000

def lento(ctx, pg, on):
    cdp = ctx.new_cdp_session(pg); cdp.send("Network.enable")
    if on: cdp.send("Network.emulateNetworkConditions", {"offline": False, "latency": 150, "downloadThroughput": 200_000, "uploadThroughput": 93_750})
    else: cdp.send("Network.emulateNetworkConditions", {"offline": False, "latency": 0, "downloadThroughput": -1, "uploadThroughput": -1})
    return cdp

# ── la tarjeta del cliente (Inicio) ──
def beneficios(pg):
    pg.goto(B + "/turnos", wait_until="networkidle")
    s = main_(pg).locator("section[aria-labelledby=titulo-beneficios]")
    return re.sub(r"\s+", " ", s.inner_text()) if s.count() else ""

# ── Reservar: el día elegido, sin horario ──
def pick_day(pg, d):
    label = f"{DIAS[d.weekday()]} {d.day} de {MESES[d.month - 1]}"
    m = main_(pg)
    for _ in range(4):
        btn = m.locator(f"button[aria-label^='{label},']")
        if btn.count(): break
        m.locator("button[aria-label='Semana siguiente']").click(); pg.wait_for_timeout(150)
    btn.click(); pg.wait_for_timeout(300)

# ── "Cargar turno" de Colo (copiado de manuales.py: es el flujo real que arma el enlace y el mensaje) ──
def wa_text(href):
    from urllib.parse import parse_qs, urlparse
    return parse_qs(urlparse(href).query)["text"][0]
def link_of(text):
    m = re.search(r"(https?://\S+/t#\S+)", text)
    return m.group(1) if m else None

now_ba = datetime.now(BA)
after10 = now_ba.hour >= 10

with sync_playwright() as p:
    b = p.chromium.launch()
    c1ctx, c1 = login(b, "Cliente de prueba 1")
    c2ctx, c2 = login(b, "Cliente de prueba 2")
    colctx, col = login(b, "Colo (barbero)")
    one, two = customer_of("cliente1@example.com"), customer_of("cliente2@example.com")
    ok(bool(one and two), "los clientes de prueba existen")
    mine = f"('{one}', '{two}')"

    # Lo que hay que devolver al terminar.
    rules0 = rules()
    ok(len(rules0.splitlines()) == 3 and all(l.endswith("|true") for l in rules0.splitlines()), f"partida: los tres beneficios iniciales activos ({rules0.replace(chr(10), ' ; ')})")
    ids0 = sql("select string_agg(id::text, ',' order by id) from app.benefit_rules")
    runs0 = set(sql("select job || ' ' || day from app.scheduled_runs").split("\n"))
    # El reloj reclama el aviso de cumpleaños una vez por día: si otra corrida ya lo reclamó hoy, esta no avisaría (se devuelve al final).
    claimed = sql(f"select job || ' ' || day || ' ' || ran_at from app.scheduled_runs where job = 'birthday_week' and day = '{now_ba.date().isoformat()}'")
    sql(f"delete from app.scheduled_runs where job = 'birthday_week' and day = '{now_ba.date().isoformat()}'")
    max_notice0 = int(sql("select coalesce(max(id), 0) from app.notifications"))
    max_change0 = int(sql("select coalesce(max(id), 0) from app.settings_changes"))
    birth0 = {i: sql(f"select coalesce(birth_day::text, 'null') || '|' || coalesce(birth_month::text, 'null') from app.customers where id = '{i}'") for i in (one, two)}
    before = set(sql(f"select id from app.appointments where customer_id in {mine}").split())
    customers0 = set(sql("select id from app.customers").split())
    sql(f"update app.appointments set status = 'cancelled' where customer_id in {mine} and status in ('pending_approval', 'reserved', 'confirmed', 'unconfirmed')")
    mid = None

    try:
        # ───────── Ajustes → Beneficios (RF-1 a RF-6) ─────────
        col.goto(B + "/colo/ajustes#beneficios", wait_until="networkidle")
        sec = col.locator("#beneficios")
        t = re.sub(r"\s+", " ", sec.inner_text())
        ok(all(x in t for x in ["4.º corte del mes 10 % de descuento", "Corte n.º 10 15 % de descuento", "Cumpleaños 15 % · 3 días antes y 3 después"]), "RF-1: los tres beneficios iniciales con sus valores")
        ok(sec.locator("li:has-text('Activo')").count() == 3 and sec.locator("li:has-text('Apagado')").count() == 0, "RF-1: los tres con el chip Activo (ícono y palabra)")
        ok("Los beneficios activos suman 40 %." in t and money(t, "10.800") and "el descuento llega a 40 %" in t, "RF-2: la suma (40 %) y el peor caso (un Corte de $ 18.000 sale $ 10.800)")
        shots(col, "ajustes-beneficios", "seccion", "#beneficios")
        sec.locator("button[aria-label='Editar 4.º corte del mes']").click()
        ok("El tipo no se puede cambiar" in sec.inner_text() and sec.locator("[role=radiogroup]:visible").count() == 0, "RF-2: al editar, el tipo no se puede cambiar")
        pct = sec.get_by_label("Descuento (%)")
        pct.fill("90"); sec.locator("button:text-is('Guardar cambios')").click()
        sec.locator("text=Los beneficios activos no pueden sumar más de 100 %. Con este sumarían 120 %.").wait_for(timeout=10000)
        ok(rules() == rules0, "RF-2: con 90 % la suma pasa de 100 %: indica el total junto al campo y no guarda nada")
        shots(col, "ajustes-error-suma", "seccion", "#beneficios")
        pct.fill("20"); sec.locator("button:text-is('Guardar cambios')").click()
        sec.locator("text=Guardaste 4.º corte del mes.").wait_for(timeout=10000)
        ok("nth_in_month|4|20||true" in rules().splitlines(), "RF-4: guardó con 20 % (vale para los turnos que se marquen desde ahora)")
        sec.locator("button[aria-label='Editar 4.º corte del mes']").click()
        sec.get_by_label("Descuento (%)").fill("10"); sec.locator("button:text-is('Guardar cambios')").click()
        sec.locator("text=Guardaste 4.º corte del mes.").wait_for(timeout=10000)
        sec.locator("button[aria-label='Apagar Cumpleaños']").click()
        sec.locator("text=Apagaste Cumpleaños.").wait_for(timeout=10000)
        ok("Apagado" in sec.locator("li:has-text('Cumpleaños')").first.inner_text() and "suman 25 %" in re.sub(r"\s+", " ", sec.inner_text()), "RF-3: apagado, deja de contar en la suma (25 %)")
        sec.locator("button[aria-label='Encender Cumpleaños']").click()
        sec.locator("text=Encendiste Cumpleaños.").wait_for(timeout=10000)
        ok(rules() == rules0 and sql("select string_agg(id::text, ',' order by id) from app.benefit_rules") == ids0, "RF-3: vuelven a sus valores iniciales y no se creó ni se borró ninguno")
        ok(int(sql(f"select count(*) from app.settings_changes where id > {max_change0} and area = 'beneficios'")) == 4, "RF-5: cada cambio guardado (20 %, 10 %, apagar, encender) quedó en la auditoría, y el rechazado no")
        # RF-6: un cliente no ve la lista (ni los apagados) ni cambia nada.
        c2.goto(B + "/colo/ajustes", wait_until="networkidle")
        t2 = text_of(c2)
        ok("No tenés acceso" in t2 and "Beneficios" not in t2 and "Apagar" not in t2, "RF-6: un cliente que abre Ajustes no ve los beneficios")

        # ───────── Visitas del mes: 2 anteriores, T3 (pasado de hoy) y T4 (Ahora) ─────────
        month_start = now_ba.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        if now_ba - month_start < timedelta(hours=3):
            pend("el 4.º corte del mes: son menos de 3 h desde el 1.º del mes en Buenos Aires y las visitas anteriores no entran en el mismo mes; correr después")
            raise Skip()
        v1 = visita(one, "now() - interval '100 min'")
        v2 = visita(one, "now() - interval '60 min'")
        t3 = turno(one, "now() - interval '35 min'", minutes=20)
        t4 = turno(one, "now() - interval '5 min'")
        h3, h4 = hour_of(t3), hour_of(t4)
        ok(sql(f"select count(*) from app.appointments where customer_id = '{one}' and status = 'attended'") == "2", "partida: Cliente de prueba 1 con 2 visitas este mes")

        # Cliente: barra "2 de 4" antes de marcar
        t = beneficios(c1)
        ok("2 de 4" in t and "Te faltan 2 cortes este mes." in t and "Corte n.º 10 · 15 % de descuento 2 de 10" in t, f"RF-27: el cliente ve '2 de 4' (mes) y '2 de 10' (cortes) con su barra ({t[:150]}…)")
        ok(c1.locator("section[aria-labelledby=titulo-beneficios] [role=img][aria-label^='Progreso: 2 de 4']").count() == 1, "RF-27: la barra tiene su texto alternativo 'Progreso: 2 de 4 cortes este mes'")

        # Colo: T4 en "Ahora" con el estimado SIN marcar T3 todavía (2 previas: el estimado de T4 es sin descuento)
        col.goto(B + "/colo", wait_until="networkidle")
        m = main_(col)
        ahora = m.locator("section:has(h2:text-is('Ahora'))")
        ok(ahora.count() == 1 and h4 in ahora.inner_text(), f"partida: T4 ({h4}) en Ahora y T3 ({h3}) en la lista de Próximos")
        ok(m.locator("button.bg-poste:visible").count() == 1, "un solo botón rojo en la pantalla (Asistió de Ahora)")

        # T3: la 3.ª visita del mes (sin descuento): Cobrar $ 18.000 y aviso del próximo corte al cliente
        c3 = card_by_hour(m, h3)
        c3.locator("button:text-is('Asistió')").click()
        panel(m).first.wait_for(timeout=10000)
        pt = re.sub(r"\s+", " ", panel(m).first.inner_text())
        ok(money(pt, "18.000") and "Descuento total" not in pt, f"RF-25: T3 sin descuento: 'Cobrar $ 18.000' y sin desglose ({pt[:80]})")
        ok(settle_of(t3) == "attended|1800000|0|true" and details_of(t3) == "", f"RF-11: T3 quedó liquidado sin descuento ({settle_of(t3)})")
        ok("customer:benefit_next_cut" in kinds(t3), f"RF-33: al marcar la 3.ª visita del mes, aviso al cliente de su próximo corte ({kinds(t3)})")
        nt = sql(f"select title || ' / ' || body from app.notifications where appointment_id = '{t3}' and kind = 'benefit_next_cut'")
        ok("Tu próximo corte tiene 10 % de descuento" in nt and "Tocá para reservar" in nt, f"RF-33: el texto del aviso ({nt})")
        t = beneficios(c1)
        ok("3 de 4" in t and "Tu próximo corte tiene 10 % de descuento." in t and "Aplica en tu próximo corte" in t, f"RF-27: el cliente ve '3 de 4' y 'Tu próximo corte tiene 10 % de descuento.' ({t[:200]}…)")
        c1.goto(B + "/avisos", wait_until="networkidle")
        ok("Tu próximo corte tiene 10 % de descuento" in text_of(c1), "RF-33: el aviso del próximo corte está en la bandeja del cliente")
        beneficios(c1); shots(c1, "inicio-beneficios")

        # T4: el 4.º corte del mes en Ahora (T3 sigue con su aviso: gana el último)
        col.bring_to_front()
        ahora = m.locator("section:has(h2:text-is('Ahora'))")
        at = re.sub(r"\s+", " ", ahora.inner_text())
        ok(money(at, "16.200") and "−10 %" in at and "Estimado" in at, f"RF-23: la tarjeta de Ahora ya muestra el estimado ({at[:140]})")
        shots(col, "ahora-estimado")
        lento(colctx, col, True)
        r_lento = rtt(col)
        ok(r_lento > 0.15, f"la simulación de 4G lento está activa (una ida y vuelta tarda {r_lento * 1000:.0f} ms; sin simular, unos pocos ms)")
        t_click = time.time()
        s_aviso = timed_mark(col, ahora.locator("button:text-is('Asistió')"), "16.200")
        m = main_(col)
        end = time.time() + 10
        while time.time() < end and tab_count(m, "Atendidos") != "4": time.sleep(0.05)
        s_agenda = time.time() - t_click
        lento(colctx, col, False)
        medidas["marcar_asistio_4to_corte_aviso_s"] = round(s_aviso, 2); medidas["marcar_asistio_4to_corte_agenda_s"] = round(s_agenda, 2)
        print(f"· medido: marcar Asistió (4.º corte, con descuento) con 4G lento: el aviso 'Cobrar' aparece a los {s_aviso:.2f} s y la agenda termina de actualizarse a los {s_agenda:.2f} s")
        ok(s_aviso < 1, f"RNF-4: marcar Asistió y ver el cobro en {s_aviso:.2f} s (local, 4G lento simulado; objetivo < 1 s)")
        ok(s_agenda < 1, f"RNF-4: y la agenda al día en {s_agenda:.2f} s (como la 008: hasta que el turno cambia de pestaña)")
        ok(panel(m).count() == 1, "RF-25: un solo aviso (el del último turno marcado reemplaza al de T3)")
        pt = re.sub(r"\s+", " ", panel(m).first.inner_text())
        ok(money(pt, "16.200") and "Descuento total" in pt and money(pt, "1.800") and "(10 %)" in pt and "4.º corte del mes" in pt and money(pt, "18.000"), f"RF-25: 'Cobrar $ 16.200', descuento total $ 1.800 (10 %) y el detalle por beneficio ({pt[:200]})")
        ok(settle_of(t4) == "attended|1620000|180000|true" and details_of(t4) == "nth_in_month:4:10:180000", f"RF-11: T4 quedó con $ 16.200 y su detalle ({settle_of(t4)} {details_of(t4)})")
        ok(m.locator("button.bg-poste:visible").count() == 0, "RF-25: el aviso no agrega un botón rojo (solo 'Listo')")
        shots(col, "cobrar-aviso")
        # RF-25: sigue a la vista al cambiar de pestaña y al actualizarse la agenda (T4 ya cambió de pestaña: Atendidos 2)
        ok(tab_count(m, "Atendidos") == "4" and panel(m).count() == 1, "RF-25: la agenda se actualizó (Atendidos 4: dos visitas anteriores, T3 y T4) y el aviso sigue a la vista")
        m.locator("[role=tab]:has-text('Atendidos')").click()
        ok(panel(m).count() == 1 and card_by_hour(m, h4).count() == 1, "RF-25: sigue a la vista al cambiar a Atendidos")
        m.locator("[role=tab]:has-text('Cancelados y faltas')").click(); m.locator("[role=tab]:has-text('Próximos')").click()
        ok(panel(m).count() == 1, "RF-25: sigue a la vista al cambiar de pestaña otra vez")
        # Se va con "Listo"
        panel(m).first.locator("button:text-is('Listo')").click()
        ok(panel(m).count() == 0, "RF-25: 'Listo' cierra el aviso")

        # Cliente: 4 de 4, y la corrección a Faltó baja el progreso (RF-20, RF-22)
        t = beneficios(c1)
        ok("4 de 4" in t and "Completaste los 4 cortes de este mes." in t, f"RF-27: con T4 marcado, el cliente ve '4 de 4' ({t[:120]}…)")
        col.bring_to_front()
        m.locator("[role=tab]:has-text('Atendidos')").click()
        card_by_hour(m, h4).locator("button:text-is('Corregir')").click()
        ok("¿No vino? Se borran el cobro y los descuentos, y se le avisa la falta." in card_by_hour(m, h4).inner_text(), "RF-25: el texto de la corrección a Faltó es el de la spec")
        # Volver a mostrar el aviso de T4 para comprobar que la corrección a Faltó de ESE turno lo anula.
        card_by_hour(m, h4).locator("button:text-is('Volver')").click()
        card_by_hour(m, h4).locator("button:text-is('Corregir')").click()
        card_by_hour(m, h4).locator("button:text-is('Cambiar a No vino')").click()
        ok(wait_status(t4, "no_show"), "RF-20: T4 corregido a Faltó")
        ok(settle_of(t4) == "no_show|||" and details_of(t4) == "", f"RF-20: se borró la liquidación y los descuentos ({settle_of(t4)})")
        t = beneficios(c1)
        ok("3 de 4" in t and "Tu próximo corte tiene 10 % de descuento." in t and "Completaste" not in t, f"RF-22: el progreso del cliente bajó a '3 de 4' ({t[:120]}…)")
        # Corregir de nuevo a Asistió (RF-21): liquida con las visitas previas de ese momento (3 → 4.º corte) y muestra el cobro
        col.bring_to_front()
        m.locator("[role=tab]:has-text('Cancelados y faltas')").click()
        card_by_hour(m, h4).locator("button:text-is('Corregir')").click()
        lento(colctx, col, True)
        t0 = time.time(); card_by_hour(m, h4).locator("button:text-is('Cambiar a Asistió')").click()
        panel(m).first.wait_for(timeout=10000); s_corr = time.time() - t0
        r_lento2 = rtt(col)
        lento(colctx, col, False)
        ok(r_lento2 > 0.15, f"la simulación de 4G lento seguía activa ({r_lento2 * 1000:.0f} ms por ida y vuelta)")
        medidas["corregir_a_asistio_aviso_s"] = round(s_corr, 2)
        print(f"· medido: corregir a Asistió (4.º corte) con 4G lento: el aviso 'Cobrar' aparece a los {s_corr:.2f} s")
        ok(s_corr < 1, f"RNF-4: corregir a Asistió y ver el cobro en {s_corr:.2f} s (4G lento simulado)")
        pt = re.sub(r"\s+", " ", panel(m).first.inner_text())
        ok(money(pt, "16.200") and "4.º corte del mes" in pt, f"RF-21: al corregir a Asistió se vuelve a liquidar ({pt[:100]})")
        ok(settle_of(t4) == "attended|1620000|180000|true", f"RF-21: T4 de nuevo con $ 16.200 ({settle_of(t4)})")
        # RF-25: cambiar de día también cierra el aviso
        m.locator("button[aria-label='Día siguiente']").click()
        m.locator("h1:not(:text-is('Hoy'))").first.wait_for(timeout=10000)
        ok(panel(m).count() == 0, "RF-25: al cambiar de día el aviso desaparece")
        m.locator("button:has-text('Volver a hoy')").click()
        m.locator("h1:text-is('Hoy')").wait_for(timeout=10000)

        # Ficha de Colo
        col.goto(f"{B}/colo/clientes/{one}", wait_until="networkidle")
        ft = text_of(col)
        ok("Beneficios" in ft and "4 de 4" in ft and "Descuentos otorgados: 1 ·" in ft and money(ft, "1.800"), f"RF-32: la ficha muestra el progreso y 'Descuentos otorgados: 1 · $ 1.800'")
        ok("Precio final" in ft or "Ver detalle" in ft, "RF-26: la ficha muestra el detalle del turno con descuento")
        shots(col, "ficha-descuentos")
        # RNF-4 (RNF-9 del análisis): la agenda y la ficha siguen cargando en menos de 2 s con 4G lento (visita repetida, con lo del navegador guardado).
        lento(colctx, col, True)
        for nombre, url, listo in (("la ficha", f"{B}/colo/clientes/{one}", "main:visible h2:text-is('Beneficios')"), ("la agenda del día", f"{B}/colo", "main:visible h1:text-is('Hoy')")):
            col.goto(url, wait_until="networkidle")  # primera visita: calienta lo que guarda el navegador
            t0 = time.time(); col.goto(url, wait_until="commit"); col.wait_for_selector(listo, timeout=15000); carga = time.time() - t0
            medidas[f"carga_{nombre.replace(' ', '_')}_4g_s"] = round(carga, 2)
            print(f"· medido: {nombre} con 4G lento (visita repetida, hasta ver el título; no espera la hidratación): {carga:.2f} s")
            ok(carga < 2, f"RNF-4: {nombre} muestra su título en {carga:.2f} s con 4G lento (límite 2 s)")
        lento(colctx, col, False)

        # ───────── Cumpleaños (RF-14, RF-29, RF-35, RF-24) ─────────
        today = now_ba.date()
        birthday = today + timedelta(days=2)
        d = today + timedelta(days=1)
        while d.weekday() == 6: d += timedelta(days=1)
        sql(f"update app.customers set birth_day = {birthday.day}, birth_month = {birthday.month} where id = '{one}'")
        ok(int(sql(f"select count(*) from app.notifications where id > {max_notice0} and kind = 'birthday_week'")) == 0, "partida: nadie tiene aviso de cumpleaños")
        code, out = tick()
        step = (out or {}).get("birthdayNotices")
        ok(code == 200 and step is not None, f"RF-35: el reloj tiene el paso birthdayNotices ({code} {step})")
        sent = int(sql(f"select count(*) from app.notifications where id > {max_notice0} and kind = 'birthday_week' and customer_id = '{one}'"))
        if after10 or TICK_B != B:
            ok(sent == 1, f"RF-35: el reloj avisó el cumpleaños al cliente ({sent} aviso, paso {step})")
            tick()
            ok(int(sql(f"select count(*) from app.notifications where id > {max_notice0} and kind = 'birthday_week' and customer_id = '{one}'")) == 1, "RF-35: otra corrida el mismo día no repite el aviso")
            row = sql(f"select appointment_id is null, dedupe_key, title, body from app.notifications where id > {max_notice0} and kind = 'birthday_week' and customer_id = '{one}'")
            ok(row.startswith("t|birthday:" + one + ":") and "Tu cumpleaños tiene descuento" in row and "15 % de descuento hasta el" in row, f"RF-35: aviso sin turno, con su clave y su texto ({row[:140]})")
            c1.goto(B + "/avisos", wait_until="networkidle")
            ok("Tu cumpleaños tiene descuento" in text_of(c1), "RF-35: el aviso está en la bandeja del cliente")
        else:
            ok(sent == 0 and (step or {}).get("sent") == 0, f"RF-35: antes de las 10:00 ({now_ba:%H:%M} en Buenos Aires) el reloj no avisa el cumpleaños (sent {(step or {}).get('sent')})")
            pend(f"el aviso de cumpleaños por el reloj: son las {now_ba:%H:%M} en Buenos Aires y el paso corre desde las 10:00. Correr después de las 10:00 o con TICK_URL a una copia de la app con la hora adelantada")
        t = beneficios(c1)
        ok("Disponible" in t and "Tu corte tiene 15 % de descuento hasta el" in t, f"RF-29: Inicio muestra el cumpleaños 'Disponible' hasta el último día de la ventana ({t[-170:]})")
        # Reservar: el descuento estimado apenas hay persona, servicio y día; SIN elegir horario
        c1.goto(B + "/reservar", wait_until="networkidle")
        pick_day(c1, d)
        aside = main_(c1).locator("aside")
        at = re.sub(r"\s+", " ", aside.inner_text())
        ok("elegí un horario" in at, "RF-24: todavía no se eligió horario")
        ok("Total" in at and "Estimado" in at and money(at, "15.300") and "−15 %" in at, f"RF-24: el resumen muestra el descuento estimado (Total $ 15.300, −15 %) sin horario ({at[:160]})")
        ok("El descuento se confirma cuando Colo marca tu turno." in at, "RF-24: dice que el descuento se confirma cuando Colo marca el turno")
        aside.locator("summary:has-text('Ver detalle')").click()
        at = re.sub(r"\s+", " ", aside.inner_text())
        ok("Cumpleaños (15 %)" in at and money(at, "2.700") and money(at, "18.000") and "Precio final · 15 % de descuento" in at, f"RF-24: el detalle: base $ 18.000, Cumpleaños (15 %) − $ 2.700, final ({at[-200:]})")
        ok(aside.locator("button:has-text('Reservar'):disabled").count() == 1, "RF-24: 'Reservar' sigue deshabilitado hasta elegir horario")
        shots(c1, "reservar-resumen", "ventana")
        # Inicio: el próximo turno con el estimado (RF-23)
        t5 = turno(one, f"(date '{d.isoformat()}' + time '15:00') at time zone 'America/Argentina/Buenos_Aires'")
        c1.goto(B + "/turnos", wait_until="networkidle")
        art = main_(c1).locator("article[aria-label='Tu próximo turno']")
        at = re.sub(r"\s+", " ", art.inner_text())
        ok("antes $" in at.replace("\u00a0", " ") and money(at, "18.000") and money(at, "15.300") and "estimado" in at, f"RF-23: Inicio muestra 'antes $ 18.000', $ 15.300 y 'estimado' ({at[-230:]})")
        ok("15 % de descuento: cumpleaños." in at and "Se confirma cuando Colo marca tu turno." in at, "RF-23: con el motivo y la aclaración de que se confirma al marcar")
        shots(c1, "inicio-turno-estimado")
        # Colo ve el mismo estimado en la tarjeta de ese día (agenda)
        col.goto(f"{B}/colo?dia={d.isoformat()}", wait_until="networkidle")
        ot = re.sub(r"\s+", " ", card_by_hour(main_(col), "15:00").inner_text())
        ok(money(ot, "15.300") and "−15 %" in ot and "Estimado" in ot, f"RF-23: la agenda de Colo muestra el estimado del turno ({ot[:120]})")

        # ───────── Invitado (RF-8, RF-31, caso 32) ─────────
        sql("delete from app.guest_attempts")
        gctx = b.new_context(viewport={"width": 360, "height": 800}); g = gctx.new_page()
        g.goto(B + "/", wait_until="networkidle"); g.click("button:has-text('Entrar como invitado')"); g.wait_for_url("**/turnos"); g.wait_for_load_state("networkidle")
        gt = text_of(g)
        ok("Como invitado no sumás cortes. Creá tu cuenta para empezar." in gt, "RF-31: el invitado ve la nota (no suma cortes)")
        ok(g.locator("section[aria-labelledby=titulo-beneficios] [role=img]").count() == 0 and not re.search(r"\d+ de \d+", gt), "RF-8, RF-31: sin barras ni números de progreso")
        g.goto(B + "/reservar", wait_until="networkidle"); pick_day(g, d)
        gt = re.sub(r"\s+", " ", main_(g).locator("aside").inner_text())
        ok("Estimado" not in gt and "descuento" not in gt.lower(), "RF-8: el resumen de Reservar del invitado no ofrece descuento")
        gctx.close()

        # ───────── /t#token y WhatsApp: solo precio base (RF-40, S-21) ─────────
        phone = "+54911" + "".join(random.choice(string.digits) for _ in range(8))
        mid = sql(f"insert into app.customers (role, full_name, phone_e164, registered_by, is_demo) values ('guest', '{MANUAL} (demo)', '{phone}', 'barber', true) returning id").splitlines()[0]
        for k in range(9): visita(mid, f"now() - interval '{55 + k} days'")  # la próxima es el corte n.º 10 (RF-13): 15 %
        day5 = today + timedelta(days=3)
        while day5.weekday() == 6: day5 += timedelta(days=1)
        col.goto(f"{B}/colo?dia={day5.isoformat()}", wait_until="networkidle")
        main_(col).locator("button:has-text('Cargar turno')").click()
        pn = main_(col).locator("section[aria-labelledby=titulo-cargar]"); pn.wait_for()
        pn.locator("label:has-text('Buscar cliente') input").fill(MANUAL)
        pn.locator(f"ul[aria-label='Clientes encontrados'] button:has-text('{MANUAL}')").click()
        pn.locator("ul[aria-label=Servicios] button:has(span:text-is('Corte'))").click()
        starts = pn.locator("ul[aria-label='Horarios libres'] button"); starts.first.wait_for(timeout=10000)
        starts.nth(2).click()
        pn.locator("button:has-text('Cargar el turno')").click()
        pn.locator("text=Turno cargado").wait_for(timeout=15000)
        href = pn.locator("a[href^='https://wa.me/']").get_attribute("href")
        wa = wa_text(href); link = link_of(wa)
        ok(link is not None and link.startswith(B + "/t#"), "RF-40: el mensaje de WhatsApp lleva el enlace /t#token")
        ok(re.search(r"Precio: \$\s?18\.000", wa) is not None, f"RF-40: el mensaje de WhatsApp muestra solo el precio base ($ 18.000)")
        ok(not re.search(r"descuento|%|estimad|15\.300|antes|beneficio", wa, re.I), f"RF-40: el mensaje no menciona descuentos ni estimado ({wa!r})")
        pn.locator("button:has-text('Listo')").click()
        item = main_(col).locator(f"li:has(p:has-text('{MANUAL}'))").first
        item.wait_for(timeout=10000)
        it = re.sub(r"\s+", " ", item.inner_text())
        ok(money(it, "15.300") and "−15 %" in it and "Estimado" in it, f"precondición RF-40: a Colo le aparece el 10.º corte con 15 % estimado ($ 15.300), o sea que SÍ habría descuento ({it[:120]})")
        item.locator("button:has-text('Enviar por WhatsApp')").click()
        again = item.locator("a:has-text('Abrir WhatsApp')"); again.wait_for(timeout=10000)
        wa2 = wa_text(again.get_attribute("href"))
        ok(re.search(r"Precio: \$\s?18\.000", wa2) is not None and not re.search(r"descuento|%|estimad|15\.300|antes|beneficio", wa2, re.I), "RF-40: al volver a mandarlo, el mensaje sigue con solo el precio base")
        lctx = b.new_context(viewport={"width": 360, "height": 800}); lp = lctx.new_page()
        lp.goto(link, wait_until="networkidle")
        lp.locator("main:visible article[aria-label='Tu turno']").wait_for(timeout=15000)
        lt = re.sub(r"\s+", " ", main_(lp).inner_text())
        ok(money(lt, "18.000") and not re.search(r"descuento|%|estimad|15\.300|antes|beneficio|cobrar|progreso", lt, re.I), f"RF-40: la página /t#token muestra solo el precio base ({lt[:200]})")
        lp.screenshot(path=f"{SHOTS}/009-enlace-turno-360-claro.png", full_page=True); shots_taken.append(f"{SHOTS}/009-enlace-turno-360-claro.png")
        lctx.close()

        # ───────── RF-6: la segunda cuenta no ve nada de la primera ─────────
        t = beneficios(c2)
        ok("0 de 4" in t and "0 de 10" in t and "3 de 4" not in t and "4 de 4" not in t and "Disponible" not in t, f"RF-6: la cuenta 2 ve sus propias barras en cero ({t[:130]}…)")
        t2 = text_of(c2)
        ok("Cliente de prueba 1" not in t2 and "15.300" not in t2 and "Estimado" not in t2, "RF-6: Inicio de la cuenta 2 no trae datos de la cuenta 1")
        c2.goto(B + "/avisos", wait_until="networkidle")
        ok("cumpleaños" not in text_of(c2).lower() and "próximo corte" not in text_of(c2).lower(), "RF-6: la bandeja de la cuenta 2 no trae los avisos de la cuenta 1")
        ok(int(sql(f"select count(*) from app.notifications where id > {max_notice0} and customer_id = '{two}' and kind in ('birthday_week', 'benefit_next_cut')")) == 0, "RF-6: ningún aviso de beneficios para la cuenta 2")
        c2.goto(B + "/reservar", wait_until="networkidle"); pick_day(c2, d)
        at = re.sub(r"\s+", " ", main_(c2).locator("aside").inner_text())
        ok("Estimado" not in at and "descuento" not in at.lower() and "15.300" not in at, "RF-6: el resumen de Reservar de la cuenta 2 no trae el descuento de la cuenta 1")
        c2.goto(f"{B}/colo/clientes/{one}", wait_until="networkidle")
        t2 = text_of(c2)
        ok("Cliente de prueba 1" not in t2 and "Descuentos otorgados" not in t2 and "4 de 4" not in t2, f"RF-6: la cuenta 2 no puede abrir la ficha de la 1 ({t2[:80]})")
        leaks = 0
        for param in ("customerId", "forCustomerId", "para", "persona", "cliente", "id"):
            for path in ("/turnos", "/reservar"):
                c2.goto(f"{B}{path}?{param}={one}", wait_until="networkidle")
                tt = text_of(c2)
                if "Cliente de prueba 1" in tt or "4 de 4" in tt or "Disponible" in tt or "15.300" in tt: leaks += 1
        ok(leaks == 0, f"RF-6: ningún parámetro de la dirección trae datos ajenos a Inicio ni a Reservar ({leaks} fugas)")

    except Skip:
        pass
    finally:
        # Dejar todo como estaba.
        try:
            col.close(); c1.close(); c2.close()
        except Exception: pass
        created = [i for i in sql(f"select id from app.appointments where customer_id in {mine}" + (f" or customer_id = '{mid}'" if mid else "")).split() if i not in before]
        ids = ",".join(f"'{i}'" for i in created)
        sql(f"delete from app.notifications where id > {max_notice0}")
        if ids: sql(f"delete from app.appointments where id in ({ids})")
        if mid: sql(f"delete from app.appointments where customer_id = '{mid}'; delete from app.customers where id = '{mid}'")
        for i, v in birth0.items():
            bd, bm = v.split("|")
            sql(f"update app.customers set birth_day = {bd}, birth_month = {bm} where id = '{i}'")
        sql(f"delete from app.settings_changes where id > {max_change0} and area = 'beneficios'")
        key = f"birthday_week {now_ba.date().isoformat()}"
        for r in (set(sql("select job || ' ' || day from app.scheduled_runs").split("\n")) - runs0) | ({key} if claimed else set()):
            if not r: continue
            job, day = r.split(" ")
            sql(f"delete from app.scheduled_runs where job = '{job}' and day = '{day}'")
        if claimed:
            job, day, ran = claimed.split(" ", 2)
            sql(f"insert into app.scheduled_runs (job, day, ran_at) values ('{job}', '{day}', '{ran}')")
        for cid in set(sql("select id from app.customers").split()) - customers0:  # el invitado de esta corrida
            try:
                uid = sql(f"select coalesce(account_user_id::text, '') from app.customers where id = '{cid}'")
                sql(f"delete from app.notifications where customer_id = '{cid}'; delete from app.customers where id = '{cid}'")
                if uid: sql(f"delete from auth.users where id = '{uid}'")
            except subprocess.CalledProcessError: print(f"  (no se pudo borrar el invitado {cid}; lo limpia db:reset)")
        sql("delete from app.guest_attempts")
        back = rules()
        ok(back == rules0, "al terminar: los tres beneficios quedaron en sus valores iniciales")
    b.close()

print(f"\ncapturas ({len(shots_taken)}): {SHOTS}/009-*.png")
for k, v in medidas.items(): print(f"medido {k} = {v}")
for x in pendientes: print("pendiente humano:", x)
print(f"\n{len(fails)} fallas" if fails else "\nTodo bien" + (f" ({len(pendientes)} pendiente(s) humano(s))" if pendientes else ""))
sys.exit(1 if fails else 0)
