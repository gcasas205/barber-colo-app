import { describe, expect, it } from "vitest";
import type { LinkView } from "@/modules/appointments";
import { linkError, turnoOf } from "./link-turno";

const start = new Date("2026-12-03T16:00:00-03:00");
const base: LinkView = {
  firstName: "Ana",
  serviceName: "Corte",
  start,
  end: new Date(start.getTime() + 30 * 60_000),
  status: "reserved",
  priceCents: 1_800_000,
  canReschedule: true,
  changeIsLate: false,
  notice: null,
};

describe("el turno del enlace para el navegador (spec 005, T8)", () => {
  it("las fechas viajan en milisegundos y se conserva todo lo demás", () => {
    expect(turnoOf(base)).toEqual({ ...base, start: start.getTime(), end: start.getTime() + 30 * 60_000 });
  });

  it("el aviso de que Colo movió el turno lleva las dos fechas; el de la cancelación, solo el motivo", () => {
    const moved = new Date("2026-12-03T17:00:00-03:00");
    expect(turnoOf({ ...base, notice: { kind: "rescheduled", fromStart: start, toStart: moved, reason: "Se me cruzó algo" } }).notice).toEqual({
      kind: "rescheduled",
      fromStart: start.getTime(),
      toStart: moved.getTime(),
      reason: "Se me cruzó algo",
    });
    expect(turnoOf({ ...base, status: "cancelled", notice: { kind: "cancelled", reason: "Me enfermé" } }).notice).toEqual({ kind: "cancelled", reason: "Me enfermé" });
  });
});

describe("textos de error del enlace", () => {
  it("cada caso con sus palabras, pensados para quien no tiene cuenta", () => {
    expect(linkError("SLOT_TAKEN")).toBe("Ese horario se acaba de ocupar. Elegí otro.");
    expect(linkError("RESCHEDULE_LIMIT")).toContain("escribile a Colo");
    expect(linkError("STARTED")).toContain("ya empezó");
    expect(linkError("NO_SE_QUE")).toBe("No pudimos completar el pedido. Probá de nuevo.");
  });
});
