import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ThemeControl } from "./ThemeControl";

describe("alternador de tema (RF-17 de la 001)", () => {
  const html = renderToStaticMarkup(<ThemeControl />);
  const cls = /class="([^"]*)"/.exec(html)?.[1] ?? "";

  it("es un interruptor con nombre y estado", () => {
    expect(html).toMatch(/^<button [^>]*role="switch"/);
    expect(html).toContain('aria-label="Tema oscuro"');
    expect(html).toContain('aria-checked="false"');
  });

  it("se ve de 68 × 36 px, pero se toca con 52 de alto (36 + 2 × 8 de zona de toque, sin agrandar lo visible)", () => {
    expect(cls).toContain("h-9");
    expect(cls).toContain("w-[68px]");
    expect(cls).toMatch(/\brelative\b/);
    expect(cls).toContain("before:absolute");
    expect(cls).toContain("before:-inset-y-2");
    expect(cls).toContain("before:inset-x-0");
  });

  it("el foco sobre la chapa de esmalte es el claro (el rojo mide 2,12:1 ahí)", () => {
    expect(cls).toContain("foco-esmalte");
    expect(cls).not.toContain("outline-poste");
  });
});
