"""Spec 011: ingreso con Google, lo que se puede probar sin Google (RF-4, RF-6, RF-16, RNF-1, RNF-4).
Uso: python3 -I tests/e2e/google.py [URL]. Sin URL usa la app local en :3100.

Google no se puede automatizar: la pantalla de Google, la vuelta con una cuenta real y el rol de Colo se prueban a mano
en producción (T11). Acá: el botón (y su tamaño), el pedido a Google (redirección con la dirección de vuelta de la
propia app, sin hacerle caso a `next`) y la vuelta con códigos inventados o cancelada, que tiene que volver al ingreso
con el aviso y sin ninguna cookie de sesión.

Con Google desactivado en la base local, la redirección de `/auth/google` llega a Supabase y este contesta 400: la app
no puede saberlo antes (eso lo cubre la prueba manual de T11)."""
import sys
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright

B = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100").rstrip("/")
fails = []

def ok(c, m):
    print(("✓ " if c else "✗ ") + m)
    if not c: fails.append(m)

def session_cookies(ctx):
    """Cookies de sesión de Supabase (no cuenta el verificador del código, que no es una sesión)."""
    return [c["name"] for c in ctx.cookies() if "auth-token" in c["name"] and "code-verifier" not in c["name"]]

with sync_playwright() as p:
    b = p.chromium.launch()

    # RF-1, RNF-4: el botón, arriba de "Entrar como invitado", de 52 px o más a 360 px.
    ctx = b.new_context(viewport={"width": 360, "height": 800}); pg = ctx.new_page()
    pg.goto(B + "/", wait_until="networkidle")
    btn = pg.locator("a:has-text('Entrar con Google')")
    ok(btn.count() == 1, "RF-1: hay un solo botón 'Entrar con Google'")
    box = btn.bounding_box()
    ok(box is not None and box["height"] >= 52, f"RNF-4: el botón mide 52 px o más de alto ({box and round(box['height'])} px)")
    ok(box is not None and box["x"] >= 0 and box["x"] + box["width"] <= 360, "RNF-4: entra entero en 360 px")
    ok(btn.get_attribute("href") == "/auth/google", "RF-2: es un enlace a /auth/google (no un formulario)")
    guest = pg.locator("h2:has-text('Entrar como invitado')").bounding_box()
    ok(box is not None and guest is not None and box["y"] < guest["y"], "RF-1: está encima de 'Entrar como invitado'")
    ok(pg.locator("button:has-text('Colo (barbero)')").count() == 1, "RF-1: los botones de cuentas de prueba siguen")
    ok(pg.locator("text=No pudimos entrar con Google").count() == 0, "sin error, no hay aviso")
    ctx.close()

    # RF-2, RF-6, RF-15: el pedido a Google.
    ctx = b.new_context(); api = ctx.request
    r = api.get(B + "/auth/google?next=https://otro.sitio&redirect_to=https://otro.sitio", max_redirects=0)
    loc = r.headers.get("location", "")
    q = parse_qs(urlparse(loc).query)
    ok(r.status == 302 and "/auth/v1/authorize" in loc, f"RF-2: /auth/google redirige al pedido de Supabase ({r.status})")
    ok(q.get("provider") == ["google"], "RF-2: el proveedor es google")
    ok(q.get("redirect_to") == [B + "/auth/callback"], f"RF-6, RF-15: vuelve a la propia dirección, sin hacerle caso a 'next' ({q.get('redirect_to')})")
    ok(q.get("prompt") == ["select_account"] or "select_account" in loc, "caso límite 3: pide elegir la cuenta")
    ok("no-store" in r.headers.get("cache-control", ""), "la redirección no se guarda en cachés")
    cookies = [h["value"] for h in r.headers_array if h["name"].lower() == "set-cookie"]
    ok(any("code-verifier" in c for c in cookies), "RNF-1: viaja la cookie del verificador del código")
    ok(api.post(B + "/auth/google", max_redirects=0).status == 405, "solo GET: el POST no existe")
    ctx.close()

    # RF-4, RF-5, RF-6, RNF-1: la vuelta con códigos inventados, cancelada o con destinos de afuera.
    casos = {
        "código inventado": "/auth/callback?code=inventado",
        "cancelado en Google": "/auth/callback?error=access_denied&error_code=access_denied&error_description=User+denied",
        "sin código": "/auth/callback",
        "código inventado con next afuera": "/auth/callback?code=inventado&next=https://otro.sitio&redirect=//otro.sitio",
    }
    for nombre, ruta in casos.items():
        ctx = b.new_context(viewport={"width": 360, "height": 800}); pg = ctx.new_page()
        pg.goto(B + ruta, wait_until="networkidle")
        u = urlparse(pg.url)
        ok(f"{u.scheme}://{u.netloc}" == B and u.path == "/" and u.query == "error=google", f"RF-4, RF-6: {nombre} → vuelve al ingreso con el aviso ({pg.url})")
        ok(pg.locator("text=No pudimos entrar con Google").count() > 0 and pg.locator("text=Probá de nuevo").count() > 0, f"RF-4: {nombre} → se ve 'No pudimos entrar con Google. Probá de nuevo'")
        ok(session_cookies(ctx) == [], f"RNF-1: {nombre} → ninguna cookie de sesión ({session_cookies(ctx)})")
        ok(pg.locator("button:has-text('Colo (barbero)')").count() == 1, f"RF-16: {nombre} → el resto del ingreso sigue andando")
        ctx.close()

    # RF-5, RNF-5: nadie queda con sesión por tocar la vuelta, y la CSP de la página de vuelta no cambió.
    ctx = b.new_context(); api = ctx.request
    r = api.get(B + "/auth/callback?code=inventado", max_redirects=0)
    ok(r.status == 302 and r.headers.get("location") == "/?error=google", "la vuelta falla con una redirección corta, sin pasar por ninguna otra pantalla")
    ok(not any(h["name"].lower() == "set-cookie" and "auth-token=" in h["value"] and "Max-Age=0" not in h["value"] for h in r.headers_array), "RNF-1: la respuesta no pone una sesión")
    csp = api.get(B + "/").headers.get("content-security-policy", "")
    ok("google" not in csp.lower() and "form-action 'self'" in csp, "RNF-5: la CSP del ingreso no suma ningún sitio de Google")
    ctx.close()
    b.close()

print("FALLARON:", fails) if fails else print("todo en verde")
sys.exit(1 if fails else 0)
