import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Tally } from "./Tally";

const html = renderToStaticMarkup;
/** Las clases de cada casillero (los <span> con class directamente dentro del contenedor). */
const cells = (markup: string) => [...markup.matchAll(/<span class="([^"]*)"/g)].map(([, c]) => c!.split(" "));

describe("Tally: casilleros", () => {
  it("se lee como texto («3 de 4») y marca las hechas con --progreso", () => {
    const tally = html(<Tally done={3} total={4} />);
    expect(tally).toContain('role="img" aria-label="3 de 4"');
    expect(cells(tally).map((c) => c.includes("bg-progreso"))).toEqual([true, true, true, false]);
  });

  it("mide 16 px de alto y el casillero vacío tiene borde de control (visible en oscuro)", () => {
    const [done, empty] = cells(html(<Tally done={1} total={2} />));
    expect(done).toContain("h-4");
    expect(empty).toContain("h-4");
    expect(empty).toContain("border-2");
    expect(empty).toContain("border-borde-control");
    expect(empty).not.toContain("bg-progreso");
  });

  it("en contraste forzado lo hecho se pinta con Highlight (los fondos desaparecen)", () => {
    const [done] = cells(html(<Tally done={1} total={2} />));
    expect(done).toContain("forced-colors:bg-[Highlight]");
  });

  it("`label` reemplaza el texto alternativo", () => {
    const tally = html(<Tally done={3} total={4} label="3 de 4 cortes hechos" />);
    expect(tally).toContain('role="img" aria-label="3 de 4 cortes hechos"');
  });

  it("`prize` marca el último casillero con una estrella (no solo con color)", () => {
    const tally = html(<Tally done={3} total={4} prize />);
    const inner = [...tally.matchAll(/<span class="[^"]*">(.*?)<\/span>/g)].map(([, content]) => content!);
    expect(inner.map((content) => content.includes("<svg"))).toEqual([false, false, false, true]);
    expect(inner[3]).toContain('aria-hidden="true"');
    expect(html(<Tally done={3} total={4} />)).not.toContain("<svg");
  });

  it("acepta className sin perder el grid de casilleros", () => {
    const tally = html(<Tally done={1} total={3} className="mt-2" />);
    expect(tally).toContain("mt-2");
    expect(tally).toContain("repeat(3, minmax(0, 1fr))");
  });
});

describe("Tally: valores raros (harden)", () => {
  it("lo hecho nunca pasa del total ni baja de cero", () => {
    expect(cells(html(<Tally done={9} total={4} />)).filter((c) => c.includes("bg-progreso"))).toHaveLength(4);
    expect(cells(html(<Tally done={-2} total={4} />)).filter((c) => c.includes("bg-progreso"))).toHaveLength(0);
    expect(html(<Tally done={9} total={4} />)).toContain('aria-label="4 de 4"');
  });

  it("NaN o decimales se tratan como números enteros seguros", () => {
    expect(html(<Tally done={Number.NaN} total={4} />)).toContain('aria-label="0 de 4"');
    expect(html(<Tally done={2.9} total={4} />)).toContain('aria-label="2 de 4"');
  });

  it("sin casilleros (total 0, negativo o NaN) no dibuja nada", () => {
    expect(html(<Tally done={0} total={0} />)).toBe("");
    expect(html(<Tally done={1} total={-3} />)).toBe("");
    expect(html(<Tally done={1} total={Number.NaN} />)).toBe("");
  });
});

describe("Tally: más de 12 casilleros pasa a barra continua", () => {
  const bar = html(<Tally done={15} total={30} />);

  it("una pista con borde de control y un relleno proporcional", () => {
    expect(bar).toContain('role="img" aria-label="15 de 30"');
    expect(bar).toContain("bg-progreso-pista");
    expect(bar).toContain("border-borde-control");
    expect(bar).toContain('style="width:50%"');
    expect(bar.match(/<span/g)).toHaveLength(1); // un solo relleno dentro de la pista, no 30 casilleros
  });

  it("12 casilleros todavía se dibujan uno por uno; 13, no", () => {
    expect(cells(html(<Tally done={1} total={12} />))).toHaveLength(12);
    expect(html(<Tally done={1} total={13} />)).toContain("bg-progreso-pista");
  });
});
