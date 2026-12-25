import { describe, expect, it } from "vitest";
import { err, ok } from "@/shared/kernel";
import { dayOf, toSlots } from "./slot-list";

describe("lista de horarios para el navegador (spec 005, T7)", () => {
  it("un día solo si es un texto con una fecha válida", () => {
    expect(dayOf("2026-12-03")).toBe("2026-12-03");
    expect(dayOf("2026-02-30")).toBeNull();
    expect(dayOf("mañana")).toBeNull();
    expect(dayOf(20261203)).toBeNull();
    expect(dayOf(undefined)).toBeNull();
  });

  it("los horarios, en milisegundos y con su hora escrita; si no hubo permiso, ninguno", () => {
    const start = new Date("2026-12-03T16:00:00-03:00");
    expect(toSlots(ok([{ start, label: "16:00" }]))).toEqual([{ start: start.getTime(), label: "16:00" }]);
    expect(toSlots(ok([]))).toEqual([]);
    expect(toSlots(err("NOT_ALLOWED"))).toEqual([]);
  });
});
