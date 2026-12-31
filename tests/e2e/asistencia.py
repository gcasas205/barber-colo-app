"""Pruebas de punta a punta de la spec 008 (asistencia, faltas, aprobación y bloqueo). Solo local:
python3 -I tests/e2e/asistencia.py [URL]. Usa la app en :3100 (ver README) con CRON_SECRET exportado y la base local
(docker `supabase_db_barber-colo`). Los turnos pasados se cargan con SQL (la app no deja reservar en el pasado).
Usa "Cliente de prueba 1", "Cliente de prueba 2" y "Colo (barbero)" y borra al final lo que creó."""
import os, subprocess, sys, time
from datetime import datetime, timedelta, timezone
from playwright.sync_api import sync_playwright

B = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100").rstrip("/")
SHOTS = "/tmp/shots"; os.makedirs(SHOTS, exist_ok=True)
BA = timezone(timedelta(hours=-3))
DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
fails = []

def ok(c, m):
    print(("✓ " if c else "✗ ") + m)
    if not c: fails.append(m)

def sql(q):
    out = subprocess.run(["docker", "exec", "supabase_db_barber-colo", "psql", "-U", "postgres", "-tAqc", q], capture_output=True, text=True, check=True)
    return out.stdout.strip()

def login(b, account, scheme="light", width=360):
    ctx = b.new_context(viewport={"width": width, "height": 800}, color_scheme=scheme)
    pg = ctx.new_page()
    pg.goto(B + "/", wait_until="networkidle")
    pg.click(f"button:has-text('{account}')")
    pg.wait_for_url(lambda u: "/turnos" in u or "/colo" in u, timeout=15000); pg.wait_for_load_state("networkidle")
    return ctx, pg

def main_(pg): return pg.locator("main:visible")
def customer_of(email): return sql(f"select c.id from app.customers c join auth.users u on u.id = c.account_user_id where u.email = '{email}' and c.role = 'holder'")

def turno(customer, start, minutes=30, status="reserved", marked=False):
    """`start`: expresión SQL del inicio (por ejemplo "now() - interval '10 min'")."""
    extra = ", marked_at" if marked else ""
    val = f", {start} + interval '{minutes} min'" if marked else ""
    return sql(f"""insert into app.appointments (customer_id, service_id, period, status, price_cents, booked_at, slot_set_at{extra})
      select '{customer}', id, tstzrange(date_trunc('minute', {start}), date_trunc('minute', {start}) + interval '{minutes} min', '[)'),
             '{status}', price_cents, now() - interval '5 days', now() - interval '5 days'{val}
      from app.services where name = 'Corte' returning id""").splitlines()[0]

def status(i): return sql(f"select status from app.appointments where id = '{i}'")
def kinds(i): return sql(f"select coalesce(string_agg(audience || ':' || kind, ',' order by created_at), '') from app.notifications where appointment_id = '{i}'")
def day_of(i): return sql(f"select to_char(lower(period) at time zone 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD') from app.appointments where id = '{i}'")
def card(pg, i_name, hour):
    return main_(pg).locator(f"[role=tabpanel] li:has-text('{hour}'):has-text('{i_name}')").first

def wait_status(i, want, secs=10):
    end = time.time() + secs
    while time.time() < end:
        if status(i) == want: return True
        time.sleep(0.2)
    return False

def tab_count(m, name): return m.locator(f"[role=tab]:has-text('{name}') span").inner_text().strip()

def timed_click(pg, locator, until):
    t = time.time(); locator.click(); pg.wait_for_function(until, timeout=10000); return time.time() - t

with sync_playwright() as p:
    b = p.chromium.launch()
    c1ctx, c1 = login(b, "Cliente de prueba 1")
    c2ctx, c2 = login(b, "Cliente de prueba 2")
    colctx, col = login(b, "Colo (barbero)")
    one, two = customer_of("cliente1@example.com"), customer_of("cliente2@example.com")
    ok(bool(one and two), "los clientes de prueba existen")
    mine = f"('{one}', '{two}')"
    contact2 = sql(f"select full_name || '|' || coalesce(phone_e164, '') from app.customers where id = '{two}'").split("|")
    before = set(sql(f"select id from app.appointments where customer_id in {mine}").split())
    sql(f"update app.appointments set status = 'cancelled' where customer_id in {mine} and status in ('pending_approval', 'reserved', 'confirmed', 'unconfirmed')")
    sql(f"update app.customer_blocks set unblocked_at = now() where customer_id in {mine} and unblocked_at is null")

    try:
        # --- Ahora y Asistió con otro servicio (RF-1 a RF-3, RF-25) ---
        now_t = turno(one, "now() - interval '10 min'")
        col.goto(B + "/colo", wait_until="networkidle")
        m = main_(col)
        ahora = m.locator("section:has(h2:text-is('Ahora'))")
        ok(ahora.count() == 1, "RF-25: la chapa Ahora está arriba de la agenda")
        ok(m.locator("button.bg-poste:visible").count() == 1, "un solo botón rojo en la pantalla (Asistió de Ahora)")
        ok(m.locator("[role=tab]:has-text('Próximos')").count() == 1 and m.locator("[role=tab][aria-selected=true]:has-text('Próximos')").count() == 1, "RF-22: abre en Próximos")
        col.screenshot(path=f"{SHOTS}/008-agenda-ahora-360.png", full_page=True)
        ahora.locator("button:text-is('Asistió con otro servicio')").click()
        ahora.locator("select").select_option(label=ahora.locator("select option:has-text('Completo')").inner_text().strip())
        # RNF-4: con el 4G lento de la 001 (150 ms, 1,6 Mb/s de bajada) solo para este toque.
        cdp = colctx.new_cdp_session(col); cdp.send("Network.enable")
        cdp.send("Network.emulateNetworkConditions", {"offline": False, "latency": 150, "downloadThroughput": 200_000, "uploadThroughput": 93_750})
        secs = timed_click(col, ahora.locator("button:text-is('Marcar Asistió')"), "() => ![...document.querySelectorAll('main h2')].some(h => h.textContent.trim() === 'Ahora' && h.offsetParent)")
        row = sql(f"select a.status || ' ' || s.name || ' ' || a.final_price_cents from app.appointments a join app.services s on s.id = a.service_id where a.id = '{now_t}'")
        ok(row == "attended Completo 2000000", f"RF-3: Asistió como Completo con su precio, $ 20.000: sin visitas previas no hay descuento aunque los beneficios estén activos (spec 009) ({row})")
        cdp.send("Network.emulateNetworkConditions", {"offline": False, "latency": 0, "downloadThroughput": -1, "uploadThroughput": -1})
        ok(secs < 1, f"RNF-4: marcar y ver el resultado en {secs:.2f} s (local, 4G lento simulado)")
        m.locator("[role=tab]:has-text('Atendidos')").click()
        ok(m.locator("[role=tab][aria-selected=true]:has-text('Atendidos')").count() == 1 and tab_count(m, "Atendidos") == "1", "RF-22: Atendidos 1")
        ok(m.locator("[role=tabpanel] button:text-is('Corregir')").count() == 1, "RF-8: Corregir dentro de las 48 h")
        m.locator("[role=tabpanel] button:text-is('Corregir')").click()
        m.locator("[role=tabpanel] button:text-is('Cambiar a No vino')").click()
        ok(wait_status(now_t, "no_show") and "customer:no_show_recorded" in kinds(now_t), f"RF-8: corregido a Faltó y aviso al cliente ({kinds(now_t)})")
        m.locator("[role=tab]:has-text('Cancelados y faltas')").click()
        m.locator("[role=tabpanel] button:text-is('Corregir')").click()
        m.locator("[role=tabpanel] button:text-is('Cambiar a Asistió')").click()
        ok(wait_status(now_t, "attended"), "RF-8: corregido de nuevo a Asistió (el cliente 1 queda con 0 faltas seguidas)")

        # --- Tres faltas seguidas del cliente 2 (RF-5 a RF-7, RF-26) ---
        f1 = turno(two, "now() - interval '3 days'", status="no_show", marked=True)
        f2 = turno(two, "now() - interval '2 days'", status="no_show", marked=True)
        f3 = turno(two, "now() - interval '1 day'")
        col.goto(B + "/colo", wait_until="networkidle")
        m = main_(col)
        notice = m.locator("section:has(h2:text-is('Turnos sin marcar'))")
        ok(notice.count() == 1, "RF-26: aviso de turnos sin marcar de días anteriores")
        notice.locator("button").first.click()
        m.locator("[role=tabpanel] button:text-is('No vino')").first.wait_for(timeout=10000)
        m.locator("[role=tabpanel] button:text-is('No vino')").first.click()
        ok(wait_status(f3, "no_show"), "RF-5: No vino")
        title = sql(f"select title from app.notifications where appointment_id = '{f3}' and kind = 'no_show_recorded'")
        ok(title == "Tus reservas las aprueba Colo", f"RF-7: con 3 faltas, el aviso dice que desde ahora aprueba Colo ({title})")

        # --- Reserva Por aprobar (RF-11, RF-12, RF-29, caso 25) ---
        c2.goto(B + "/reservar", wait_until="networkidle")
        m2 = main_(c2)
        ok(m2.locator("text=Tus reservas las aprueba Colo porque faltaste a tus últimos 3 turnos").count() == 1, "RF-11: aviso antes de elegir")
        c2.screenshot(path=f"{SHOTS}/008-reservar-aprobacion-360.png", full_page=True)
        d = (datetime.now(BA) + timedelta(days=2)).date()
        while d.weekday() == 6: d += timedelta(days=1)
        label = f"{DIAS[d.weekday()]} {d.day} de {MESES[d.month - 1]}"
        for _ in range(3):
            btn = m2.locator(f"button[aria-label^='{label},']")
            if btn.count(): break
            m2.locator("button[aria-label='Semana siguiente']").click()
        btn.click()
        m2.locator("button[aria-label$='elegir este horario']").first.click()
        aside = m2.locator("aside")
        aside.locator("button:has-text('Reservar')").click()
        if aside.locator("label:has-text('Tu nombre') input").count():  # el cliente de prueba no tiene celular
            aside.locator("label:has-text('Tu nombre') input").fill("Cliente de prueba 2")
            aside.locator("label:has-text('Tu celular') input").fill(f"11 6{int(time.time()) % 1000:03d}-{int(time.time() * 7) % 10000:04d}")
            aside.locator("button:has-text('Reservar')").click()
        c2.wait_for_url("**/turnos*", timeout=15000)
        pend = sql(f"select id from app.appointments where customer_id = '{two}' and status = 'pending_approval' order by booked_at desc limit 1")
        ok(bool(pend), "RF-11: la reserva nació Por aprobar")
        ok(kinds(pend) == "barber:approval_requested", f"caso 25: un solo aviso a Colo, el de aprobación ({kinds(pend)})")
        main_(c2).locator("text=Colo tiene que aprobarlo").wait_for(timeout=10000)
        ok(main_(c2).locator("text=Por aprobar").count() >= 1, "RF-29: Inicio muestra Por aprobar con la explicación")

        # --- Aprobar desde la agenda (RF-13) ---
        col.goto(f"{B}/colo?dia={day_of(pend)}", wait_until="networkidle")
        m = main_(col)
        m.locator("[role=tabpanel] button:text-is('Aprobar')").click()
        ok(wait_status(pend, "reserved") and "customer:booking_approved" in kinds(pend), f"RF-13: aprobada y aviso al cliente ({kinds(pend)})")

        # --- Rechazar desde la notificación (?rechazar=, RF-14, RF-32, caso 23) ---
        rej = turno(two, "date_trunc('day', now()) + interval '4 days 13 hours'", status="pending_approval")
        col.goto(f"{B}/colo?dia={day_of(rej)}&rechazar={rej}", wait_until="networkidle")
        m = main_(col)
        ok(m.locator("text=¿Rechazás la reserva").count() == 1 and status(rej) == "pending_approval", "caso 23: ?rechazar= abre el rechazo sin rechazar")
        m.locator("input").last.fill("ok")
        m.locator("button:text-is('Rechazar la reserva')").click()
        m.locator("text=El motivo tiene que tener entre 3 y 200 caracteres.").wait_for(timeout=10000)
        ok(status(rej) == "pending_approval", "caso 21: con 2 caracteres no rechaza")
        m.locator("input").last.fill("Ese día cierro antes")
        m.locator("button:text-is('Rechazar la reserva')").click()
        wait_status(rej, "rejected")
        body = sql(f"select body from app.notifications where appointment_id = '{rej}' and kind = 'booking_rejected'")
        ok(status(rej) == "rejected" and "Ese día cierro antes" in body, f"RF-14: rechazada con el motivo en el aviso ({body})")

        # --- Bloquear y desbloquear (RF-18 a RF-20) ---
        col.goto(f"{B}/colo/clientes/{two}", wait_until="networkidle")
        m = main_(col)
        ok(m.locator("text=Requiere aprobación").count() == 1, "RF-27: la ficha muestra Requiere aprobación")
        m.locator("button:has-text('Bloquear')").click()
        m.locator("input").fill("Prueba e2e")
        m.locator("button:text-is('Bloquear')").click()
        m.locator("text=Nota: Prueba e2e").wait_for(timeout=10000)
        ok(m.locator("text=Sigue reservado.").count() == 1, "RF-20: muestra el turno futuro que sigue")
        col.screenshot(path=f"{SHOTS}/008-ficha-bloqueado-360.png", full_page=True)
        c2.goto(B + "/turnos", wait_until="networkidle")
        # Cancela el turno aprobado para ver la pantalla sin turnos (sin "Reservar turno").
        sql(f"update app.appointments set status = 'cancelled' where id = '{pend}'")
        c2.goto(B + "/turnos", wait_until="networkidle")
        m2 = main_(c2)
        ok(m2.locator("a:has-text('Reservar turno')").count() == 0 and m2.locator("text=Para reservar un turno, comunicate con Colo.").count() == 1,
           "RF-19: bloqueado, sin Reservar turno y con el mensaje")
        c2.goto(B + "/reservar", wait_until="networkidle")
        ok(main_(c2).locator("text=Para reservar un turno, comunicate con Colo.").count() == 1 and main_(c2).locator("a[href^='https://wa.me/']").count() >= 1,
           "RF-19: Reservar muestra el mensaje con WhatsApp")
        c2.screenshot(path=f"{SHOTS}/008-reservar-bloqueado-360.png", full_page=True)
        col.goto(f"{B}/colo/clientes/{two}", wait_until="networkidle")
        main_(col).locator("button:text-is('Desbloquear')").click()
        main_(col).locator("button:has-text('Bloquear')").wait_for(timeout=10000)
        ok(sql(f"select count(*) from app.customer_blocks where customer_id = '{two}' and unblocked_at is null") == "0", "RF-18: desbloqueado")

        # Agenda en computadora y oscuro.
        dctx, dk = login(b, "Colo (barbero)", "dark", 1440)
        dk.goto(f"{B}/colo?dia={day_of(f3)}", wait_until="networkidle")
        main_(dk).locator("[role=tab]:has-text('Cancelados y faltas')").click()
        dk.screenshot(path=f"{SHOTS}/008-agenda-faltas-1440-oscuro.png", full_page=True)

    finally:
        # Dejar todo como estaba: se borran los turnos creados (con su historial y avisos) y los bloqueos de prueba.
        created = [i for i in sql(f"select id from app.appointments where customer_id in {mine}").split() if i not in before]
        ids = ",".join(f"'{i}'" for i in created)
        if ids:
            sql(f"delete from app.notifications where appointment_id in ({ids})")
            sql(f"delete from app.appointments where id in ({ids})")
        sql(f"delete from app.customer_blocks where customer_id in {mine}")
        name2, phone2 = contact2[0].replace("'", "''"), (f"'{contact2[1]}'" if contact2[1] else "null")
        sql(f"update app.customers set full_name = '{name2}', phone_e164 = {phone2} where id = '{two}'")
    b.close()

print(f"\n{len(fails)} fallas" if fails else "\nTodo bien")
sys.exit(1 if fails else 0)
