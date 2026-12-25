import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./SignOutForm", () => ({ SignOutForm: ({ children }: { children: React.ReactNode }) => <form>{children}</form> }));

describe("franja 'Modo de prueba' (spec 002, RF-22b)", () => {
  it("oculta desde el 2026-12-25: no dibuja nada", async () => {
    const { DemoBanner } = await import("./DemoBanner");
    expect(renderToStaticMarkup(<DemoBanner />)).toBe("");
  });

  it("si se vuelve a mostrar, dice 'Modo de prueba' y ofrece Salir", async () => {
    vi.resetModules();
    vi.doMock("./flags", () => ({ SHOW_DEMO_BANNER: true }));
    const { DemoBanner } = await import("./DemoBanner");
    const html = renderToStaticMarkup(<DemoBanner />);
    expect(html).toContain("Modo de prueba");
    expect(html).toContain("Salir");
    vi.doUnmock("./flags");
  });
});
