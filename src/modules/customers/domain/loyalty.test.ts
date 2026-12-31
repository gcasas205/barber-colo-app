import { describe, expect, it } from "vitest";
import { accumulatesVisits } from "./loyalty";

// Spec 009, T3b (RF-8, S-7): quién acumula visitas para los beneficios.
describe("accumulatesVisits (RF-8, S-7)", () => {
  it("el invitado que se registró solo no acumula", () => {
    expect(accumulatesVisits({ role: "guest", registeredBy: "self" })).toBe(false);
  });

  it("el cliente que cargó Colo (sin cuenta) sí acumula", () => {
    expect(accumulatesVisits({ role: "guest", registeredBy: "barber" })).toBe(true);
  });

  it("el titular y la persona a cargo acumulan, la haya cargado quien la haya cargado", () => {
    for (const registeredBy of ["self", "barber"] as const) {
      expect(accumulatesVisits({ role: "holder", registeredBy })).toBe(true);
      expect(accumulatesVisits({ role: "dependent", registeredBy })).toBe(true);
    }
  });
});
