"""Pruebas de punta a punta de la spec 005 (turnos manuales). Uso: python3 -I tests/e2e/manuales.py [URL]
Sin URL usa la app local en :3100 (con LINK_TOKEN_SECRET y LINK_HASH_PEPPER cargadas). Entra como "Colo (barbero)"
a 360 px. Lo que crea lleva "(demo)" y los turnos quedan cancelados; el cliente cargado queda para `demo:purge`.
Por ahora cubre T7 (cargar turno y enviar por WhatsApp); T9 suma la página del enlace y la vinculación."""
import os, random, sys
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

B = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100").rstrip("/")
SHOTS = "/tmp/shots"; os.makedirs(SHOTS, exist_ok=True)
BA = ZoneInfo("America/Argentina/Buenos_Aires")
NOMBRE = f"Juan Manual {random.randint(100, 999)}"
CELULAR = "11 5" + "".join(str(random.randint(0, 9)) for _ in range(3)) + "-" + "".join(str(random.randint(0, 9)) for _ in range(4))
fails = []

def ok(c, m):
    print(("✓ " if c else "✗ ") + m)
    if not c: fails.append(m)

def target_day(offset):
    d = datetime.now(BA).date() + timedelta(days=offset)
    while d.weekday() == 6: d += timedelta(days=1)  # el local no abre los domingos
    return d

def login_colo(b):
    ctx = b.new_context(viewport={"width": 360, "height": 800}); pg = ctx.new_page()
    pg.goto(B + "/", wait_until="networkidle")
    pg.click("button:has-text('Colo (barbero)')"); pg.click("button[type=submit]:has-text('Ingresar')")
    pg.wait_for_url("**/colo*", timeout=15000); pg.wait_for_load_state("networkidle")
    return ctx, pg

def sheet(pg): return pg.locator("dialog[open]")

def open_sheet(pg):
    pg.locator("main:visible button:has-text('Cargar turno')").first.click()
    sheet(pg).locator("text=Paso 1 de 3").wait_for(timeout=8000)

def choose_slot(pg, day, nth=0):
    """Paso 2: servicio Corte, el día y un horario libre. Devuelve la hora elegida."""
    s = sheet(pg)
    s.locator("input[type=date]").fill(day.isoformat())
    slots = s.locator("ul[aria-label='Horarios libres'] button")
    slots.first.wait_for(timeout=10000)
    label = slots.nth(nth).inner_text().strip()
    slots.nth(nth).click()
    s.locator("button:has-text('Seguir')").click()
    s.locator("text=Paso 3 de 3").wait_for(timeout=8000)
    return label

def no_overflow(pg): return pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth")

with sync_playwright() as p:
    b = p.chromium.launch()
    day = target_day(1)
    ctx, pg = login_colo(b)
    ok(pg.locator("main:visible button:has-text('Cargar turno')").count() == 1, "RF-1: la agenda de Colo ofrece 'Cargar turno'")
    pg.screenshot(path=f"{SHOTS}/manual-1-agenda.png", full_page=True)

    # Paso 1: cliente nuevo, con errores por campo y con el celular de alguien que ya existe.
    open_sheet(pg)
    s = sheet(pg)
    ok(s.locator("h2:text-is('Cargar turno')").count() == 1 and s.locator("input[type=search]").count() == 1, "RF-2: la hoja pide el cliente con un buscador")
    ok(no_overflow(pg), "RNF: la hoja no se desborda a 360 px")
    pg.screenshot(path=f"{SHOTS}/manual-2-cliente.png")
    s.locator("input[type=search]").fill("zz")
    s.locator("text=No encontramos a nadie").wait_for(timeout=8000); ok(True, "RF-2: sin resultados lo dice y ofrece cargarlo como nuevo")
    s.locator("button:has-text('Cliente nuevo')").click()
    form = s.locator("form")
    form.locator("label:has-text('Nombre') input").fill("Juan")
    form.locator("label:has-text('Celular') input").fill("123")
    form.locator("button:has-text('Seguir')").click()
    form.locator("text=Revisá el celular").wait_for(timeout=8000); ok(True, "RF-3: un celular mal escrito se avisa junto al campo")
    pg.screenshot(path=f"{SHOTS}/manual-3-nuevo-error.png")
    form.locator("label:has-text('Nombre') input").fill(NOMBRE)
    form.locator("label:has-text('Celular') input").fill(CELULAR)
    form.locator("button:has-text('Seguir')").click()
    s.locator("text=Paso 2 de 3").wait_for(timeout=10000); ok(True, "RF-3: crea el cliente sin cuenta y sigue")

    # Paso 2 y 3: servicio y horario, resumen y carga.
    ok(s.locator("[role=radiogroup] [role=radio]").count() >= 1, "RF-1: se elige el servicio")
    pg.screenshot(path=f"{SHOTS}/manual-4-horario.png", full_page=True)
    hora = choose_slot(pg, day)
    resumen = s.inner_text()
    ok(NOMBRE in resumen and hora in resumen and "Sin cuenta" in resumen, "RF-5: el resumen dice el cliente, la hora y que no tiene cuenta")
    ok(s.locator("button:has-text('Cargar turno')").count() == 1, "un solo botón principal en el resumen")
    pg.screenshot(path=f"{SHOTS}/manual-5-resumen.png", full_page=True)
    s.locator("button:has-text('Cargar turno')").click()
    s.locator("text=Turno cargado").first.wait_for(timeout=15000); ok(True, "RF-5: el turno queda cargado")
    wa = s.locator("a:has-text('Enviar por WhatsApp')")
    href = wa.get_attribute("href") or ""
    ok(href.startswith("https://wa.me/549") and "%2Ft%23" in href, "RF-8: WhatsApp con el celular del cliente y el enlace (token después de #)")
    ok("El mensaje lleva el enlace" in s.inner_text(), "RF-8: avisa que el mensaje lleva el enlace")
    ok(no_overflow(pg), "RNF: el final de la hoja no se desborda a 360 px")
    pg.screenshot(path=f"{SHOTS}/manual-6-listo.png", full_page=True)

    # Al terminar, la agenda va al día del turno: "Cargado por Colo" y el botón para reenviar.
    s.locator("button:has-text('Listo')").click()
    ul = pg.locator("main:visible ul[aria-label='Turnos del día']")
    ul.wait_for(timeout=10000)
    card = ul.locator(f"li:has-text('{NOMBRE}')")
    ok(card.count() == 1 and "Cargado por Colo" in card.inner_text() and "Sin cuenta" in card.inner_text(), "RF-9: la agenda muestra el turno como 'Cargado por Colo' y al cliente 'Sin cuenta'")
    ok(card.locator("button:has-text('Enviar por WhatsApp')").count() == 1, "RF-9: el turno se puede volver a mandar por WhatsApp")
    pg.screenshot(path=f"{SHOTS}/manual-7-agenda.png", full_page=True)
    with ctx.expect_page(timeout=15000) as popup:
        card.locator("button:has-text('Enviar por WhatsApp')").click()
    w = popup.value
    w.wait_for_event("framenavigated", timeout=15000) if "wa.me" not in w.url else None
    ok("wa.me/549" in w.url or "api.whatsapp.com" in w.url, "RF-9: se abre WhatsApp en otra ventana con el mensaje")
    w.close()

    # RF-7: con un turno futuro no se carga otro; RF-4: el celular de un cliente existente se ofrece.
    open_sheet(pg)
    s = sheet(pg)
    s.locator("input[type=search]").fill(NOMBRE)
    res = s.locator("ul[aria-label='Clientes encontrados'] button").first
    res.wait_for(timeout=8000)
    ok(NOMBRE in res.inner_text() and "Sin cuenta" in res.inner_text(), "RF-2: lo encuentra por nombre, con el tipo en palabras")
    res.click()
    s.locator("text=Paso 2 de 3").wait_for(timeout=8000)
    choose_slot(pg, target_day(2), 1)
    s.locator("button:has-text('Cargar turno')").click()
    s.locator("text=ya tiene un turno").wait_for(timeout=10000); ok(True, "RF-7: con un turno futuro no se carga otro")
    ok(s.locator("button:has-text('Cargar turno')").count() == 0 and s.locator("button:has-text('Ver ese turno')").count() == 1, "RF-7: ofrece ver ese turno y ya no el botón de cargar")
    pg.screenshot(path=f"{SHOTS}/manual-8-ya-tiene.png", full_page=True)
    s.locator("button:has-text('Volver')").click(); s.locator("button:has-text('Volver')").click()
    s.locator("button:has-text('Cliente nuevo')").click()
    form = s.locator("form")
    form.locator("label:has-text('Nombre') input").fill("Otro Nombre")
    form.locator("label:has-text('Celular') input").fill(CELULAR)
    form.locator("button:has-text('Seguir')").click()
    s.locator("text=Ese celular ya es de").wait_for(timeout=8000); ok(True, "RF-4: con un celular que ya existe, ofrece ese cliente")
    ok(s.locator(f"button:has-text('Elegir a {NOMBRE}')").count() == 1, "RF-4: el botón dice a quién")
    ok(s.locator("button:has-text('Seguir')").count() == 0, "RF-4: con el cliente ofrecido ya no está 'Seguir'")
    pg.screenshot(path=f"{SHOTS}/manual-9-existente.png", full_page=True)
    s.locator("button[aria-label='Cerrar']").click()
    ok(pg.locator("dialog[open]").count() == 0, "la hoja se cierra con la X")

    # Limpieza: Colo cancela el turno (con motivo, como siempre).
    card = pg.locator("main:visible ul[aria-label='Turnos del día']").locator(f"li:has-text('{NOMBRE}')")
    card.locator("button:has-text('Cancelar')").first.click()
    card.locator("input").fill("Prueba automática")
    card.locator("button:has-text('Cancelar el turno')").click()
    card.wait_for(state="detached", timeout=10000); ok(True, "limpieza: el turno de prueba quedó cancelado")
    b.close()

print(f"\n{len(fails)} fallas" if fails else "\nTodo bien")
sys.exit(1 if fails else 0)
