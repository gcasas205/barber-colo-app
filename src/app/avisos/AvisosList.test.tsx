import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({ markReadAction: vi.fn() }));
const { AvisosError, AvisosList, timeAgo } = await import("./AvisosList");

const NOW = new Date("2026-12-15T10:00:00-03:00").getTime();
const MIN = 60_000;
const item = (over: Partial<Parameters<typeof AvisosList>[0]["items"][number]> = {}) => ({
  id: "1",
  title: "Nuevo turno",
  body: "Ana reservó Corte para hoy a las 16:00.",
  url: "/colo?dia=2026-12-15",
  createdAt: NOW - 5 * MIN,
  unread: true,
  state: null,
  ...over,
});

describe("timeAgo (hora local)", () => {
  it("recién, minutos, horas y después el día y la hora en Buenos Aires", () => {
    expect(timeAgo(NOW - 20_000, NOW)).toBe("recién");
    expect(timeAgo(NOW - 5 * MIN, NOW)).toBe("hace 5 min");
    expect(timeAgo(NOW - 3 * 60 * MIN, NOW)).toBe("hace 3 h");
    expect(timeAgo(new Date("2026-12-13T23:30:00-03:00").getTime(), NOW)).toBe("dom 13 · 23:30");
  });
});

describe("pantalla Avisos (spec 006, RF-14, RF-15, RF-17)", () => {
  it("vacío: lo dice", () => {
    expect(renderToStaticMarkup(<AvisosList items={[]} now={NOW} />)).toContain("No tenés avisos");
  });

  it("cada aviso con título, texto, hace cuánto y enlace a su pantalla; los no leídos marcados", () => {
    const html = renderToStaticMarkup(<AvisosList items={[item()]} now={NOW} />);
    expect(html).toContain("Nuevo turno");
    expect(html).toContain("Ana reservó Corte para hoy a las 16:00.");
    expect(html).toContain("hace 5 min");
    expect(html).toContain('href="/colo?dia=2026-12-15"');
    expect(html).toContain("Sin leer");
  });

  it("pulido C7: lo no leído lleva un punto y la palabra «Sin leer»; sin la barra lateral de color (patrón a evitar)", () => {
    const unread = renderToStaticMarkup(<AvisosList items={[item()]} now={NOW} />);
    expect(unread).not.toContain("inset_4px_0_0");
    expect(unread).toMatch(/<span aria-hidden="true" class="[^"]*bg-progreso[^"]*"><\/span>/);
    const read = renderToStaticMarkup(<AvisosList items={[item({ unread: false })]} now={NOW} />);
    expect(read).not.toContain("bg-progreso");
    expect(read).not.toContain("Sin leer");
  });

  it("RF-17: 'No llegó al celular' y 'Vencido', con ícono y palabra", () => {
    const html = renderToStaticMarkup(<AvisosList items={[item({ id: "1", state: "undelivered" }), item({ id: "2", state: "expired", unread: false })]} now={NOW} />);
    expect(html).toContain("No llegó al celular");
    expect(html).toContain("Vencido");
    expect(html.match(/<svg/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it("error: mensaje y 'Reintentar'", () => {
    const html = renderToStaticMarkup(<AvisosError />);
    expect(html).toContain("No pudimos cargar tus avisos");
    expect(html).toContain("Reintentar");
  });
});
