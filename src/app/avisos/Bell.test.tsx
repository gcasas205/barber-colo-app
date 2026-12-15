import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({}));
const { BellView } = await import("./Bell");

describe("campana de avisos (spec 006, RF-14)", () => {
  it("sin no leídos: el ícono que lleva a Avisos, sin número", () => {
    const html = renderToStaticMarkup(<BellView count={0} />);
    expect(html).toContain('href="/avisos"');
    expect(html).toContain('aria-label="Avisos"');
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
});
