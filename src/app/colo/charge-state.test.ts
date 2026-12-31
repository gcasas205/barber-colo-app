import { describe, expect, it } from "vitest";
import { chargeReducer, type Charge } from "./charge-state";

const charge = (turnoId: string, finalCents = 1_620_000): Charge => ({
  turnoId,
  personName: "Martín",
  serviceName: "Corte",
  baseCents: 1_800_000,
  discountCents: 1_800_000 - finalCents,
  finalCents,
  discounts: finalCents === 1_800_000 ? [] : [{ label: "4.º corte del mes", percent: 10, amountCents: 1_800_000 - finalCents }],
});

describe("chargeReducer: el aviso 'Cobrar' que vive en la agenda (RF-25, plan §6.1)", () => {
  it("arranca sin aviso y un cobro lo abre", () => {
    expect(chargeReducer(null, { type: "closed" })).toBeNull();
    expect(chargeReducer(null, { type: "settled", charge: charge("a1") })).toEqual(charge("a1"));
  });

  it("si Colo marca otro turno antes de cerrar, gana el último", () => {
    const first = chargeReducer(null, { type: "settled", charge: charge("a1") });
    const second = chargeReducer(first, { type: "settled", charge: charge("a2", 1_800_000) });
    expect(second?.turnoId).toBe("a2");
    expect(second?.discountCents).toBe(0);
  });

  it("'Listo' lo cierra", () => {
    expect(chargeReducer(charge("a1"), { type: "closed" })).toBeNull();
  });

  it("corregir a Faltó el turno del aviso lo quita (el cobro se borró); el de otro turno no lo toca", () => {
    const shown = charge("a1");
    expect(chargeReducer(shown, { type: "voided", turnoId: "a1" })).toBeNull();
    expect(chargeReducer(shown, { type: "voided", turnoId: "a2" })).toBe(shown);
    expect(chargeReducer(null, { type: "voided", turnoId: "a1" })).toBeNull();
  });

  it("devuelve el mismo objeto cuando nada cambia (React no vuelve a dibujar)", () => {
    const shown = charge("a1");
    expect(chargeReducer(shown, { type: "voided", turnoId: "otro" })).toBe(shown);
  });
});
