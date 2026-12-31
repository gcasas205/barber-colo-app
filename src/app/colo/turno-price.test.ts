import { describe, expect, it } from "vitest";
import { priceLines, turnoPrice } from "./turno-price";

const FOURTH = { kind: "nth_in_month", n: 4, percent: 10, amountCents: 180_000 };
const TENTH = { kind: "every_nth", n: 10, percent: 15, amountCents: 270_000 };
const BIRTHDAY = { kind: "birthday", n: null, percent: 15, amountCents: 270_000 };

describe("priceLines: el nombre de cada beneficio (RF-23, RF-26)", () => {
  it("usa el nombre del dominio y conserva el porcentaje y el monto", () => {
    expect(priceLines([FOURTH, TENTH, BIRTHDAY])).toEqual([
      { label: "4.º corte del mes", percent: 10, amountCents: 180_000 },
      { label: "Corte n.º 10", percent: 15, amountCents: 270_000 },
      { label: "Cumpleaños", percent: 15, amountCents: 270_000 },
    ]);
  });

  it("un tipo desconocido (no debería pasar: la base lo impide) se llama 'Descuento' y no tira la agenda", () => {
    expect(priceLines([{ kind: "raro", n: null, percent: 5, amountCents: 90_000 }])).toEqual([{ label: "Descuento", percent: 5, amountCents: 90_000 }]);
    // «del mes» sin n tampoco rompe.
    expect(priceLines([{ kind: "nth_in_month", n: null, percent: 5, amountCents: 90_000 }])[0]?.label).toBe("Descuento");
  });
});

describe("turnoPrice: base, descuentos y final de un turno", () => {
  it("con descuentos: el porcentaje total es la suma (RN-21) y respeta el estado de estimado", () => {
    const p = turnoPrice({ baseCents: 1_800_000, finalCents: 1_350_000, details: [FOURTH, TENTH] }, true);
    expect(p).toEqual({
      baseCents: 1_800_000,
      finalCents: 1_350_000,
      totalPercent: 25,
      estimated: true,
      discounts: [
        { label: "4.º corte del mes", percent: 10, amountCents: 180_000 },
        { label: "Corte n.º 10", percent: 15, amountCents: 270_000 },
      ],
    });
    expect(turnoPrice({ baseCents: 1_800_000, finalCents: 1_620_000, details: [FOURTH] }, false)?.estimated).toBe(false);
  });

  it("sin descuentos no hay nada que mostrar: la tarjeta queda con el precio base de siempre", () => {
    expect(turnoPrice({ baseCents: 1_800_000, finalCents: 1_800_000, details: [] }, true)).toBeNull();
  });

  it("con el 100 % el final es $ 0 y sigue siendo un precio (caso 33)", () => {
    const p = turnoPrice({ baseCents: 1_800_000, finalCents: 0, details: [{ kind: "nth_in_month", n: 4, percent: 100, amountCents: 1_800_000 }] }, false);
    expect(p?.finalCents).toBe(0);
    expect(p?.totalPercent).toBe(100);
  });
});
