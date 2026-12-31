import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../_tema/ThemeControl", () => ({ ThemeControl: () => null }));
const { PublicHeader } = await import("./PublicHeader");

describe("chapa superior de las pantallas sin sesión (ingreso y enlace de turno)", () => {
  const html = renderToStaticMarkup(<PublicHeader />);
  const logo = /aria-label="El Colo, inicio" class="([^"]*)"/.exec(html)?.[1] ?? "";

  it("el logo se toca con 52 px sin agrandarse (44 + 2 × 4 de zona de toque)", () => {
    expect(logo).toMatch(/\brelative\b/);
    expect(logo).toContain("before:absolute");
    expect(logo).toContain("before:-inset-1");
  });

  it("el foco sobre el esmalte es el claro", () => {
    expect(logo).toContain("foco-esmalte");
    expect(html).not.toContain("outline-poste");
  });
});
