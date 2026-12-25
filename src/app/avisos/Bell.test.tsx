import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AvisoView } from "./aviso-view";

vi.mock("./actions", () => ({}));
const { AvisosPanel, BellView, bellLabel } = await import("./Bell");

const NOW = new Date("2026-12-15T10:00:00-03:00").getTime();
const aviso = (over: Partial<AvisoView> = {}): AvisoView => ({
  id: "1",
  title: "Nuevo turno",
  body: "Ana reservó Corte para hoy a las 16:00.",
  url: "/colo?dia=2026-12-15",
  createdAt: NOW - 5 * 60_000,
  unread: true,
  state: null,
  ...over,
});
const panel = (over: Partial<Parameters<typeof AvisosPanel>[0]> = {}) =>
  renderToStaticMarkup(<AvisosPanel id="t" state="ready" items={[aviso()]} now={NOW} onClose={() => undefined} onRetry={() => undefined} {...over} />);

describe("campana de avisos (spec 006, RF-14)", () => {
  it("sin no leídos: un botón que abre la ventana (no un enlace a otra pantalla), sin número", () => {
    const html = renderToStaticMarkup(<BellView count={0} />);
    expect(html).toMatch(/^<button /);
    expect(html).not.toContain("href=");
    expect(html).toContain('aria-label="Avisos"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("data-count");
  });

  it("con no leídos: el número (y lo dice en palabras)", () => {
    const html = renderToStaticMarkup(<BellView count={3} />);
    expect(html).toContain('aria-label="Avisos, 3 sin leer"');
    expect(html).toMatch(/data-count[^>]*>3</);
  });

  it("desde 10: '9+'", () => {
    const html = renderToStaticMarkup(<BellView count={12} />);
    expect(html).toMatch(/data-count[^>]*>9\+</);
    expect(html).toContain('aria-label="Avisos, 12 sin leer"');
  });

  it("abierta: lo dice y apunta a su ventana; cerrada no apunta a nada", () => {
    const open = renderToStaticMarkup(<BellView count={0} open controls="ventana" />);
    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain('aria-controls="ventana"');
    expect(renderToStaticMarkup(<BellView count={0} controls="ventana" />)).not.toContain("aria-controls");
  });

  it("la etiqueta en palabras", () => {
    expect(bellLabel(0)).toBe("Avisos");
    expect(bellLabel(1)).toBe("Avisos, 1 sin leer");
  });
});

describe("ventana de la campana", () => {
  it("lista los avisos con su texto y la hora, y cada uno lleva a donde corresponde", () => {
    const html = panel();
    expect(html).toContain("Nuevo turno");
    expect(html).toContain("Ana reservó Corte para hoy a las 16:00.");
    expect(html).toContain("hace 5 min");
    expect(html).toContain('href="/colo?dia=2026-12-15"');
    expect(html).toContain("Sin leer");
  });

  it("'Ver todos los avisos' lleva a la bandeja", () => {
    expect(panel()).toMatch(/href="\/avisos"[^>]*>Ver todos los avisos</);
  });

  it("los marcados no llegaron o vencieron se ven en palabras", () => {
    const html = panel({ items: [aviso({ unread: false, state: "undelivered" }), aviso({ id: "2", unread: false, state: "expired" })] });
    expect(html).toContain("No llegó al celular");
    expect(html).toContain("Vencido");
    expect(html).not.toContain("Sin leer");
  });

  it("sin avisos: lo dice, y 'Ver todos los avisos' sigue estando (es el camino a la bandeja)", () => {
    const html = panel({ items: [] });
    expect(html).toContain("No tenés avisos.");
    expect(html).toContain("Ver todos los avisos");
  });

  it("buscando y con error (con 'Reintentar'), sin lista, y siempre con el camino a la bandeja", () => {
    const loading = panel({ state: "loading", items: [] });
    expect(loading).toContain("Buscando avisos…");
    expect(loading).toContain('role="status"');
    expect(loading).toContain("Ver todos los avisos");
    const failed = panel({ state: "failed", items: [] });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("No pudimos traer los avisos.");
    expect(failed).toContain("Reintentar");
    expect(failed).toContain("Ver todos los avisos");
    expect(failed).not.toContain("<ul");
  });

  it("tiene su botón de cerrar con nombre", () => {
    expect(panel()).toContain('aria-label="Cerrar los avisos"');
  });
});
