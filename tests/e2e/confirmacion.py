"""Pruebas de punta a punta de la spec 007 (recordatorio, confirmación y resumen). Solo local:
python3 -I tests/e2e/confirmacion.py [URL]. Usa la app en :3100 levantada con CRON_SECRET, LINK_TOKEN_SECRET y
LINK_HASH_PEPPER (exportalos también acá) y la base local (docker `supabase_db_barber-colo`). Carga los turnos con
SQL a minutos de ahora y llama al reloj a mano (`POST /api/cron/tick`). Usa "Cliente de prueba 1", "Cliente de
prueba 2" y "Colo (barbero)" y deja todo cancelado."""
import base64, hashlib, hmac, json, os, secrets, subprocess, sys, urllib.error, urllib.request
from playwright.sync_api import sync_playwright

B = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100").rstrip("/")
SHOTS = "/tmp/shots"; os.makedirs(SHOTS, exist_ok=True)
CRON = os.environ["CRON_SECRET"]
fails = []

def ok(c, m):
    print(("✓ " if c else "✗ ") + m)
    if not c: fails.append(m)

def sql(q):
    out = subprocess.run(["docker", "exec", "supabase_db_barber-colo", "psql", "-U", "postgres", "-tAqc", q], capture_output=True, text=True, check=True)
    return out.stdout.strip()

def tick(secret):
    req = urllib.request.Request(B + "/api/cron/tick", method="POST", headers={"x-cron-secret": secret} if secret else {})
    try:
        with urllib.request.urlopen(req, timeout=20) as r: return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e: return e.code, None

def login(b, account, scheme="light"):
    ctx = b.new_context(viewport={"width": 360, "height": 800}, color_scheme=scheme)
    pg = ctx.new_page()
    pg.goto(B + "/", wait_until="networkidle")
    pg.click(f"button:has-text('{account}')"); pg.click("button[type=submit]:has-text('Ingresar')")
    pg.wait_for_url(lambda u: "/turnos" in u or "/colo" in u, timeout=15000); pg.wait_for_load_state("networkidle")
    return ctx, pg

def main_(pg): return pg.locator("main:visible")
def customer_of(email): return sql(f"select c.id from app.customers c join auth.users u on u.id = c.account_user_id where u.email = '{email}' and c.role = 'holder'")

def turno(customer, start_min, minutes=30, requested_min=None):
    req = "null" if requested_min is None else f"date_trunc('minute', now()) + interval '{requested_min} min'"
    return sql(f"""insert into app.appointments (customer_id, service_id, period, status, price_cents, booked_at, slot_set_at, confirmation_requested_at, reminder_sent_at)
      select '{customer}', id, tstzrange(date_trunc('minute', now()) + interval '{start_min} min', date_trunc('minute', now()) + interval '{start_min + minutes} min', '[)'),
             'reserved', 1800000, now() - interval '1 day', now() - interval '1 day', {req}, now() - interval '12 hours'
      from app.services where name = 'Corte' returning id""").splitlines()[0]

def status(i): return sql(f"select status from app.appointments where id = '{i}'")
def notices(i): return sql(f"select string_agg(audience || ':' || kind, ',' order by created_at) from app.notifications where appointment_id = '{i}'")

with sync_playwright() as p:
    b = p.chromium.launch()
    c1ctx, c1 = login(b, "Cliente de prueba 1")
    c2ctx, c2 = login(b, "Cliente de prueba 2", "dark")
    colctx, col = login(b, "Colo (barbero)")
    one, two = customer_of("cliente1@example.com"), customer_of("cliente2@example.com")
    ok(bool(one and two), "los clientes de prueba existen")
    sql(f"update app.appointments set status = 'cancelled' where customer_id in ('{one}', '{two}') and status in ('reserved', 'confirmed', 'unconfirmed')")

    # A: Cliente 1, en 55 min (le toca el pedido). B: Cliente 2, en 20 min, pedido hace 31 min (vence).
    a = turno(one, 55)
    bb = turno(two, 20, requested_min=-31)
    # C: cliente sin cuenta con enlace, pedido hace 5 min (ventana abierta hasta dentro de 25 min).
    phone = "+54911" + str(secrets.randbelow(10**8)).zfill(8)
    manual = sql(f"insert into app.customers (role, full_name, phone_e164, registered_by) values ('guest', 'Pepe Enlace', '{phone}', 'barber') returning id").splitlines()[0]
    c = turno(manual, 50, minutes=5, requested_min=-5)
    nonce = secrets.token_bytes(16)
    token = base64.urlsafe_b64encode(hmac.new(os.environ["LINK_TOKEN_SECRET"].encode(), c.encode() + b":" + nonce, hashlib.sha256).digest()).rstrip(b"=").decode()
    h = hmac.new(os.environ["LINK_HASH_PEPPER"].encode(), token.encode(), hashlib.sha256).hexdigest()
    sql(f"update app.appointments set origin = 'barber', link_nonce = '\\x{nonce.hex()}', link_token_hash = '\\x{h}' where id = '{c}'")

    # RF-28: sin secreto no procesa nada. RF-27: con el secreto, pedido y vencimiento.
    code, _ = tick("x" * 40)
    ok(code == 401 and status(a) == "reserved", f"reloj con otro secreto: rechazado sin procesar ({code})")
    code, out = tick(CRON)
    due = (out or {}).get("processDueActions", {})
    ok(code == 200 and due.get("requested", 0) >= 1 and due.get("expired", 0) >= 1, f"reloj: pedido y vencimiento ({code} {due})")
    ok(set(out or {}) == {"touchTick", "processDueActions", "runDailyJobs", "expirePendingApprovals", "deliverPending"}, "el reloj responde solo contadores de sus pasos")
    ok(notices(a) == "customer:confirmation_request", f"pedido en la bandeja del cliente 1 ({notices(a)})")
    ok(status(bb) == "unconfirmed" and notices(bb) == "barber:appointment_unconfirmed", f"B pasó a Sin confirmar y Colo recibió el aviso ({status(bb)}, {notices(bb)})")
    tick(CRON)
    ok(notices(a) == "customer:confirmation_request", "caso 11: otra corrida no repite el pedido")

    # RF-11: el cliente 1 confirma en la app.
    c1.goto(B + "/turnos", wait_until="networkidle")
    m = main_(c1)
    ok(m.locator("text=Tenés hasta las").count() == 1, "Inicio: ventana abierta con la hora límite")
    c1.screenshot(path=f"{SHOTS}/007-turnos-ventana.png", full_page=True)
    m.locator("button:text-is('Confirmar')").click()
    m.locator("text=Confirmado").first.wait_for(timeout=10000)
    ok(status(a) == "confirmed" and "barber:appointment_confirmed" in notices(a), f"confirmó y Colo recibió el aviso ({notices(a)})")

    # RF-13: el cliente 2 dice "Voy igual".
    c2.goto(B + "/turnos", wait_until="networkidle")
    m = main_(c2)
    ok(m.locator("text=Sin confirmar").count() >= 1 and m.locator("text=Colo decide si lo mantiene").count() == 1, "Inicio: Sin confirmar y Colo decide")
    m.locator("button:text-is('Voy igual')").click()
    m.locator("text=Le avisamos a Colo que vas igual.").wait_for(timeout=10000)
    c2.screenshot(path=f"{SHOTS}/007-turnos-voy-igual-oscuro.png", full_page=True)
    ok(status(bb) == "unconfirmed" and notices(bb).count("late_confirmation") == 1, "Voy igual: sigue Sin confirmar y un aviso a Colo")

    # RF-33, RF-18: Liberar desde la notificación abre la confirmación; Colo libera.
    day = sql(f"select to_char(lower(period) at time zone 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD') from app.appointments where id = '{bb}'")
    col.goto(f"{B}/colo?dia={day}&liberar={bb}", wait_until="networkidle")
    m = main_(col)
    ok(m.locator("text=¿Liberás el horario").count() == 1 and status(bb) == "unconfirmed", "?liberar= abre la confirmación sin liberar")
    ok(m.locator("text=Sin confirmar").count() >= 1, "agenda: estado Sin confirmar con palabra")
    col.screenshot(path=f"{SHOTS}/007-agenda-liberar.png", full_page=True)
    m.locator("button:text-is('Sí, liberar')").click()
    col.wait_for_function("() => !document.body.innerText.includes('¿Liberás el horario')", timeout=10000)
    ok(status(bb) == "released" and "customer:appointment_released" in notices(bb), f"liberado y aviso al cliente ({notices(bb)})")
    c2.goto(B + "/turnos", wait_until="networkidle")
    ok(main_(c2).locator("text=Colo liberó tu turno").count() == 1, "el cliente 2 ve que Colo liberó su turno")

    # RF-30: el cliente sin cuenta confirma desde el enlace.
    lctx = b.new_context(viewport={"width": 360, "height": 800})
    lp = lctx.new_page()
    lp.goto(f"{B}/t#{token}", wait_until="networkidle")
    lm = main_(lp)
    lm.locator("text=¿Confirmás el turno?").wait_for(timeout=10000)
    lp.screenshot(path=f"{SHOTS}/007-enlace-ventana.png", full_page=True)
    lm.locator("button:text-is('Confirmar')").click()
    lm.locator("text=Listo: confirmaste tu turno.").wait_for(timeout=10000)
    ok(status(c) == "confirmed", "confirmó desde el enlace")

    # RF-29: reloj detenido.
    sql("update app.system_status set last_tick_at = now() - interval '6 minutes'")
    col.goto(B + "/colo", wait_until="networkidle")
    ok(main_(col).locator("text=Los avisos automáticos están detenidos.").count() == 1, "agenda: avisa que el reloj está detenido")
    tick(CRON)
    col.goto(B + "/colo", wait_until="networkidle")
    ok(main_(col).locator("text=Los avisos automáticos están detenidos.").count() == 0, "con el reloj andando, no avisa")

    # RF-26: Ajustes → Avisos.
    col.goto(B + "/colo/ajustes#avisos", wait_until="networkidle")
    m = main_(col)
    m.get_by_label("Recordatorio del día anterior").select_option("1080")
    m.locator("button:has-text('Guardar avisos')").click()
    col.wait_for_function("() => document.body.innerText.includes('Guardado')", timeout=10000)
    ok(sql("select reminder_minute from app.schedule_settings") == "1080", "guardó la hora del recordatorio")
    ok(sql("select count(*) from app.settings_changes where area = 'avisos' and changed_at > now() - interval '1 minute'") == "1", "quedó en la auditoría (avisos)")
    col.locator("#avisos").screenshot(path=f"{SHOTS}/007-ajustes-avisos.png")
    sql("update app.schedule_settings set reminder_minute = 1200")

    sql(f"update app.appointments set status = 'cancelled', link_nonce = null, link_token_hash = null where id in ('{a}', '{c}')")
    b.close()

print("\n" + ("TODO OK" if not fails else f"FALLARON {len(fails)}: {fails}"))
sys.exit(1 if fails else 0)
