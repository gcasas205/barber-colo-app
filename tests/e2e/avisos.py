"""Pruebas de punta a punta de la spec 006 (app instalable y avisos). Uso: python3 -I tests/e2e/avisos.py [URL]
Sin URL usa la app local en :3100, levantada con las claves de push (VAPID_*, ACTION_TOKEN_SECRET) y CRON_SECRET
(exportá también CRON_SECRET acá para probar el reloj). Usa "Cliente de prueba 1" y "Colo (barbero)" y deja todo
cancelado. No depende de lo que corrió antes: toma el nombre actual del cliente de su perfil (otros scripts lo renombran)
y, antes de reservar, deja a Colo sin avisos sin leer (la ventana de la campana solo marca los últimos 8). Si Chromium
sin pantalla no logra suscribirse al servicio de push (depende de la red), esa parte se informa y queda para la prueba
en celulares reales (T10)."""
import json, os, sys, urllib.request, urllib.error
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

B = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100").rstrip("/")
LOCAL = "localhost" in B or "127.0.0.1" in B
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

def login(b, account, scheme="light"):
    ctx = b.new_context(viewport={"width": 360, "height": 800}, color_scheme=scheme)
    ctx.grant_permissions(["notifications"], origin=B)
    pg = ctx.new_page()
    errors = []
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "Content Security Policy" in m.text else None)
    pg.goto(B + "/", wait_until="networkidle")
    pg.click(f"button:has-text('{account}')")
    pg.wait_for_url(lambda u: "/turnos" in u or "/colo" in u, timeout=15000); pg.wait_for_load_state("networkidle")
    return ctx, pg, errors

def main_(pg): return pg.locator("main:visible")
def bell(pg): return pg.locator("header:visible button[aria-haspopup='dialog']")
def ventana(pg): return pg.locator("[role=dialog][aria-labelledby]:visible")

def drain_colo(colo):
    """Estado de partida conocido: Colo sin avisos sin leer. La ventana de la campana muestra y marca solo los últimos 8
    (spec 006, RF-15), así que con más acumulados por otros scripts no alcanza: la bandeja completa (/avisos) marca los que
    muestra (hasta 100) al abrirse. Mide lo mismo que antes, pero sin suponer que la base está recién creada."""
    for _ in range(3):
        colo.goto(B + "/avisos", wait_until="networkidle"); colo.wait_for_timeout(1500)
        colo.goto(B + "/colo", wait_until="networkidle")
        if bell(colo).get_attribute("aria-label") == "Avisos": return True
    return False

def cancel_all(pg):
    pg.goto(B + "/turnos", wait_until="networkidle")
    for _ in range(6):
        m = main_(pg)
        if not m.locator("button:has-text('Cancelar turno')").count(): return
        m.locator("button:has-text('Cancelar turno')").first.click()
        m.locator("button:has-text('Sí, cancelar')").click()
        m.locator("text=Cancelaste").wait_for(timeout=10000)
        pg.goto(B + "/turnos", wait_until="networkidle")

def pick(pg, d):
    m = main_(pg)
    for _ in range(3):
        btn = m.locator(f"button[aria-label^='{day_label(d)},']")
        if btn.count(): break
        m.locator("button[aria-label='Semana siguiente']").click()
    btn.click()
    starts = m.locator("button[aria-label$='elegir este horario']")
    label = starts.first.inner_text().strip()
    starts.first.click()
    m.locator(f"aside:has-text('{label}')").wait_for()
    return label

def tick(secret):
    req = urllib.request.Request(B + "/api/cron/tick", method="POST", headers={"x-cron-secret": secret} if secret else {})
    try:
        with urllib.request.urlopen(req, timeout=15) as r: return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e: return e.code, None

with sync_playwright() as p:
    # El Chromium sin pantalla "clásico" niega siempre el permiso de notificaciones: el nuevo (channel) no.
    b = p.chromium.launch(channel="chromium")
    day = target_day(3)

    # RF-1: instalable (manifest y service worker), sin errores de CSP (RNF-4).
    ctx, pg, csp_errors = login(b, "Cliente de prueba 1")
    cancel_all(pg)
    ok(pg.evaluate("navigator.serviceWorker.ready.then(r => !!r.active)"), "RF-1: el service worker queda activo (worker-src)")
    ok(pg.evaluate("document.querySelector('link[rel=manifest]')?.getAttribute('href')") == "/manifest.webmanifest", "RF-1: la pantalla enlaza el manifest")
    cdp = ctx.new_cdp_session(pg)
    # "in-incognito": los contextos de Playwright son de incógnito; cualquier otro error es del manifest o del SW.
    install = [e["errorId"] for e in cdp.send("Page.getInstallabilityErrors")["installabilityErrors"] if e["errorId"] != "in-incognito"]
    ok(install == [], f"RF-1: Chrome no marca errores de instalación {install}")

    # RF-4 a RF-6, RF-9: la tarjeta en Mi perfil; el permiso se pide recién al tocar.
    pg.goto(B + "/perfil", wait_until="networkidle")
    if main_(pg).locator("text=Todavía no cargaste").count():  # base local recién creada
        main_(pg).locator("input[name=phone]").fill("11 5555-0101")
        main_(pg).locator("button[type=submit]").first.click(); pg.wait_for_url("**/turnos*")
        pg.goto(B + "/perfil", wait_until="networkidle")
    # El nombre no es fijo: turnos.py, login.py y otros lo cambian (carga nombre y celular) y la agenda de Colo muestra el actual.
    cliente = main_(pg).locator("input[name=name]").input_value().strip()
    card = main_(pg).locator("[aria-label='Avisos en el celular']")
    card.wait_for(timeout=8000)
    if card.locator("button:has-text('Desactivar')").count():  # de una corrida anterior
        card.locator("button:has-text('Desactivar')").click(); card.locator("text=Desactivaste").wait_for(timeout=8000)
    ok(card.locator("button:has-text('Activar avisos')").count() == 1, "RF-5: Mi perfil ofrece 'Activar avisos'")
    pg.screenshot(path=f"{SHOTS}/avisos-perfil-claro.png", full_page=True)
    card.locator("button:has-text('Activar avisos')").click()
    card.locator("text=/Avisos activados en este celular|No se pudieron activar/").wait_for(timeout=20000)
    push_ok = card.locator("text=Avisos activados en este celular").count() == 1
    if push_ok:
        ok(True, "RF-6: avisos activados en este celular")
        card.locator("button:has-text('Probar aviso')").click()
        card.locator("text=Te mandamos un aviso de prueba").wait_for(timeout=10000)
        pg.goto(B + "/avisos", wait_until="networkidle")
        ok(main_(pg).locator("text=Así te vamos a avisar de tus turnos.").count() >= 1, "RF-9: 'Probar aviso' queda en la bandeja")
    else:
        print("  (Chromium sin pantalla no pudo suscribirse al servicio de push: RF-6 y RF-9 quedan para T10)")

    # Colo entra antes de que el cliente reserve y parte sin avisos sin leer (ver drain_colo): lo único sin leer es lo de esta corrida.
    ctxc, colo, colo_errors = login(b, "Colo (barbero)", scheme="dark")
    drenado = drain_colo(colo)
    if not drenado: print("  (aviso: Colo tenía más avisos sin leer de los que la bandeja marca de una vez; los chequeos de la campana pueden fallar por eso)")

    # RF-25: el cliente reserva y Colo recibe el aviso.
    pg.goto(B + "/reservar", wait_until="networkidle")
    if main_(pg).locator("[role=radiogroup] [role=radio]:has-text('Para mí')").count():
        main_(pg).locator("[role=radiogroup] [role=radio]:has-text('Para mí')").click()
    pick(pg, day)
    main_(pg).locator("aside button:has-text('Reservar')").click()
    pg.wait_for_url("**/turnos*", timeout=15000); main_(pg).locator("[role=status]").wait_for(timeout=10000)
    href = main_(pg).locator("a[href^='/reservar?cambiar=']").first.get_attribute("href")
    turno_id = href.split("=", 1)[1]
    ok(main_(pg).locator("[aria-label='Avisos en el celular']").count() == (0 if push_ok else 1), "RF-5: Inicio con turno ofrece activar (si no están activos)")

    colo.goto(B + "/colo", wait_until="networkidle")  # Colo ya estaba adentro: vuelve a pedir la pantalla para ver el aviso nuevo
    label = bell(colo).get_attribute("aria-label")
    ok(label.startswith("Avisos, ") and label.endswith("sin leer"), f"RF-14: la campana de Colo cuenta los no leídos ({label})")
    colo.goto(B + f"/colo?dia={day.isoformat()}", wait_until="networkidle")
    mark = "Recibe avisos" if push_ok else "Sin avisos"
    ok(main_(colo).locator("li").filter(has_text=cliente).locator(f"text={mark}").count() >= 1, f"RF-36: la agenda marca '{mark}'")
    colo.screenshot(path=f"{SHOTS}/avisos-agenda-oscuro.png", full_page=True)
    # RF-15: abrir y cerrar enseguida, antes de que lleguen los avisos, no deja leído lo que no se vio.
    # Se retienen los pedidos de acciones del servidor hasta después de cerrar, para que la respuesta llegue tarde.
    held = []; holding = {"on": True}
    def hold(route):
        if holding["on"] and route.request.method == "POST" and route.request.headers.get("next-action"): held.append(route)
        else: route.continue_()
    colo.route("**/*", hold)
    bell(colo).click(); colo.wait_for_timeout(300); bell(colo).click(); colo.wait_for_timeout(300)
    ok(len(held) >= 1, "RF-15: la ventana pidió los avisos (retenido para probar la respuesta tardía)")
    holding["on"] = False
    for r in held: r.continue_()
    colo.wait_for_timeout(1800)
    colo.unroute("**/*", hold)
    label2 = bell(colo).get_attribute("aria-label")
    ok(label2 == label, f"RF-15: abrir y cerrar enseguida no marca leídos ({label2})")

    # RF-14, RF-15: la campana abre una ventana flotante (pedido del 2026-12-25): no cambia de pantalla.
    url_antes = colo.url
    bell(colo).click(); v = ventana(colo); v.wait_for(timeout=8000)
    ok(colo.url == url_antes, "campana: abre una ventana, no cambia de pantalla")
    ok(bell(colo).get_attribute("aria-expanded") == "true", "campana: dice que está abierta (aria-expanded)")
    v.locator("li").first.wait_for(timeout=8000)
    ok(v.locator("text=Nuevo turno").count() >= 1 and v.locator("text=/reservó/").count() >= 1, "RF-14, RF-25: Colo ve 'Nuevo turno' en la ventana")
    ok(v.locator("text=Sin leer").count() >= 1, "RF-14: los nuevos se ven sin leer")
    box = v.bounding_box(); vw = colo.viewport_size["width"]
    ok(box is not None and box["x"] >= 0 and box["x"] + box["width"] <= vw, f"campana: la ventana entra en la pantalla de {vw}px ({box})")
    colo.screenshot(path=f"{SHOTS}/avisos-colo-oscuro.png")
    colo.wait_for_timeout(1500)  # marcar leídos + actualizar la cuenta (wait_for_function lo bloquea la CSP)
    ok(bell(colo).get_attribute("aria-label") == "Avisos", "RF-15: al abrir la ventana quedan leídos")
    colo.keyboard.press("Escape")
    ok(ventana(colo).count() == 0, "campana: Esc cierra la ventana")
    ok(colo.evaluate("document.activeElement?.getAttribute('aria-haspopup') === 'dialog'") is True, "campana: el foco vuelve al botón")
    bell(colo).click(); ventana(colo).wait_for()
    colo.mouse.click(5, 400)
    ok(ventana(colo).count() == 0, "campana: tocar afuera cierra la ventana")
    bell(colo).click(); ventana(colo).wait_for()
    ventana(colo).locator("button[aria-label='Cerrar los avisos']").click()
    ok(ventana(colo).count() == 0, "campana: la X cierra la ventana")
    # Celular en horizontal: la barra inferior no tapa el final de la ventana.
    colo.set_viewport_size({"width": 667, "height": 375})
    bell(colo).click(); ventana(colo).wait_for(); colo.wait_for_timeout(300)
    rects = colo.evaluate("""() => {
      const v = document.querySelector('[role=dialog][aria-labelledby]').getBoundingClientRect();
      const bar = [...document.querySelectorAll('div.sticky.bottom-0')].map(e => e.getBoundingClientRect()).filter(r => r.height > 0)[0];
      return { vBottom: v.bottom, barTop: bar ? bar.top : null };
    }""")
    ok(rects["barTop"] is not None and rects["vBottom"] <= rects["barTop"] + 1, f"campana: en horizontal la ventana no pasa de la barra inferior ({rects})")
    colo.screenshot(path=f"{SHOTS}/avisos-colo-horizontal.png")
    ventana(colo).locator("a:has-text('Ver todos los avisos')").scroll_into_view_if_needed()
    ok(ventana(colo).locator("a:has-text('Ver todos los avisos')").is_visible(), "campana: en horizontal se llega a 'Ver todos los avisos'")
    colo.keyboard.press("Escape")
    colo.set_viewport_size({"width": 360, "height": 800})
    bell(colo).click(); ventana(colo).wait_for()
    ventana(colo).locator("a:has-text('Ver todos los avisos')").click(); colo.wait_for_url("**/avisos"); colo.wait_for_load_state("networkidle")
    ok(ventana(colo).count() == 0, "campana: 'Ver todos los avisos' cierra la ventana y abre la bandeja")
    m = main_(colo)
    ok(m.locator("text=Nuevo turno").count() >= 1, "RF-14: la bandeja completa sigue estando en Avisos")
    colo.goto(B + "/colo", wait_until="networkidle")

    # RF-38, casos 8 y 10: "Cancelar turno" desde la notificación abre la cancelación; no cancela sola.
    pg.goto(B + f"/turnos?cancelar={turno_id}", wait_until="networkidle")
    m = main_(pg)
    ok(m.locator("button:has-text('Sí, cancelar')").count() == 1, "RF-38: /turnos?cancelar= abre la confirmación del turno")
    ok(m.locator("article[aria-label='Tu próximo turno']").count() == 1 and m.locator("text=Cancelaste").count() == 0, "RF-38: el turno sigue reservado hasta confirmar")
    pg.goto(B + "/turnos?cancelar=00000000-0000-0000-0000-000000000000", wait_until="networkidle")
    ok(main_(pg).locator("button:has-text('Sí, cancelar')").count() == 0, "caso 10: un turno ajeno no abre nada")
    pg.goto(B + f"/turnos?cancelar={turno_id}", wait_until="networkidle")
    main_(pg).locator("button:has-text('Sí, cancelar')").click()
    main_(pg).locator("text=Cancelaste").wait_for(timeout=10000)
    colo.goto(B + "/avisos", wait_until="networkidle")
    ok(main_(colo).locator("text=Turno cancelado").count() >= 1, "RF-26: Colo ve 'Turno cancelado'")

    # RF-46: el reloj.
    status, _ = tick(None)
    ok(status == 401, "RF-46: el reloj sin secreto responde 401")
    secret = os.environ.get("CRON_SECRET")
    if secret:
        status, body = tick(secret)
        ok(status == 200 and "deliverPending" in (body or {}), f"RF-46: con el secreto corre los pasos ({body})")

    # RF-11: al salir, este navegador deja de recibir avisos.
    pg.goto(B + "/perfil", wait_until="networkidle")
    main_(pg).locator("button:has-text('Salir')").click(); pg.wait_for_url(B + "/", timeout=15000)
    ok(pg.evaluate("navigator.serviceWorker.ready.then(r => r.pushManager.getSubscription()).then(s => s === null)"), "RF-11: al salir se borra la suscripción del navegador")

    ok(not csp_errors and not colo_errors, "RNF-4: sin errores de CSP")
    b.close()

print(f"\n{'OK' if not fails else f'{len(fails)} fallas'}")
sys.exit(1 if fails else 0)
