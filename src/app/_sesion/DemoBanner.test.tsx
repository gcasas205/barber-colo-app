import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./SignOutForm", () => ({ SignOutForm: ({ children, className }: { children: React.ReactNode; className?: string }) => <form className={className}>{children}</form> }));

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
    // Contraste: antes era un #1d1300 suelto sobre el ámbar (3,09:1). Ahora tinta sobre el velo ámbar, con colores de la casa.
    expect(html).toContain("bg-espera-fondo");
    expect(html).toContain("text-tinta");
    expect(html).not.toMatch(/#1d1300|bg-espera(?!-)/);
    // Si no se pudo salir, el aviso de SignOutForm necesita su propio renglón en la franja.
    expect(html).toContain("flex-wrap");
    vi.doUnmock("./flags");
  });
});
