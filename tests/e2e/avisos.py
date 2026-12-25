"""Pruebas de punta a punta de la campanita de avisos (pedido de Gonzalo del 2026-12-25).
Uso: python3 -I tests/e2e/avisos.py [URL]. Sin URL usa la app local en :3100.
Usa "Cliente de prueba 1" y "Colo (barbero)" a 360 px. El cliente reserva un turno, Colo lo ve en su campanita y lo
cancela, y el cliente ve el aviso en la suya. Deja el turno cancelado y el aviso descartado."""
import os, sys
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

B = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100").rstrip("/")
SHOTS = "/tmp/shots"; os.makedirs(SHOTS, exist_ok=True)
BA = ZoneInfo("America/Argentina/Buenos_Aires")
DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
fails = []

def ok(c, m):
    print(("✓ " if c else "✗ ") + m)
    if not c: fails.append(m)

def target_day(offset):
    d = datetime.now(BA).date() + timedelta(days=offset)
    while d.weekday() == 6: d += timedelta(days=1)
    return d

def day_label(d): return f"{DIAS[d.weekday()]} {d.day} de {MESES[d.month - 1]}"

def login(b, account, after):
    ctx = b.new_context(viewport={"width": 360, "height": 800}); pg = ctx.new_page()
    pg.goto(B + "/", wait_until="networkidle")
    pg.click(f"button:has-text('{account}')"); pg.click("button[type=submit]:has-text('Ingresar')")
    pg.wait_for_url(f"**{after}*", timeout=15000); pg.wait_for_load_state("networkidle")
    return ctx, pg

def main_(pg): return pg.locator("main:visible")
def bell(pg): return pg.locator("button[aria-haspopup=dialog]:visible")
def panel(pg): return pg.locator("[role=dialog]:visible")

def cancel_all(pg):
    pg.goto(B + "/turnos", wait_until="networkidle")
    for _ in range(6):
        m = main_(pg)
        if not m.locator("button:has-text('Cancelar turno')").count(): return
        m.locator("button:has-text('Cancelar turno')").first.click()
        m.locator("button:has-text('Sí, cancelar')").click()
        m.locator("text=Cancelaste").wait_for(timeout=10000)
        pg.goto(B + "/turnos", wait_until="networkidle")

def complete_profile(pg):
    """Reservar pide el perfil completo: si falta el celular (base recién creada), se carga uno."""
    pg.goto(B + "/perfil", wait_until="networkidle")
    if main_(pg).locator("text=Todavía no cargaste").count():
        main_(pg).locator("input[name=phone]").fill("11 5555-0101")
        main_(pg).locator("button[type=submit]:has-text('Guardar')").click(); pg.wait_for_url("**/turnos*")

def book(pg, d):
    pg.goto(B + "/reservar", wait_until="networkidle")
    m = main_(pg)
    for _ in range(3):
        btn = m.locator(f"button[aria-label^='{day_label(d)},']")
        if btn.count(): break
        m.locator("button[aria-label='Semana siguiente']").click()
    btn.click()
    starts = m.locator("button[aria-label$='elegir este horario']")
    label = starts.first.inner_text().strip(); starts.first.click()
    m.locator(f"aside:has-text('{label}')").wait_for()
    m.locator("aside button:has-text('Reservar')").click()
    pg.wait_for_url("**/turnos*", timeout=15000); m.locator("[role=status]").wait_for(timeout=10000)
    return label

def wait_label(pg, text, timeout=15000):
    """Espera a que el contador de la campanita diga `text` (se arma después de mostrarse la pantalla)."""
    pg.locator(f"button[aria-haspopup=dialog][aria-label='{text}']:visible").wait_for(timeout=timeout)

def clear_notices(pg):
    """Otras pruebas dejan avisos de Colo sin descartar en esta cuenta: se descartan para partir de cero."""
    pg.goto(B + "/turnos", wait_until="networkidle")
    for _ in range(6):
        for _ in range(40):
            if "sin leer" in (bell(pg).get_attribute("aria-label") or ""): break
            pg.wait_for_timeout(250)
        if "sin leer" not in (bell(pg).get_attribute("aria-label") or ""): return
        bell(pg).click(); panel(pg).wait_for()
        panel(pg).locator("button:has-text('Entendido')").first.click(); pg.wait_for_timeout(600)
        pg.keyboard.press("Escape")

def no_overflow(pg): return pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth")

with sync_playwright() as p:
    b = p.chromium.launch()
    day = target_day(3)

    # El cliente reserva; sin avisos todavía, su campanita está sin contador.
    cc, cl = login(b, "Cliente de prueba 1", "/turnos")
    complete_profile(cl)
    clear_notices(cl)
    cancel_all(cl)
    hora = book(cl, day)
    cl.goto(B + "/turnos", wait_until="networkidle")
    wait_label(cl, "Avisos")
    ok(bell(cl).count() == 1 and bell(cl).get_attribute("aria-expanded") == "false", "la campanita está en el encabezado y arranca cerrada")
    ok(cl.locator("button[aria-haspopup=dialog]:visible >> span.cifra").count() == 0, "sin avisos no hay contador")

    # Colo: la campanita le cuenta los turnos nuevos.
    ctx, pg = login(b, "Colo (barbero)", "/colo")
    pg.goto(B + f"/colo?dia={target_day(0).isoformat()}", wait_until="networkidle")
    bell(pg).wait_for(timeout=10000)
    for _ in range(60):
        if "sin leer" in (bell(pg).get_attribute("aria-label") or ""): break
        pg.wait_for_timeout(250)
    ok("sin leer" in bell(pg).get_attribute("aria-label"), "Colo: la campanita muestra que hay avisos (turno nuevo del cliente)")
    ok(bell(pg).locator("span.cifra").count() == 1, "Colo: con contador rojo")
    url = pg.url
    bell(pg).click()
    panel(pg).wait_for(timeout=8000)
    ok(pg.url == url, "abrir la campanita no cambia de pantalla")
    ok(bell(pg).get_attribute("aria-expanded") == "true", "el botón dice que está abierta")
    txt = panel(pg).inner_text()
    ok("Avisos" in txt and "turno nuevo" in txt, "Colo: la ventana lista los turnos nuevos por día")
    box = panel(pg).bounding_box()
    ok(box is not None and box["x"] >= 0 and box["x"] + box["width"] <= 360 and box["y"] >= 0, "la ventana entra en la pantalla de 360 px")
    ok(no_overflow(pg), "la página no se desborda con la ventana abierta")
    pg.wait_for_timeout(500)  # que termine la animación de apertura
    pg.screenshot(path=f"{SHOTS}/avisos-1-colo.png")

    # Cierra con Esc (y el foco vuelve al botón), tocando afuera y con la X.
    pg.keyboard.press("Escape")
    ok(panel(pg).count() == 0, "Esc la cierra")
    ok(pg.evaluate("document.activeElement?.getAttribute('aria-haspopup')") == "dialog", "Esc la cierra y el foco sigue en el botón")
    bell(pg).click(); panel(pg).wait_for()
    pg.mouse.click(180, 700)
    ok(panel(pg).count() == 0, "tocar afuera la cierra")
    bell(pg).click(); panel(pg).wait_for()
    panel(pg).locator("button[aria-label='Cerrar los avisos']").click()
    ok(panel(pg).count() == 0 and pg.evaluate("document.activeElement?.getAttribute('aria-haspopup')") == "dialog", "la X la cierra y el foco vuelve al botón")
    bell(pg).focus(); pg.keyboard.press("Enter"); panel(pg).wait_for(timeout=5000); ok(True, "con el teclado, Enter la abre")
    pg.keyboard.press("Escape")

    # "Ver" lleva al día; al verlo, el aviso de ese día se va.
    bell(pg).click(); panel(pg).wait_for()
    mine = panel(pg).locator("li", has_text=f"{day_label(day).split()[0][:3].capitalize()} {day.day}:")
    ok(mine.count() == 1, "Colo: el día del turno nuevo está en la lista")
    mine.locator("a:has-text('Ver')").click()
    pg.wait_for_url(f"**dia={day.isoformat()}*", timeout=10000)
    ok(panel(pg).count() == 0, "al ir a 'Ver', la ventana se cierra")
    pg.locator("main:visible ul[aria-label='Turnos del día']").wait_for(timeout=10000)
    pg.wait_for_timeout(1500)  # la pantalla marca el día como visto
    bell(pg).click(); panel(pg).wait_for()
    for _ in range(40):
        if panel(pg).locator("li", has_text=f"{day.day}:").count() == 0: break
        pg.wait_for_timeout(250)
    ok(panel(pg).locator("li", has_text=f"{day.day}:").count() == 0, "Colo: al ver el día, su aviso desaparece")
    pg.keyboard.press("Escape")

    # Colo cancela con motivo: el cliente lo ve en su campanita.
    pg.goto(B + f"/colo?dia={day.isoformat()}", wait_until="networkidle")
    t = pg.locator("main:visible ul[aria-label='Turnos del día']").locator("li:has-text('Cliente de prueba 1')").first
    t.locator("button:has-text('Cancelar')").first.click(); t.locator("input").fill("Aviso de prueba")
    t.locator("button:has-text('Cancelar el turno')").click(); t.wait_for(state="detached", timeout=10000)

    cl.goto(B + "/turnos", wait_until="networkidle")
    wait_label(cl, "Avisos, 1 sin leer")
    ok(True, "cliente: la campanita muestra 1 aviso sin leer")
    bell(cl).click(); panel(cl).wait_for()
    pt = panel(cl).inner_text()
    ok("Colo canceló tu turno de Corte" in pt and "Aviso de prueba" in pt, "cliente: la ventana dice qué canceló Colo y el motivo")
    ok("Colo canceló" in main_(cl).inner_text(), "Inicio sigue mostrando el mismo aviso (no se rompió la 004)")
    cl.wait_for_timeout(500)
    cl.screenshot(path=f"{SHOTS}/avisos-2-cliente.png")
    panel(cl).locator("button:has-text('Entendido')").click()
    panel(cl).locator("text=No tenés avisos nuevos.").wait_for(timeout=8000); ok(True, "cliente: 'Entendido' lo descarta sin salir de la ventana")
    ok("sin leer" not in bell(cl).get_attribute("aria-label"), "cliente: el contador desaparece")
    for _ in range(40):
        if "Colo canceló" not in main_(cl).inner_text(): break
        cl.wait_for_timeout(250)
    ok("Colo canceló" not in main_(cl).inner_text(), "Inicio también deja de mostrar el aviso (misma acción)")
    cl.screenshot(path=f"{SHOTS}/avisos-3-vacio.png")
    cl.reload(wait_until="networkidle"); wait_label(cl, "Avisos")
    ok(True, "al recargar, sigue sin avisos")
    b.close()

print(f"\n{len(fails)} fallas" if fails else "\nTodo bien")
sys.exit(1 if fails else 0)
