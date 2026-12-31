import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({ saveRangesAction: vi.fn(), changeStepAction: vi.fn() }));
const { HoursSection } = await import("./HoursSection");
const { AffectedList } = await import("./AffectedList");
const { SectionAnchors } = await import("./SectionAnchors");

// Pulido D9 (Colo): en Ajustes todo lo que se toca mide 52 px (antes: anclas, casillas "copiar a otros días" y enlaces de 44 px).
describe("Ajustes: objetivos táctiles de 52 px", () => {
  it("las anclas de sección son enlaces de 52 px con borde de control, y llevan a cada sección", () => {
    const html = renderToStaticMarkup(<SectionAnchors />);
    expect(html).toContain('aria-label="Secciones de Ajustes"');
    for (const id of ["horarios", "bloqueos", "servicios", "beneficios", "reservas", "avisos"]) expect(html).toContain(`href="#${id}"`);
    expect(html.match(/min-h-\[52px\]/g)).toHaveLength(6);
    expect(html).toContain("var(--borde-control)");
    expect(html).not.toContain("min-h-[44px]");
  });

  it("las casillas de 'Copiar franjas a otros días' miden 52 px", () => {
    const html = renderToStaticMarkup(<HoursSection ranges={[{ weekday: 1, opensAt: 600, closesAt: 780 }]} step={15} />);
    expect(html).toContain("Copiar franjas de un día a otros");
    expect(html.match(/<label[^>]*min-h-\[52px\][^>]*>\s*<input type="checkbox"/g)).toHaveLength(6);
    expect(html).not.toContain("min-h-[44px]");
  });

  it("los enlaces a los turnos que quedarían afuera miden 52 px", () => {
    const html = renderToStaticMarkup(<AffectedList items={[{ id: "a1", day: "2026-12-04", label: "Vie 4 · 10:00" }]} />);
    expect(html).toContain("Vie 4 · 10:00");
    expect(html).toContain("min-h-[52px]");
    expect(html).not.toContain("min-h-[44px]");
  });
});
