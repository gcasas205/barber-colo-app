"""Pruebas de punta a punta de la spec 005 (turnos manuales, enlace secreto y vinculación).
Uso: python3 -I tests/e2e/manuales.py [URL]. Sin URL usa la app local en :3100.

Colo (de prueba) carga un turno a un cliente nuevo, arma el mensaje de WhatsApp, el enlace se abre en otra sesión,
se cambia y se cancela; después vincula al cliente con "Cliente de prueba 1" y lo desvincula. Lo que crea lleva
"(demo)" y queda cancelado. Solo en local (cambia el celular de "Cliente de prueba 2" y lo devuelve): la
vinculación automática al crear la cuenta y el aviso a Colo (RF-18)."""
import os, random, re, string, sys
from datetime import datetime, timedelta
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

B = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100").rstrip("/")
LOCAL = "localhost" in B or "127.0.0.1" in B
SHOTS = "/tmp/shots"; os.makedirs(SHOTS, exist_ok=True)
BA = ZoneInfo("America/Argentina/Buenos_Aires")
DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
# Un cliente nuevo por corrida (el celular es único entre los clientes activos).
SUFIJO = "".join(random.choice(string.ascii_lowercase) for _ in range(5)).capitalize()
NOMBRE = f"Manual Prueba {SUFIJO}"
DIGITOS = "5" + "".join(random.choice(string.digits) for _ in range(7))
CELULAR = f"11 {DIGITOS[:4]}-{DIGITOS[4:]}"
fails = []

def ok(c, m):
    print(("✓ " if c else "✗ ") + m)
    if not c: fails.append(m)

def target_day(offset):
    d = datetime.now(BA).date() + timedelta(days=offset)
    while d.weekday() == 6: d += timedelta(days=1)
    return d

def day_label(d): return f"{DIAS[d.weekday()]} {d.day} de {MESES[d.month - 1]}"

def login(b, account, viewport=(360, 800)):
    ctx = b.new_context(viewport={"width": viewport[0], "height": viewport[1]}); pg = ctx.new_page()
    pg.goto(B + "/", wait_until="networkidle")
    pg.click(f"button:has-text('{account}')"); pg.click("button[type=submit]:has-text('Ingresar')")
    pg.wait_for_url(lambda u: "/turnos" in u or "/colo" in u, timeout=15000); pg.wait_for_load_state("networkidle")
    return ctx, pg

def main_(pg): return pg.locator("main:visible")

def wa_text(href):
    """El texto del mensaje de un enlace wa.me."""
    return parse_qs(urlparse(href).query)["text"][0]

def link_of(text):
    m = re.search(r"(https?://\S+/t#\S+)", text)
    return m.group(1) if m else None

def cancel_all(pg):
    pg.goto(B + "/turnos", wait_until="networkidle")
    for _ in range(6):
        m = main_(pg)
        if not m.locator("button:has-text('Cancelar turno')").count(): return
        m.locator("button:has-text('Cancelar turno')").first.click()
        m.locator("button:has-text('Sí, cancelar')").click()
        m.locator("text=Cancelaste").wait_for(timeout=10000)
        pg.goto(B + "/turnos", wait_until="networkidle")

def open_load(colo, day):
    colo.goto(f"{B}/colo?dia={day.isoformat()}", wait_until="networkidle")
    main_(colo).locator("button:has-text('Cargar turno')").click()
    panel = main_(colo).locator("section[aria-labelledby=titulo-cargar]")
    panel.wait_for()
    return panel

def choose_slot(panel, nth=0):
    """Paso 2: Corte y el horario libre número `nth` del día de la agenda. Devuelve la hora."""
    panel.locator("ul[aria-label=Servicios] button:has(span:text-is('Corte'))").click()
    starts = panel.locator("ul[aria-label='Horarios libres'] button")
    starts.first.wait_for(timeout=10000)
    label = starts.nth(nth).inner_text().strip()
    starts.nth(nth).click()
    return label

def load_for_existing(colo, day, nth):
    """Carga un turno al cliente de la prueba (ya creado) y devuelve (hora, enlace)."""
    panel = open_load(colo, day)
    panel.locator("label:has-text('Buscar cliente') input").fill(NOMBRE)
    panel.locator(f"ul[aria-label='Clientes encontrados'] button:has-text('{NOMBRE}')").click()
    label = choose_slot(panel, nth)
    panel.locator("button:has-text('Cargar el turno')").click()
    panel.locator("text=Turno cargado").wait_for(timeout=15000)
    href = panel.locator("a[href^='https://wa.me/']").get_attribute("href")
    panel.locator("button:has-text('Listo')").click()
    return label, link_of(wa_text(href))

def open_link(b, url):
    """El enlace en otra sesión (sin cuenta). Devuelve (contexto, página, respuesta)."""
    ctx = b.new_context(viewport={"width": 360, "height": 800}); pg = ctx.new_page()
    resp = pg.goto(url, wait_until="networkidle")
    pg.locator("main:visible article[aria-label='Tu turno'], main:visible :text('Este enlace ya no es válido')").first.wait_for(timeout=15000)
    return ctx, pg, resp

def card(colo, name):
    return main_(colo).locator(f"article:has(h3:has-text('{name}'))")

def clientes(colo):
    colo.goto(B + "/colo/clientes", wait_until="networkidle")
    # La tarjeta puede estar en otra tanda de 50.
    for _ in range(5):
        more = main_(colo).locator("button:has-text('Ver más')")
        if not more.count(): break
        more.click(); colo.wait_for_timeout(1500)

def free_labels(pg):
    return [x.strip() for x in main_(pg).locator("button[aria-label$='elegir este horario']").all_inner_texts()]

with sync_playwright() as p:
    b = p.chromium.launch()
    day = target_day(5)
    ctxc, colo = login(b, "Colo (barbero)")

    # RF-1 a RF-5: Colo carga un turno a un cliente nuevo.
    panel = open_load(colo, day)
    # Sin red: buscar no es "no encontramos a nadie" y la pantalla no se rompe.
    ctxc.set_offline(True)
    panel.locator("label:has-text('Buscar cliente') input").fill(NOMBRE)
    panel.locator("text=No hay conexión").first.wait_for(timeout=10000)
    ok("No encontramos a nadie" not in panel.inner_text(), "sin red: buscar avisa que no hay conexión (no dice 'no encontramos a nadie')")
    ctxc.set_offline(False)
    panel.locator("label:has-text('Buscar cliente') input").fill("")
    panel.locator("label:has-text('Buscar cliente') input").fill(NOMBRE)
    panel.locator("text=No encontramos a nadie con eso.").wait_for(timeout=10000)
    ok(True, "RF-2: busca por nombre (no existe todavía)")
    panel.locator("button:has-text('Cliente nuevo')").click()
    ok(panel.locator("label:has-text('Nombre y apellido') input").input_value() == NOMBRE, "RF-3: lo escrito en el buscador pasa a ser el nombre")
    panel.locator("input[type=tel]").fill(CELULAR)
    panel.locator("button:has-text('Guardar cliente')").click()
    panel.locator("ul[aria-label=Servicios]").wait_for(timeout=10000)
    ok("Sin cuenta" in panel.inner_text(), "RF-3: el cliente nuevo queda sin cuenta")
    slot = choose_slot(panel, 2)
    # Al elegir el horario, el resumen y el botón quedan a la vista (con la grilla larga estaban más abajo, tapados por la barra).
    colo.wait_for_timeout(500)
    ok(panel.locator("button:has-text('Cargar el turno')").evaluate(
        "b => { const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.top >= 0 && r.bottom <= innerHeight && b.contains(e); }"),
       "RF-5: al elegir el horario, 'Cargar el turno' queda a la vista (no tapado por la barra de abajo)")
    colo.screenshot(path=f"{SHOTS}/manuales-cargar.png", full_page=True)
    panel.locator("button:has-text('Cargar el turno')").click()
    panel.locator("text=Turno cargado").wait_for(timeout=15000)
    href = panel.locator("a[href^='https://wa.me/']").get_attribute("href")
    text = wa_text(href)
    link = link_of(text)
    ok(href.startswith("https://wa.me/54911" + DIGITOS), "RF-8: WhatsApp al celular del cliente")
    ok("Te anoté el turno con Colo: Corte" in text and slot in text and re.search(r"Precio: \$\s?18\.000", text) and link is not None, "RF-8: mensaje con servicio, día, hora, precio y enlace")
    ok(link is not None and link.startswith(B + "/t#"), "RNF-1: el token va después de # (no llega al servidor)")
    colo.screenshot(path=f"{SHOTS}/manuales-cargado.png", full_page=True)
    panel.locator("button:has-text('Listo')").click()

    # RF-9 y pendiente de T7: la tarjeta de la agenda.
    item = main_(colo).locator(f"li:has(p:has-text('{NOMBRE}'))").first
    item.wait_for(timeout=10000)
    t = item.inner_text()
    ok("Cargado por Colo" in t and "Sin cuenta" in t and "Invitado" not in t, "RF-9: la tarjeta dice 'Cargado por Colo' y 'Sin cuenta'")
    item.locator("button:has-text('Enviar por WhatsApp')").click()
    again = item.locator("a:has-text('Abrir WhatsApp')")
    again.wait_for(timeout=10000)
    ok(link_of(wa_text(again.get_attribute("href"))) == link, "RF-9: volver a mandar arma el mismo enlace")

    # RF-4 (caso 1) y RF-7 (caso 11): el mismo celular no crea otro cliente; con un turno, no se carga otro.
    panel = open_load(colo, day)
    panel.locator("button:has-text('Cliente nuevo')").click()
    panel.locator("label:has-text('Nombre y apellido') input").fill("Otro Nombre")
    panel.locator("input[type=tel]").fill(CELULAR)
    panel.locator("button:has-text('Guardar cliente')").click()
    panel.locator("text=Ese celular ya es de:").wait_for(timeout=10000)
    ok(NOMBRE in panel.inner_text(), "RF-4: con un celular ya cargado, ofrece el cliente que existe")
    panel.locator("button:has-text('Elegir a')").click()
    choose_slot(panel, 0)
    panel.locator("button:has-text('Cargar el turno')").click()
    panel.locator("text=ya tiene un turno").wait_for(timeout=10000)
    ok(panel.locator("button:has-text('Mover')").count() >= 1, "RF-7: no carga otro y muestra el que tiene, para moverlo o cancelarlo")
    panel.locator("button:has-text('Cerrar')").first.click()

    # RF-11 a RF-14, RNF-1, RNF-2: el enlace en otra sesión.
    ctxl, lp, resp = open_link(b, link)
    h = resp.headers
    ok("noindex" in h.get("x-robots-tag", "") and h.get("referrer-policy") == "no-referrer", "RNF-1: /t no se indexa y no manda Referer")
    t = main_(lp).inner_text()
    ok("Hola, Manual" in t and "Reservado" in t and "Corte" in t and slot in t, "RF-11: día, hora, servicio, estado y nombre de pila")
    ok(DIGITOS[4:] not in t and SUFIJO not in t, "RF-11, RNF-2: ni el celular ni el apellido")
    ok(main_(lp).locator("a:has-text('Creá tu cuenta con Google')").get_attribute("href") == "/auth/google", "RF-17 (spec 011, RF-11): la invitación a crear la cuenta lleva al ingreso con Google")
    lp.screenshot(path=f"{SHOTS}/manuales-enlace.png", full_page=True)
    main_(lp).locator("button:has-text('Cambiar horario')").click()
    main_(lp).locator("h1:text-is('Elegí el horario nuevo')").wait_for()
    labels = free_labels(lp)
    ok(slot not in labels and len(labels) > 0, f"pendiente T8: el horario actual ({slot}) no se ofrece para cambiar")
    new_slot = labels[0]
    main_(lp).locator("button[aria-label$='elegir este horario']").first.click()
    main_(lp).locator("aside button:has-text('Cambiar horario')").click()
    main_(lp).locator("text=Listo: tu turno pasó").wait_for(timeout=15000)
    lp.reload(wait_until="networkidle"); main_(lp).locator("article[aria-label='Tu turno']").wait_for(timeout=15000)
    ok(new_slot in main_(lp).inner_text(), "RF-12: reprogramar conserva el mismo enlace")
    main_(lp).locator("button:has-text('Cancelar turno')").click()
    main_(lp).locator("button:has-text('Sí, cancelar')").click()
    main_(lp).locator("text=Cancelaste tu turno").wait_for(timeout=15000)
    lp.reload(wait_until="networkidle")
    main_(lp).locator("text=Este enlace ya no es válido").wait_for(timeout=15000)
    t = main_(lp).inner_text()
    ok("Hola, Manual" not in t and "Corte" not in t, "RF-14, caso 3: cancelado, ya no es válido y sin datos")
    ctxl.close()
    ctxl, lp, _ = open_link(b, B + "/t#" + "x" * 43)
    ok("Este enlace ya no es válido" in main_(lp).inner_text(), "RF-14, caso 5: un token inventado da la misma página")
    ctxl.close()

    # RF-19, RF-20, RF-22 (caso 13): Colo carga otro turno y vincula al cliente con "Cliente de prueba 1".
    slot2, link2 = load_for_existing(colo, day, 4)
    ctx1, c1 = login(b, "Cliente de prueba 1")
    c1.goto(B + "/perfil", wait_until="networkidle")
    cuenta = re.sub(r" \(demo\)$", "", main_(c1).locator("input[name=name]").first.input_value()) + " (demo)"
    clientes(colo)
    c = card(colo, NOMBRE)
    ok("Sin cuenta" in c.inner_text(), "pendiente T7: en Clientes también dice 'Sin cuenta'")
    c.locator("button:has-text('Vincular con una cuenta')").click()
    c.locator("label:has-text('Buscar la cuenta') input").fill(cuenta.replace(" (demo)", ""))
    results = c.locator("ul[aria-label='Cuentas encontradas']")
    results.wait_for(timeout=10000)
    ok("Sin cuenta" not in results.inner_text(), "RF-19: para vincular solo ofrece cuentas y personas a cargo")
    results.locator(f"button:has-text('{cuenta}'):has-text('Cuenta')").first.click()
    ok("¿Vincular a" in c.inner_text(), "RF-19: pide confirmar y explica qué pasa")
    colo.screenshot(path=f"{SHOTS}/manuales-vincular.png", full_page=True)
    c.locator("button:has-text('Sí, vincular')").click()
    c.wait_for(state="detached", timeout=15000)
    holder = main_(colo).locator(f"article:has(h3:has-text('{cuenta}'))").first
    ok(NOMBRE in holder.inner_text() and "Vinculados a esta cuenta" in holder.inner_text(), "RF-20: el cliente pasa a la cuenta (no aparece aparte)")
    colo.screenshot(path=f"{SHOTS}/manuales-vinculado.png", full_page=True)
    ctxl, lp, _ = open_link(b, link2)
    ok("Este enlace ya no es válido" in main_(lp).inner_text(), "RF-14, RF-22: vinculado, el enlace deja de servir")
    ctxl.close()
    c1.goto(B + "/turnos", wait_until="networkidle")
    ok(slot2 in main_(c1).inner_text(), "RF-20, RF-22: el turno se ve en la app de la cuenta")

    # RF-22b (caso 14): desvincular devuelve el turno con un enlace nuevo.
    holder.locator(f"button[aria-label='Desvincular a {NOMBRE} (demo)']").click()
    holder.locator("button:has-text('Sí, desvincular')").click()
    card(colo, NOMBRE).wait_for(timeout=15000)
    ok("Sin cuenta" in card(colo, NOMBRE).inner_text(), "RF-22b: vuelve a ser un cliente sin cuenta")
    c1.goto(B + "/turnos", wait_until="networkidle")
    ok(slot2 not in main_(c1).inner_text(), "RF-22b: la cuenta ya no tiene el turno")
    colo.goto(f"{B}/colo?dia={day.isoformat()}", wait_until="networkidle")
    item = main_(colo).locator(f"li:has(p:has-text('{NOMBRE}'))").first
    item.locator("button:has-text('Enviar por WhatsApp')").click()
    again = item.locator("a:has-text('Abrir WhatsApp')"); again.wait_for(timeout=10000)
    link3 = link_of(wa_text(again.get_attribute("href")))
    ok(link3 and link3 != link2, "RF-22b: enlace nuevo")
    ctxl, lp, _ = open_link(b, link2)
    ok("Este enlace ya no es válido" in main_(lp).inner_text(), "RF-22b: el enlace viejo no vuelve")
    ctxl.close()
    ctxl, lp, _ = open_link(b, link3)
    ok(slot2 in main_(lp).inner_text(), "RF-22b: el enlace nuevo sirve")
    main_(lp).locator("button:has-text('Cancelar turno')").click()
    main_(lp).locator("button:has-text('Sí, cancelar')").click()
    main_(lp).locator("text=Cancelaste tu turno").wait_for(timeout=15000)
    ctxl.close()

    # Pendiente de T8 en Reservar (?cambiar=): el horario actual no se ofrece.
    cancel_all(c1)
    c1.goto(B + "/reservar", wait_until="networkidle")
    m = main_(c1)
    if m.locator("[role=radiogroup] [role=radio]:has-text('Para mí')").count():  # con personas a cargo (spec 004b)
        m.locator("[role=radiogroup] [role=radio]:has-text('Para mí')").click()
    for _ in range(3):
        btn = m.locator(f"button[aria-label^='{day_label(day)},']")
        if btn.count(): break
        m.locator("button[aria-label='Semana siguiente']").click()
    btn.click()
    starts = m.locator("button[aria-label$='elegir este horario']")
    own = starts.nth(1).inner_text().strip(); starts.nth(1).click()
    if m.locator("aside input[name=phone]").count():  # base recién creada: la cuenta todavía no cargó celular
        m.locator("aside input[name=phone]").fill("11 5555-0101")
    m.locator("aside button:has-text('Reservar')").click()
    c1.wait_for_url("**/turnos*", timeout=15000)
    main_(c1).locator("a:has-text('Cambiar horario')").first.click(); c1.wait_for_url("**/reservar?cambiar=*")
    main_(c1).locator("button[aria-label$='elegir este horario']").first.wait_for(timeout=10000)
    labels = free_labels(c1)
    ok(own not in labels and len(labels) > 0, f"pendiente T8: en Reservar, el horario actual ({own}) no se ofrece para cambiar")
    cancel_all(c1)

    # RF-18 (caso 7), solo local: "Cliente de prueba 2" carga el celular del cliente sin cuenta; queda pendiente hasta que Colo decide.
    if LOCAL:
        ctx2, c2 = login(b, "Cliente de prueba 2")
        c2.goto(B + "/perfil", wait_until="networkidle")
        phone_in = main_(c2).locator("input[name=phone]").first
        before = phone_in.input_value() or "11 5555-0202"
        def save_phone(value):
            c2.goto(B + "/perfil", wait_until="networkidle")
            main_(c2).locator("input[name=phone]").first.fill(value)
            main_(c2).locator("button[type=submit]:has-text('Guardar')").first.click()
            c2.wait_for_timeout(2500)
        save_phone(CELULAR)
        clientes(colo)
        pend = main_(colo).locator("section[aria-label='Vinculaciones por aprobar']")
        ok(pend.count() == 1 and "usa el celular de" in pend.inner_text() and NOMBRE in pend.inner_text(), "RF-18 (2026-12-25): Colo ve la cuenta que espera su decisión")
        ok(card(colo, NOMBRE).count() == 0, "RF-18: pendiente, el cliente sin cuenta no está en la lista (todavía no se unió)")
        colo.screenshot(path=f"{SHOTS}/manuales-pendiente.png", full_page=True)
        # Rechazar: a la cuenta se le saca el celular y el cliente vuelve a la lista.
        pend.locator("button:has-text('No es la misma')").click()
        pend.locator("button:has-text('Sí, rechazar')").click()
        card(colo, NOMBRE).wait_for(timeout=15000)
        ok(main_(colo).locator("section[aria-label='Vinculaciones por aprobar']").count() == 0, "RF-18: al rechazar, el aviso se va y el cliente vuelve a la lista")
        # La cuenta tiene que cargar otro celular: vuelve a cargar el mismo y esta vez Colo aprueba.
        save_phone(CELULAR)
        clientes(colo)
        pend = main_(colo).locator("section[aria-label='Vinculaciones por aprobar']")
        pend.locator("button:has-text('Sí, es la misma')").click()
        pend.locator("button:has-text('Sí, aprobar')").click()
        pend.wait_for(state="detached", timeout=15000)
        ok(card(colo, NOMBRE).count() == 0, "RF-18: al aprobar, el cliente sin cuenta pasó a la cuenta")
        # Aprobada: se desvincula desde la tarjeta del titular (con el mismo celular, la cuenta tiene que cambiarlo primero).
        vinc = main_(colo).locator("button[aria-label^='Desvincular a']").first
        vinc.click()
        main_(colo).locator("button:has-text('Sí, desvincular')").click()
        main_(colo).locator("[role=alert]").first.wait_for(timeout=10000)
        ok("tiene que cambiar su celular primero" in main_(colo).inner_text(), "RF-22b (límite): con el mismo celular en la cuenta no se desvincula, y lo explica")
        save_phone(before)
        clientes(colo)
        main_(colo).locator("button[aria-label^='Desvincular a']").first.click()
        main_(colo).locator("button:has-text('Sí, desvincular')").click()
        card(colo, NOMBRE).wait_for(timeout=15000)
        ok(True, "RF-22b: cambiado el celular, se desvincula desde la tarjeta del titular y el cliente vuelve")
        ctx2.close()

    ctx1.close(); ctxc.close()
    b.close()

print("FALLARON:", fails) if fails else print("todo en verde")
sys.exit(1 if fails else 0)
