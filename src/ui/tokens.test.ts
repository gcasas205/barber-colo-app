import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Contraste WCAG 2.x de los tokens de `globals.css` (la fuente de verdad: si alguien cambia un color, esto falla).
 * Fórmula: L = 0,2126·R + 0,7152·G + 0,0722·B con cada canal sRGB linealizado; ratio = (L claro + 0,05) / (L oscuro + 0,05).
 * Umbrales: texto 4,5:1; bordes y estados de controles 3:1 (WCAG 1.4.11).
 */
const css = readFileSync(fileURLToPath(new URL("../app/globals.css", import.meta.url)), "utf8").replace(/\/\*[\s\S]*?\*\//g, ""); // sin comentarios: no deben confundirse con declaraciones

type Tokens = Record<string, string>;
type Theme = { name: string; tokens: Tokens };

/** El cuerpo `{ … }` que sigue a un selector (el primero que aparece). */
function blockAfter(selector: string): string {
  const at = css.indexOf(selector);
  if (at < 0) throw new Error(`No encontré «${selector}» en globals.css`);
  const open = css.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    if (css[i] === "}" && --depth === 0) return css.slice(open + 1, i);
  }
  throw new Error(`Bloque sin cerrar: ${selector}`);
}

const declarations = (block: string): Tokens =>
  Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name!, value!.trim()]));

const light = declarations(blockAfter(":root {"));
const dark = declarations(blockAfter(':root[data-theme="dark"]'));
const darkAuto = declarations(blockAfter(":root:not([data-theme]) {"));

// En oscuro solo se redefine lo que cambia: el resto se hereda del claro (igual que en el navegador).
const themes: Theme[] = [
  { name: "claro", tokens: light },
  { name: "oscuro", tokens: { ...light, ...dark } },
];

function luminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`Esperaba un color #rrggbb y vi «${hex}»`);
  const n = parseInt(hex.slice(1), 16);
  const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** El valor de un token en un tema, siguiendo `var(--otro)` hasta llegar a un color. */
function color(theme: Theme, name: string): string {
  const value = theme.tokens[name];
  if (!value) throw new Error(`Falta ${name} en el tema ${theme.name}`);
  const ref = value.match(/^var\((--[\w-]+)\)$/);
  return ref ? color(theme, ref[1]!) : value;
}

/** Contraste entre dos tokens en un tema. */
const between = (theme: Theme, a: string, b: string) => ratio(color(theme, a), color(theme, b));

describe("tokens de color: el tema oscuro automático repite al oscuro manual", () => {
  it("las dos copias de los tokens oscuros son idénticas (si no, 'Automático' se vería distinto)", () => {
    expect(darkAuto).toEqual(dark);
  });
});

describe.each(themes)("contraste en el tema $name", (theme) => {
  describe("bordes de controles (WCAG 1.4.11: 3:1)", () => {
    it.each(["--chapa-blanca", "--porcelana", "--esmalte-100"])("--borde-control contra %s", (surface) => {
      expect(between(theme, "--borde-control", surface)).toBeGreaterThanOrEqual(3);
    });

    it("el divisor --linea sigue siendo decorativo: no sirve como borde de un campo", () => {
      expect(between(theme, "--linea", "--chapa-blanca")).toBeLessThan(3);
    });
  });

  describe("progreso (casilleros y barra)", () => {
    it.each(["--chapa-blanca", "--porcelana"])("--progreso se distingue de %s a 4,5:1 o más", (surface) => {
      expect(between(theme, "--progreso", surface)).toBeGreaterThanOrEqual(4.5);
    });

    it("lo hecho se distingue de la pista de la barra (3:1); el borde de la pista es --borde-control", () => {
      expect(between(theme, "--progreso", "--progreso-pista")).toBeGreaterThanOrEqual(3);
    });
  });

  describe("elegido sobre esmalte", () => {
    it("el foco claro sobre esmalte pasa 3:1 en la chapa y en el hover (el rojo poste no)", () => {
      expect(between(theme, "--tinta-sobre-esmalte", "--esmalte-800")).toBeGreaterThanOrEqual(3);
      expect(between(theme, "--tinta-sobre-esmalte", "--esmalte-700")).toBeGreaterThanOrEqual(3);
      expect(between(theme, "--poste", "--esmalte-800")).toBeLessThan(3); // por eso existe la utilidad de foco sobre esmalte
    });

    // Claro: alcanza el relleno de esmalte. Oscuro: el esmalte se funde con la chapa y lo elegido suma un anillo claro (SELECTED, `dark:ring-2`).
    const marker = theme.name === "claro" ? "--esmalte-800" : "--tinta-sobre-esmalte-suave";
    it(`lo elegido se distingue de la chapa y de la porcelana a 3:1 o más (${theme.name === "claro" ? "relleno de esmalte" : "anillo claro"})`, () => {
      expect(between(theme, marker, "--chapa-blanca")).toBeGreaterThanOrEqual(3);
      expect(between(theme, marker, "--porcelana")).toBeGreaterThanOrEqual(3);
    });
  });

  describe("texto de campos", () => {
    it("el placeholder (tinta suave) pasa 4,5:1 sobre la chapa del campo", () => {
      expect(between(theme, "--tinta-suave", "--chapa-blanca")).toBeGreaterThanOrEqual(4.5);
    });

    it("el borde de error (alerta) pasa 3:1 sobre la chapa del campo", () => {
      expect(between(theme, "--alerta", "--chapa-blanca")).toBeGreaterThanOrEqual(3);
    });
  });
});

describe("en oscuro, el esmalte solo no alcanza para marcar lo elegido (por eso el anillo)", () => {
  const night = themes[1]!;
  it("esmalte sobre chapa < 3:1: hay que sumar el anillo claro", () => {
    expect(between(night, "--esmalte-800", "--chapa-blanca")).toBeLessThan(3);
  });
});

describe("valores calculados (documentados en DESIGN.md)", () => {
  const [day, night] = themes as [Theme, Theme];
  const round = (n: number) => Math.round(n * 100) / 100;

  it("--borde-control: 4,28:1 (claro) y 4,38:1 (oscuro) sobre la chapa", () => {
    expect(round(between(day, "--borde-control", "--chapa-blanca"))).toBe(4.28);
    expect(round(between(night, "--borde-control", "--chapa-blanca"))).toBe(4.38);
  });

  it("--progreso oscuro: 6,75:1 sobre la chapa", () => {
    expect(round(between(night, "--progreso", "--chapa-blanca"))).toBe(6.75);
  });
});

describe("--alto-barra (barra inferior del celular)", () => {
  it("son 64 px más el área segura del sistema, con piso de 20 px", () => {
    expect(light["--alto-barra"]).toBe("calc(64px + max(env(safe-area-inset-bottom), 20px))");
  });

  it("el scroll del foco deja pasar la barra completa", () => {
    expect(css).toMatch(/scroll-padding-bottom:\s*calc\(var\(--alto-barra\)/);
  });
});

describe("puente a Tailwind", () => {
  it.each([
    ["--color-borde-control", "var(--borde-control)"],
    ["--color-progreso", "var(--progreso)"],
    ["--color-progreso-pista", "var(--progreso-pista)"],
  ])("%s apunta a %s", (name, value) => {
    expect(declarations(blockAfter("@theme inline"))[name]).toBe(value);
  });
});

describe("utilidad de foco sobre esmalte", () => {
  it("existe `foco-esmalte` y pinta el anillo con el color claro sobre esmalte", () => {
    const block = blockAfter("@utility foco-esmalte");
    expect(block).toContain(":focus-visible");
    expect(block).toContain("var(--tinta-sobre-esmalte)");
  });
});
