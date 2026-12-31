import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PriceBreakdown, type PriceDiscount } from "./PriceBreakdown";

const html = renderToStaticMarkup;
const text = (markup: string) =>
  markup
    .replace(/<svg.*?<\/svg>/g, "")
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// Corte $ 18.000 con 10 % por el 4.º corte del mes y 15 % de cumpleaños (RN-18, P-15, RN-21: se suman).
const BASE = 1_800_000;
const DISCOUNTS: PriceDiscount[] = [
  { label: "4.º corte del mes", percent: 10, amountCents: 180_000 },
  { label: "Cumpleaños", percent: 15, amountCents: 270_000 },
];
const FINAL = 1_350_000; // 18.000 − 1.800 − 2.700 = 13.500 (25 % de 18.000 = 4.500)

describe("PriceBreakdown: con descuentos", () => {
  const markup = html(<PriceBreakdown title="Corte" baseCents={BASE} discounts={DISCOUNTS} finalCents={FINAL} />);

  it("el desglose muestra base, cada descuento con su porcentaje, la raya y el precio final con los montos exactos", () => {
    expect(text(markup)).toContain("Precio base $ 18.000");
    expect(text(markup)).toContain("4.º corte del mes (10 %) − $ 1.800");
    expect(text(markup)).toContain("Cumpleaños (15 %) − $ 2.700");
    expect(text(markup)).toContain("Precio final · 25 % de descuento $ 13.500");
  });

  it("los montos son una lista de definiciones (término → valor) con cifras tabulares", () => {
    expect(markup).toMatch(/<dl[^>]*>/);
    expect([...markup.matchAll(/<dt/g)]).toHaveLength(4); // base + 2 descuentos + final
    expect([...markup.matchAll(/<dd class="cifra/g)]).toHaveLength(4);
  });

  it("colapsado por defecto: la línea de resumen deja a la vista el precio final y el porcentaje", () => {
    expect(markup).toMatch(/^<details(?![^>]*\bopen\b)/);
    const summary = markup.match(/<summary[^>]*>(.*?)<\/summary>/)![1]!;
    expect(text(summary)).toContain("Corte");
    expect(text(summary)).toContain("$ 13.500");
    expect(text(summary)).toContain("−25 %");
    expect(text(summary)).toContain("Ver detalle");
  });

  it("el botón de detalle mide 52 px de alto como mínimo y se ve con el teclado", () => {
    const summary = markup.match(/<summary class="([^"]*)"/)![1]!;
    expect(summary).toContain("min-h-[52px]");
    expect(summary).toContain("focus-visible:outline-poste");
  });

  it("expandido con defaultOpen, y el texto del botón cambia a «Ocultar detalle»", () => {
    const open = html(<PriceBreakdown title="Corte" baseCents={BASE} discounts={DISCOUNTS} finalCents={FINAL} defaultOpen />);
    expect(open).toMatch(/^<details[^>]*\bopen=""/);
    expect(open).toContain("Ocultar detalle");
  });

  it("sin plegado, muestra el desglose directo (ficha del cliente)", () => {
    const flat = html(<PriceBreakdown title="Corte" baseCents={BASE} discounts={DISCOUNTS} finalCents={FINAL} collapsible={false} />);
    expect(flat).not.toContain("<details");
    expect(text(flat)).toContain("Precio final · 25 % de descuento $ 13.500");
  });

  it("«Estimado» con ícono y palabra mientras no se marcó la asistencia", () => {
    const estimated = html(<PriceBreakdown title="Corte" baseCents={BASE} discounts={DISCOUNTS} finalCents={FINAL} estimated />);
    expect(estimated).toMatch(/bg-neutro-fondo text-neutro[^>]*><svg[^>]*aria-hidden="true"[^>]*>.*<\/svg>Estimado<\/span>/);
    expect(text(markup)).not.toContain("Estimado");
  });

  it("el porcentaje total se puede mandar (si un día hay tope, no es la suma de las líneas)", () => {
    const capped = html(<PriceBreakdown title="Corte" baseCents={BASE} discounts={DISCOUNTS} finalCents={1_080_000} totalPercent={40} />);
    expect(text(capped)).toContain("40 % de descuento");
    expect(text(capped)).toContain("−40 %");
  });

  it("los porcentajes decimales se dicen con coma (12,5 %)", () => {
    const decimal = html(<PriceBreakdown title="Corte" baseCents={BASE} discounts={[{ label: "Cumpleaños", percent: 12.5, amountCents: 225_000 }]} finalCents={1_575_000} defaultOpen />);
    expect(text(decimal)).toContain("Cumpleaños (12,5 %) − $ 2.250");
    expect(text(decimal)).toContain("12,5 % de descuento $ 15.750");
  });

  it("los pesos con centavos conservan los centavos (helper del kernel)", () => {
    const cents = html(<PriceBreakdown title="Corte" baseCents={1_800_050} discounts={[]} finalCents={1_800_050} />);
    expect(text(cents)).toBe("Corte · $ 18.000,50");
  });
});

describe("PriceBreakdown: sin descuentos", () => {
  it("solo la línea «Corte · $ 18.000»: ni desglose, ni plegado, ni «Estimado»", () => {
    const markup = html(<PriceBreakdown title="Corte" baseCents={BASE} discounts={[]} finalCents={BASE} estimated />);
    expect(text(markup)).toBe("Corte · $ 18.000");
    expect(markup).not.toContain("<details");
    expect(markup).not.toContain("<dl");
  });
});

describe("PriceBreakdown: datos rotos (harden)", () => {
  it("un monto inválido no rompe la pantalla: se ve una raya", () => {
    expect(() => html(<PriceBreakdown title="Corte" baseCents={Number.NaN} discounts={[]} finalCents={-5} />)).not.toThrow();
    expect(text(html(<PriceBreakdown title="Corte" baseCents={Number.NaN} discounts={[]} finalCents={-5} />))).toBe("Corte · —");
  });

  it("un descuento con monto inválido se muestra con raya y el resto sigue en pie", () => {
    const markup = html(
      <PriceBreakdown title="Corte" baseCents={BASE} discounts={[{ label: "Cumpleaños", percent: 15, amountCents: 1.5 }]} finalCents={FINAL} defaultOpen />,
    );
    expect(text(markup)).toContain("Cumpleaños (15 %) − —");
    expect(text(markup)).toContain("Precio base $ 18.000");
  });

  it("una etiqueta larguísima se parte en renglones sin empujar el monto", () => {
    const markup = html(
      <PriceBreakdown title="Corte" baseCents={BASE} discounts={[{ label: "Promoción especial de aniversario del local ".repeat(4), percent: 10, amountCents: 180_000 }]} finalCents={1_620_000} defaultOpen />,
    );
    expect(markup).toContain("min-w-0 break-words");
    expect(markup).toContain("shrink-0");
  });
});
