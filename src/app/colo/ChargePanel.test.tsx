import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Charge } from "./charge-state";
import { ChargePanel } from "./ChargePanel";

const base: Charge = {
  turnoId: "a1",
  personName: "Martín",
  serviceName: "Corte",
  baseCents: 1_800_000,
  discountCents: 180_000,
  finalCents: 1_620_000,
  discounts: [{ label: "4.º corte del mes", percent: 10, amountCents: 180_000 }],
};
const render = (c: Charge) => renderToStaticMarkup(<ChargePanel charge={c} onClose={() => {}} />);

// Spec 009, T7 (RF-25, caso 39): el aviso es información, no una acción: nada de un segundo botón rojo.
describe("ChargePanel: 'Cobrar $ X' (RF-25)", () => {
  it("dice cuánto cobrar, a quién y por qué servicio, y avisa a los lectores de pantalla (role=status)", () => {
    const html = render(base);
    expect(html).toContain('role="status"');
    // La cifra grande es lo que se cobra (el final), no el precio base.
    expect(html).toMatch(/Cobrar<\/span><span[^>]*>\$ 16\.200<\/span>/);
    expect(html).toContain("Martín · Corte");
  });

  it("con descuentos: el descuento total y un renglón por beneficio con su monto, base y final", () => {
    const html = render({ ...base, discountCents: 450_000, finalCents: 1_350_000, discounts: [base.discounts[0]!, { label: "Corte n.º 10", percent: 15, amountCents: 270_000 }] });
    expect(html).toContain("Descuento total: $ 4.500 (25 %)");
    expect(html).toContain("4.º corte del mes (10 %)");
    expect(html).toContain("Corte n.º 10 (15 %)");
    expect(html).toContain("− $ 1.800");
    expect(html).toContain("− $ 2.700");
    expect(html).toContain("Precio base");
    expect(html).toContain("$ 18.000");
    expect(html).toContain("Precio final · 25 % de descuento");
    expect(html).toContain("$ 13.500");
  });

  it("caso 33: con el 100 % dice 'Cobrar $ 0' y conserva su detalle", () => {
    const html = render({ ...base, discountCents: 1_800_000, finalCents: 0, discounts: [{ label: "4.º corte del mes", percent: 100, amountCents: 1_800_000 }] });
    expect(html).toMatch(/Cobrar<\/span><span[^>]*>\$ 0<\/span>/);
    expect(html).toContain("Descuento total: $ 18.000 (100 %)");
    expect(html).toContain("− $ 18.000");
  });

  it("sin descuentos: solo la cifra y el servicio, sin detalle ni 'Descuento total' (la cuenta es el precio base)", () => {
    const html = render({ ...base, discountCents: 0, finalCents: 1_800_000, discounts: [] });
    expect(html).toMatch(/Cobrar<\/span><span[^>]*>\$ 18\.000<\/span>/);
    expect(html).not.toContain("Descuento total");
    expect(html).not.toContain("Precio base");
  });

  it("es información: ningún botón rojo (`principal`); el único control es 'Listo', de 52 px", () => {
    const html = render(base);
    expect(html).not.toContain("bg-poste");
    const buttons = html.match(/<button[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toMatch(/>Listo<\/button>/);
    expect(buttons[0]).toContain("min-h-[52px]");
  });
});
