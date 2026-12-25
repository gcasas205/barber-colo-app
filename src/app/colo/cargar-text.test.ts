import { describe, expect, it } from "vitest";
import type { PhoneE164 } from "@/modules/customers";
import { kindText, matchLabel, pickedFrom, serviceDetail, whenText } from "./cargar-text";
import type { CustomerMatch } from "./cargar-types";

const juan: CustomerMatch = { id: "1", kind: "guest", name: "Juan Gómez", nickname: null, phone: "+5491155551234" as PhoneE164, holderName: null };

describe("textos de la hoja Cargar turno (spec 005, T7)", () => {
  it("el sobrenombre va entre paréntesis, al lado del nombre", () => {
    expect(matchLabel(juan)).toBe("Juan Gómez");
    expect(matchLabel({ ...juan, nickname: "el de la moto" })).toBe("Juan Gómez (el de la moto)");
  });

  it("el tipo de cliente va con palabras", () => {
    expect(kindText(juan)).toBe("Sin cuenta");
    expect(kindText({ kind: "holder", holderName: null })).toBe("Con cuenta");
    expect(kindText({ kind: "dependent", holderName: "Lucas Pérez (demo)" })).toBe("A cargo de Lucas Pérez");
    expect(kindText({ kind: "dependent", holderName: null })).toBe("A cargo de un titular");
  });

  it("lo elegido lleva el tipo y el celular con formato", () => {
    expect(pickedFrom(juan)).toEqual({ id: "1", label: "Juan Gómez", detail: "Sin cuenta · 11 5555-1234" });
    expect(pickedFrom({ ...juan, kind: "holder", phone: null }).detail).toBe("Con cuenta");
  });

  it("el día y la hora, con el día de la semana", () => {
    expect(whenText(new Date("2026-12-03T16:00:00-03:00").getTime())).toBe("Jueves 3 de diciembre, 16:00");
  });

  it("el servicio, con su duración y su precio", () => {
    expect(serviceDetail({ durationMinutes: 30, priceCents: 1_800_000 })).toBe("30 min · $ 18.000");
  });
});
