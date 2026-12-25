import { describe, expect, it } from "vitest";
import { err, ok } from "@/shared/kernel";
import { dayOf, groupByRange, toSlots, type SlotList } from "./slot-list";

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
    const range = { opensAt: 840, closesAt: 1200 };
    expect(toSlots(ok([{ start, label: "16:00", range }]))).toEqual([{ start: start.getTime(), label: "16:00", range }]);
    expect(toSlots(ok([]))).toEqual([]);
    expect(toSlots(err("NOT_ALLOWED"))).toEqual([]);
  });
});

describe("agrupar los horarios por franja", () => {
  const slot = (label: string, opensAt: number, closesAt: number) => ({ start: 0, label, range: { opensAt, closesAt } });
  const list: SlotList = [slot("10:00", 600, 780), slot("12:30", 600, 780), slot("14:00", 840, 1200), slot("16:00", 840, 1200)];

  it("una franja por grupo, en orden, con su título", () => {
    expect(groupByRange(list).map((g) => [g.title, g.slots.map((s) => s.label)])).toEqual([
      ["De 10:00 a 13:00", ["10:00", "12:30"]],
      ["De 14:00 a 20:00", ["14:00", "16:00"]],
    ]);
  });

  it("sin horarios, sin grupos; con una sola franja, un grupo", () => {
    expect(groupByRange([])).toEqual([]);
    expect(groupByRange(list.slice(0, 1))).toHaveLength(1);
  });

  it("dos franjas iguales separadas por otra son tres grupos (no se mezclan)", () => {
    expect(groupByRange([slot("10:00", 600, 780), slot("14:00", 840, 1200), slot("10:15", 600, 780)])).toHaveLength(3);
  });
});
