"""Pruebas de punta a punta de la spec 005 (turnos manuales). Uso: python3 -I tests/e2e/manuales.py [URL]
Sin URL usa la app local en :3100 (con LINK_TOKEN_SECRET y LINK_HASH_PEPPER cargadas). Entra como "Colo (barbero)"
a 360 px. Lo que crea lleva "(demo)" y los turnos quedan cancelados; el cliente cargado queda para `demo:purge`.
Cubre T7 (cargar turno y enviar por WhatsApp), T8 (la página pública del enlace) y T9 (vincular y desvincular).
La vinculación usa "Cliente de prueba 1" y "Cliente de prueba 2" (este último cambia su celular y lo restituye)."""
import os, random, re, sys
from urllib.parse import parse_qs, urlparse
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

def link_of(href):
    """El enlace del turno que lleva el texto del WhatsApp."""
    text = parse_qs(urlparse(href).query)["text"][0]
    return next(w for w in text.split() if "/t#" in w)

def load_turno(pg, nombre, day, nth, con_enlace=True):
    """Colo carga un turno a un cliente que ya existe (lo busca por nombre). Devuelve el enlace (None si tiene cuenta)."""
    open_sheet(pg)
    s = sheet(pg)
    s.locator("input[type=search]").fill(nombre)
    s.locator("ul[aria-label='Clientes encontrados'] button").first.click()
    s.locator("text=Paso 2 de 3").wait_for(timeout=8000)
    choose_slot(pg, day, nth)
    s.locator("button:has-text('Cargar turno')").click()
    s.locator("text=Turno cargado").first.wait_for(timeout=15000)
    link = link_of(s.locator("a:has-text('Enviar por WhatsApp')").get_attribute("href")) if con_enlace else None
    s.locator("button:has-text('Listo')").click()
    pg.locator("main:visible ul[aria-label='Turnos del día']").wait_for(timeout=10000)
    return link

def new_customer_turno(pg, nombre, celular, day, nth):
    """Colo carga un cliente nuevo con un turno. Devuelve el enlace."""
    open_sheet(pg)
    s = sheet(pg)
    s.locator("button:has-text('Cliente nuevo')").click()
    form = s.locator("form")
    form.locator("label:has-text('Nombre') input").fill(nombre)
    form.locator("label:has-text('Celular') input").fill(celular)
    form.locator("button:has-text('Seguir')").click()
    s.locator("text=Paso 2 de 3").wait_for(timeout=10000)
    choose_slot(pg, day, nth)
    s.locator("button:has-text('Cargar turno')").click()
    s.locator("text=Turno cargado").first.wait_for(timeout=15000)
    link = link_of(s.locator("a:has-text('Enviar por WhatsApp')").get_attribute("href"))
    s.locator("button:has-text('Listo')").click()
    pg.locator("main:visible ul[aria-label='Turnos del día']").wait_for(timeout=10000)
    return link

def rand_phone(): return "11 5" + "".join(str(random.randint(0, 9)) for _ in range(3)) + "-" + "".join(str(random.randint(0, 9)) for _ in range(4))

def clientes(pg):
    pg.goto(B + "/colo/clientes", wait_until="networkidle")
    pg.locator("main:visible h1:text-is('Clientes')").wait_for(timeout=10000)

def client_card(pg, name): return pg.locator(f"main:visible article:has(h3:has-text('{name}'))")

def login_client(b, account):
    c = b.new_context(viewport={"width": 360, "height": 800}); q = c.new_page()
    q.goto(B + "/", wait_until="networkidle")
    q.click(f"button:has-text('{account}')"); q.click("button[type=submit]:has-text('Ingresar')")
    q.wait_for_url("**/turnos*", timeout=15000); q.wait_for_load_state("networkidle")
    return c, q

def profile_name(b, account):
    """El nombre que tiene hoy la cuenta de prueba (otra prueba puede haberlo cambiado)."""
    c, q = login_client(b, account)
    q.goto(B + "/perfil", wait_until="networkidle")
    name = q.locator("main:visible input[name=name]").input_value().strip()
    c.close()
    return name

def link_is(b, link, valid):
    """Abre el enlace en una página nueva (sin cuenta) y dice si sirve."""
    c = b.new_context(viewport={"width": 360, "height": 800}); x = c.new_page()
    x.goto(link, wait_until="networkidle")
    x.locator("h1:has-text('Hola,'), h1:has-text('Este enlace ya no es válido'), h1:has-text('Colo canceló')").first.wait_for(timeout=15000)
    works = x.locator("h1:has-text('Hola,')").count() == 1
    c.close()
    return works == valid

def bell(pg): return pg.locator("button[aria-haspopup=dialog]:visible")
def panel(pg): return pg.locator("[role=dialog]:visible")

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
    s.locator("input[type=search]").fill("qxjqz")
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
    form.locator("label:has-text('Celular') input").press("Enter")
    s.locator("text=Paso 2 de 3").wait_for(timeout=10000); ok(True, "RF-3: con Enter se crea el cliente sin cuenta y se sigue")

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
    link = link_of(href)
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

    # ---- T8: la persona abre el enlace, sin cuenta, desde otro navegador (360 px) ----
    TOKEN = link.split("#", 1)[1]
    cx = b.new_context(viewport={"width": 360, "height": 800}); cp = cx.new_page()
    requests = []
    cp.on("request", lambda r: requests.append((r.url, r.headers.get("referer") or "")))
    resp = cp.goto(link, wait_until="networkidle")
    cp.locator("h1:has-text('Hola,')").wait_for(timeout=15000)
    h = resp.headers
    ok(h.get("referrer-policy") == "no-referrer", "RNF-1: la página del enlace no manda Referer (cabecera)")
    ok(cp.locator("meta[name=referrer]").get_attribute("content") == "no-referrer", "RNF-1: ni por la etiqueta de la página")
    ok("no-store" in h.get("cache-control", ""), "RNF-1: no se guarda en cachés")
    ok(h.get("x-robots-tag") == "noindex, nofollow" and "noindex" in cp.locator("meta[name=robots]").get_attribute("content"), "RNF-1: no se indexa (cabecera y etiqueta)")
    csp = h.get("content-security-policy", "")
    script = next((d for d in csp.split("; ") if d.startswith("script-src")), "")
    ok("'nonce-" in script and "unsafe-inline" not in script, "RNF-4 de la 002: la CSP con nonce también vale en el enlace")
    ok(cx.cookies() == [], "RNF-1: abrir el enlace no crea ninguna sesión ni cookie")
    texto = cp.inner_text("main")
    nombre_pila = NOMBRE.split()[0]
    ok(f"Hola, {nombre_pila}" in texto and "Corte" in texto and "Reservado" in texto and "$ 18.000" in texto, "RF-11: muestra el nombre de pila, el servicio, el precio y el estado")
    ok(CELULAR.replace(" ", "")[-4:] not in texto.replace(" ", "").replace("-", ""), "RNF-2: no muestra el celular")
    ok("Cambiar horario" in texto and "Cancelar turno" in texto, "RF-12: ofrece cambiar y cancelar")
    ok("Creá tu cuenta" not in texto and "Crear mi cuenta" not in texto, "RF-17 en pausa: la invitación a crear cuenta está oculta hasta que esté Google")
    ok(no_overflow(cp), "RNF: la página no se desborda a 360 px")
    cp.screenshot(path=f"{SHOTS}/enlace-1-turno.png", full_page=True)

    cp.locator("button:has-text('Cambiar horario')").first.click()
    cp.locator("h1:has-text('Elegí el horario nuevo')").wait_for(timeout=15000)
    slots = cp.locator("button[aria-label$='elegir este horario']")
    slots.first.wait_for(timeout=10000)
    cp.screenshot(path=f"{SHOTS}/enlace-2-cambiar.png", full_page=True)
    nuevo = slots.nth(3).get_attribute("aria-label").split(",")[0]
    slots.nth(3).click()
    cp.locator("div.sticky button:has-text('Cambiar horario')").click()
    cp.locator("text=Cambiaste tu turno.").wait_for(timeout=15000)
    ok(nuevo in cp.inner_text("main"), "RF-12: cambia el horario desde el enlace y el mismo enlace sigue sirviendo")
    cp.screenshot(path=f"{SHOTS}/enlace-3-cambiado.png", full_page=True)
    cp.reload(wait_until="networkidle"); cp.locator("h1:has-text('Hola,')").wait_for(timeout=15000)
    ok(nuevo in cp.inner_text("main"), "RF-12: al recargar, el enlace muestra el horario nuevo")
    ok(all(TOKEN not in url and TOKEN not in ref for url, ref in requests), "RNF-1 y RNF-2: el token no viaja en ninguna dirección ni Referer")

    # Un enlace inventado y /t sin nada: la misma pantalla y ningún dato.
    for destino, etiqueta in ((B + "/t#" + "a" * 43, "RF-14: un enlace inventado no es válido"), (B + "/t", "RF-14: /t sin enlace no es válido")):
        x = cx.new_page(); x.goto(destino, wait_until="networkidle")
        x.locator("h1:has-text('Este enlace ya no es válido')").wait_for(timeout=15000)
        ok("Corte" not in x.inner_text("main") and "Hola," not in x.inner_text("main"), etiqueta + ", sin datos del turno")
        if destino.endswith("a" * 43): x.screenshot(path=f"{SHOTS}/enlace-4-invalido.png", full_page=True)
        x.close()

    # Colo cancela con motivo: el enlace lo muestra (RF-16, cambio del 2026-12-02), sin poder cambiarlo.
    pg.reload(wait_until="networkidle")
    card = pg.locator("main:visible ul[aria-label='Turnos del día']").locator(f"li:has-text('{NOMBRE}')")
    card.locator("button:has-text('Cancelar')").first.click()
    card.locator("input").fill("Prueba automática")
    card.locator("button:has-text('Cancelar el turno')").click()
    card.wait_for(state="detached", timeout=10000); ok(True, "limpieza: el turno de prueba quedó cancelado")
    cp.reload(wait_until="networkidle")
    cp.locator("h1:has-text('Colo canceló tu turno')").wait_for(timeout=15000)
    ok("Prueba automática" in cp.inner_text("main") and "Cambiar horario" not in cp.inner_text("main"), "RF-16: si Colo cancela, el enlace dice el motivo y no deja cambiarlo")
    cp.screenshot(path=f"{SHOTS}/enlace-5-colo-cancelo.png", full_page=True)

    # Otro turno: ahora cancela la persona; el enlace deja de servir.
    link2 = load_turno(pg, NOMBRE, target_day(3), 2)
    c2 = cx.new_page(); c2.goto(link2, wait_until="networkidle")
    c2.locator("h1:has-text('Hola,')").wait_for(timeout=15000)
    c2.locator("button:has-text('Cancelar turno')").click()
    c2.locator("text=¿Cancelás el turno?").wait_for(timeout=8000)
    c2.screenshot(path=f"{SHOTS}/enlace-6-cancelar.png", full_page=True)
    c2.locator("button:has-text('Sí, cancelar')").click()
    c2.locator("h1:has-text('Cancelaste tu turno')").wait_for(timeout=15000); ok(True, "RF-12: cancela desde el enlace")
    c2.screenshot(path=f"{SHOTS}/enlace-7-cancelaste.png", full_page=True)
    c2.reload(wait_until="networkidle")
    c2.locator("h1:has-text('Este enlace ya no es válido')").wait_for(timeout=15000); ok(True, "RF-14: después de cancelar, el enlace ya no sirve")
    cx.close()
    # ---- T9: vincular y desvincular (Colo) ----
    # Las cuentas de prueba se crean la primera vez que alguien entra con ellas: se asegura que existan.
    H1, H2 = profile_name(b, "Cliente de prueba 1"), profile_name(b, "Cliente de prueba 2")
    # WhatsApp no hace falta de verdad: se contesta cualquier pedido a wa.me para leer el texto del mensaje.
    ctx.route(re.compile(r"https://(wa\.me|api\.whatsapp\.com)/.*"), lambda r: r.fulfill(status=200, body="ok"))
    VINC = f"Vinc Manual {random.randint(100, 999)}"; VINC_TEL = rand_phone()
    pg.goto(B + "/colo?dia=" + target_day(4).isoformat(), wait_until="networkidle")
    vlink = new_customer_turno(pg, VINC, VINC_TEL, target_day(4), 0)
    ok(link_is(b, vlink, True), "RF-11: antes de vincular, el enlace sirve")
    load_turno(pg, H1, target_day(6), 1, con_enlace=False)  # la cuenta ya tiene un turno propio: al vincular van a ser dos
    clientes(pg)
    c = client_card(pg, VINC)
    ok(c.count() == 1 and c.locator("button:has-text('Vincular con…')").count() == 1, "RF-19: el cliente sin cuenta ofrece 'Vincular con…'")
    c.locator("button:has-text('Vincular con…')").click()
    g = c.locator("[role=group]")
    g.locator("input[type=search]").fill(H1)
    res = g.locator("ul[aria-label='Clientes encontrados'] button").first
    res.wait_for(timeout=10000)
    ok("Con cuenta" in res.inner_text() and H1 in res.inner_text(), "RF-19: busca titulares y personas a cargo, con el tipo en palabras")
    res.click()
    g.locator("text=Vas a unir a").wait_for(timeout=8000)
    ok(VINC in g.inner_text() and "deja de servir" in g.inner_text(), "RF-19: antes de vincular explica qué va a pasar")
    c.screenshot(path=f"{SHOTS}/vinc-1-confirmar.png")
    g.locator("button:has-text('Vincular')").first.click()
    c.wait_for(state="detached", timeout=15000); ok(True, "RF-20: vinculado, el cliente sale de la lista")
    ok(link_is(b, vlink, False), "RF-22 (clarificación 4): al vincular, el enlace del turno deja de servir")
    holder = client_card(pg, H1)
    ok(VINC in holder.locator("section[aria-label='Vinculados a esta cuenta']").inner_text(), "RF-22b: la cuenta muestra al cliente en 'Vinculados'")
    holder.screenshot(path=f"{SHOTS}/vinc-2-vinculados.png")

    c1, q1 = login_client(b, "Cliente de prueba 1")
    q1.goto(B + "/turnos", wait_until="networkidle")
    arts = q1.locator("main:visible article")
    ok(arts.count() == 2 and arts.nth(0).get_attribute("aria-label") == "Tu próximo turno" and arts.nth(1).get_attribute("aria-label") == "Tu otro turno", "RF-22: la cuenta ve los dos turnos, con 'Tu otro turno' para el segundo")
    ok(q1.locator("main:visible a:has-text('Reservar turno')").count() == 0, "RF-22: mientras tenga turnos, no se le ofrece reservar otro")
    q1.screenshot(path=f"{SHOTS}/vinc-6-dos-turnos.png", full_page=True)
    c1.close()

    # Desvincular: vuelve a ser un cliente sin cuenta con su turno y un enlace nuevo (el viejo no vuelve).
    fila = holder.locator(f"section[aria-label='Vinculados a esta cuenta'] li:has-text('{VINC}')")
    fila.locator("button:has-text('Desvincular')").click()
    fila.locator("text=¿Desvincular a").wait_for(timeout=8000)
    holder.screenshot(path=f"{SHOTS}/vinc-3-desvincular.png")
    fila.locator("button:has-text('Sí, desvincular')").click()
    client_card(pg, VINC).wait_for(timeout=15000); ok(True, "RF-22b: desvinculado, el cliente vuelve a la lista")
    ok(VINC not in holder.inner_text(), "RF-22b: la cuenta ya no lo muestra")
    ok(link_is(b, vlink, False), "RF-22b: el enlace viejo no vuelve a servir")
    pg.goto(B + "/colo?dia=" + target_day(4).isoformat(), wait_until="networkidle")
    vcard = pg.locator("main:visible ul[aria-label='Turnos del día']").locator(f"li:has-text('{VINC}')")
    with ctx.expect_page(timeout=15000) as popup:
        vcard.locator("button:has-text('Enviar por WhatsApp')").click()
    w = popup.value
    w.wait_for_url(re.compile(r"(wa\.me|api\.whatsapp\.com)"), timeout=15000)
    nuevo = next(x for x in parse_qs(urlparse(w.url).query)["text"][0].split() if "/t#" in x); w.close()
    ok(nuevo != vlink and link_is(b, nuevo, True), "RF-22b: el turno tiene un enlace nuevo y ese sí sirve")

    # RF-18 (decisión del 2026-12-25): una cuenta que carga el celular de un cliente queda PENDIENTE hasta que Colo decide.
    AUTO = f"Auto Manual {random.randint(100, 999)}"; AUTO_TEL = rand_phone()
    alink = new_customer_turno(pg, AUTO, AUTO_TEL, target_day(5), 0)
    c2, q2 = login_client(b, "Cliente de prueba 2")
    q2.goto(B + "/perfil", wait_until="networkidle")
    phone_in = q2.locator("main:visible input[name=phone]")
    original = phone_in.input_value() or "11 5555-0202"
    def set_phone(n):
        phone_in.fill(n); q2.locator("main:visible button[type=submit]:has-text('Guardar')").click()
        # La primera vez (perfil incompleto) lleva a Turnos; con el perfil completo, se queda en Mi perfil con "Guardado".
        for _ in range(60):
            if "/turnos" in q2.url or q2.locator("main:visible:has-text('Guardado')").count(): break
            q2.wait_for_timeout(250)
        q2.goto(B + "/perfil", wait_until="networkidle")
    set_phone(AUTO_TEL)
    clientes(pg)
    pend = pg.locator("main:visible section[aria-label='Vinculaciones por aprobar']")
    pend.wait_for(timeout=10000)
    este = pend.locator(f"section:has-text('{AUTO}')")
    ok(este.count() == 1 and "¿Es la misma" in este.inner_text() and H2.split(" (")[0] in este.inner_text(), "RF-18: Colo ve que una cuenta se registró con el celular del cliente y decide")
    ok("Desvincular" not in este.inner_text(), "RF-18: el aviso no ofrece 'Desvincular' (una pendiente se rechaza)")
    ok(client_card(pg, AUTO).count() == 0, "RF-18: el cliente unido sale de la lista")
    ok(link_is(b, alink, True), "RF-18: mientras Colo no decide, el enlace del cliente sigue sirviendo")
    este.screenshot(path=f"{SHOTS}/vinc-4-aviso.png")
    bell(pg).click(); panel(pg).wait_for()
    ok("Falta que decidas" in panel(pg).inner_text(), "RF-18: la campanita también lo cuenta")
    pg.keyboard.press("Escape")
    # Rechazar: a la cuenta se le saca el celular y el cliente queda como estaba.
    este.locator("button:has-text('No es la misma')").click()
    este.locator("text=se le saca ese celular").wait_for(timeout=8000)
    este.screenshot(path=f"{SHOTS}/vinc-5-rechazar.png")
    este.locator("button:has-text('Sí, rechazar')").click()
    este.wait_for(state="detached", timeout=15000)
    client_card(pg, AUTO).wait_for(timeout=15000); ok(True, "RF-18: rechazada, el cliente vuelve a la lista")
    ok(link_is(b, alink, True), "RF-18: rechazada, su enlace sigue sirviendo")
    q2.goto(B + "/perfil", wait_until="networkidle")
    ok(phone_in.input_value() == "", "RF-18: rechazada, la cuenta se quedó sin ese celular")
    # La cuenta vuelve a cargarlo y esta vez Colo aprueba: los turnos pasan a la cuenta y el enlace deja de servir.
    set_phone(AUTO_TEL)
    clientes(pg)
    pend.wait_for(timeout=10000)
    este = pend.locator(f"section:has-text('{AUTO}')")
    este.locator("button:has-text('Sí, es la misma')").click()
    este.locator("text=pasan a la cuenta").wait_for(timeout=8000)
    este.locator("button:has-text('Sí, aprobar')").click()
    este.wait_for(state="detached", timeout=15000)
    ok(link_is(b, alink, False), "RF-18: aprobada, el enlace del turno deja de servir")
    fila2 = client_card(pg, H2).locator(f"section[aria-label='Vinculados a esta cuenta'] li:has-text('{AUTO}')")
    fila2.wait_for(timeout=15000); ok("al registrarse" in fila2.inner_text(), "RF-18: aprobada, queda en 'Vinculados' de la cuenta")
    # Con la cuenta usando el celular, no se puede desvincular; cuando lo devuelve, sí.
    fila2.locator("button:has-text('Desvincular')").click(); fila2.locator("button:has-text('Sí, desvincular')").click()
    fila2.locator("text=No se puede deshacer").wait_for(timeout=10000)
    ok("Primero tiene que cambiarlo" in fila2.inner_text(), "RF-22b: si la cuenta usa el celular, no se desvincula y dice por qué")
    pg.screenshot(path=f"{SHOTS}/vinc-6-celular-tomado.png")
    set_phone(original)  # la cuenta devuelve el celular
    clientes(pg)
    fila2 = client_card(pg, H2).locator(f"section[aria-label='Vinculados a esta cuenta'] li:has-text('{AUTO}')")
    fila2.locator("button:has-text('Desvincular')").click(); fila2.locator("button:has-text('Sí, desvincular')").click()
    client_card(pg, AUTO).wait_for(timeout=15000); ok(True, "RF-22b: con el celular libre, se desvincula")
    c2.close()

    # Limpieza: Colo cancela los dos turnos de la vinculación.
    for nombre, d in ((VINC, 4), (AUTO, 5), (H1, 6)):
        pg.goto(B + "/colo?dia=" + target_day(d).isoformat(), wait_until="networkidle")
        t = pg.locator("main:visible ul[aria-label='Turnos del día']").locator(f"li:has-text('{nombre}')")
        t.locator("button:has-text('Cancelar')").first.click(); t.locator("input").fill("Prueba automática")
        t.locator("button:has-text('Cancelar el turno')").click(); t.wait_for(state="detached", timeout=10000)
    ok(True, "limpieza: los turnos de la vinculación quedaron cancelados")
    b.close()

print(f"\n{len(fails)} fallas" if fails else "\nTodo bien")
sys.exit(1 if fails else 0)
