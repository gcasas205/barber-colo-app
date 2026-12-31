import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MoneyInput, Select, Switch, TextInput } from "./Field";
import { Segmented } from "./Segmented";
import { SELECTED } from "./selected";

const html = renderToStaticMarkup;
const classOf = (markup: string, tag: string) => markup.match(new RegExp(`<${tag}[^>]* class="([^"]*)"`))![1]!;

describe("borde de los controles (WCAG 1.4.11: 3:1, no el divisor --linea)", () => {
  it.each([
    ["TextInput", html(<TextInput />), "input"],
    ["MoneyInput", html(<MoneyInput />), "input"],
    ["Select", html(<Select><option>a</option></Select>), "select"],
  ])("%s dibuja su borde con --borde-control", (_name, markup, tag) => {
    const cls = classOf(markup, tag);
    expect(cls).toContain("shadow-[inset_0_0_0_2px_var(--borde-control)]");
    expect(cls).not.toContain("var(--linea)");
  });

  it("con foco el borde pasa a tinta (visible también en oscuro) y suma el anillo rojo poste", () => {
    const cls = classOf(html(<TextInput />), "input");
    expect(cls).toContain("focus-visible:shadow-[inset_0_0_0_2px_var(--tinta)]");
    expect(cls).toContain("focus-visible:outline-poste");
  });

  it("el placeholder usa tinta suave (no depende del gris del navegador)", () => {
    expect(classOf(html(<TextInput />), "input")).toContain("placeholder:text-tinta-suave");
  });

  it("el campo con error (aria-invalid) se pinta con el color de alerta y el deshabilitado se nota", () => {
    const cls = classOf(html(<TextInput aria-invalid />), "input");
    expect(cls).toContain("aria-invalid:shadow-[inset_0_0_0_2px_var(--alerta)]");
    expect(cls).toContain("disabled:opacity-60");
    expect(cls).toContain("disabled:cursor-not-allowed");
  });

  it("en contraste forzado (donde las sombras desaparecen) el campo conserva un borde real", () => {
    expect(classOf(html(<TextInput />), "input")).toContain("forced-colors:border-2");
  });

  it("mide 52 px de alto como mínimo", () => {
    expect(classOf(html(<TextInput />), "input")).toContain("min-h-[52px]");
  });
});

describe("SELECTED (estado «elegido» compartido)", () => {
  it("en oscuro suma el anillo claro de 2 px: el esmalte solo mide 1,27:1 sobre la chapa", () => {
    expect(SELECTED).toContain("bg-esmalte");
    expect(SELECTED).toContain("text-sobre-esmalte");
    expect(SELECTED).toContain("dark:ring-2");
    expect(SELECTED).toContain("dark:ring-inset");
    expect(SELECTED).toContain("dark:ring-sobre-esmalte-suave");
  });

  it("en contraste forzado (sin fondos ni sombras) usa los colores de selección del sistema", () => {
    expect(SELECTED).toContain("forced-colors:bg-[Highlight]");
    expect(SELECTED).toContain("forced-colors:text-[HighlightText]");
  });
});

describe("Segmented", () => {
  const options = [
    { value: "a", label: "Para mí" },
    { value: "b", label: "Para Tomi" },
  ];
  const markup = html(<Segmented label="¿Para quién?" options={options} value="a" onChange={() => {}} />);

  it("la opción elegida usa SELECTED; la otra no lleva anillo", () => {
    const [chosen, other] = [...markup.matchAll(/<button[^>]* class="([^"]*)"/g)].map(([, c]) => c!);
    expect(chosen).toContain(SELECTED);
    expect(other).not.toContain("dark:ring-2");
  });

  it("el contorno del grupo es el borde de control", () => {
    const group = classOf(markup, "div");
    expect(group).toContain("shadow-[inset_0_0_0_2px_var(--borde-control)]");
    expect(group).not.toContain("var(--linea)");
  });

  it("una etiqueta larga sin espacios no desborda el botón", () => {
    const long = html(<Segmented label="x" options={[{ value: "a", label: "Supercalifragilisticoespialidosamenteextraordinario" }]} value={null} onChange={() => {}} />);
    expect(long).toContain("break-words");
  });
});

describe("Switch", () => {
  const off = html(<Switch label="Avisos" checked={false} onChange={() => {}} />);
  const on = html(<Switch label="Avisos" checked onChange={() => {}} />);
  const track = (markup: string) => markup.match(/<span aria-hidden="true" class="([^"]*)"/)![1]!;
  const thumb = (markup: string) => markup.match(/<span aria-hidden="true" class="[^"]*"><span class="([^"]*)"/)![1]!;

  it("apagado: borde de control (visible en claro y oscuro) y perilla del mismo color", () => {
    expect(track(off)).toContain("shadow-[inset_0_0_0_2px_var(--borde-control)]");
    expect(track(off)).not.toContain("var(--linea)");
    expect(thumb(off)).toContain("bg-borde-control");
  });

  it("encendido: esmalte con anillo claro en oscuro y perilla clara (no la chapa, que en oscuro es casi igual al esmalte)", () => {
    expect(track(on)).toContain("bg-esmalte");
    expect(track(on)).toContain("dark:ring-2");
    expect(track(on)).toContain("dark:ring-sobre-esmalte-suave");
    expect(thumb(on)).toContain("bg-sobre-esmalte");
    expect(thumb(on)).not.toContain("bg-chapa");
  });

  it("en contraste forzado se distinguen encendido y apagado", () => {
    expect(track(on)).toContain("forced-colors:bg-[Highlight]");
    expect(thumb(on)).toContain("forced-colors:bg-[HighlightText]");
    expect(track(off)).toContain("forced-colors:border-[CanvasText]");
  });
});
