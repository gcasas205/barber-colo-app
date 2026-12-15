import { describe, expect, it } from "vitest";
import type { LinkView } from "@/modules/appointments";
import { linkStatusMark, toLinkTurno } from "./link-view";

const start = new Date("2026-12-17T16:00:00-03:00");
const end = new Date("2026-12-17T16:30:00-03:00");
const view: LinkView = {
  firstName: "Juan",
  serviceName: "Corte",
  start,
  end,
  status: "reserved",
  priceCents: 1_800_000,
  canReschedule: true,
  changeIsLate: false,
  notice: null,
  confirm: null,
  lateConfirmed: false,
};

describe("el turno del enlace tal como lo ve la página (spec 005, RF-11)", () => {
  it("pasa las fechas a milisegundos y lleva solo lo que muestra la página (sin celular ni historial)", () => {
    const t = toLinkTurno(view, new Date("2026-12-14T10:00:00-03:00"));
    expect(t).toEqual({
      firstName: "Juan",
      serviceName: "Corte",
      start: start.getTime(),
      end: end.getTime(),
      status: "reserved",
      priceCents: 1_800_000,
      canReschedule: true,
      changeIsLate: false,
      started: false,
      notice: null,
      confirm: null,
      lateConfirmed: false,
    });
  });

  it("ya empezó desde la hora de inicio justa (no se puede cambiar ni cancelar desde acá)", () => {
    expect(toLinkTurno(view, new Date(start.getTime() - 1)).started).toBe(false);
    expect(toLinkTurno(view, start).started).toBe(true);
  });

  it("RF-16: el aviso de Colo, con las fechas en milisegundos", () => {
    const from = new Date("2026-12-16T16:00:00-03:00");
    const moved = toLinkTurno({ ...view, notice: { kind: "rescheduled", fromStart: from, toStart: start, reason: "Tengo un turno médico" } }, from);
    expect(moved.notice).toEqual({ kind: "rescheduled", fromStart: from.getTime(), toStart: start.getTime(), reason: "Tengo un turno médico" });
    const cancelled = toLinkTurno({ ...view, status: "cancelled", notice: { kind: "cancelled", reason: "Me enfermé" } }, from);
    expect(cancelled.notice).toEqual({ kind: "cancelled", reason: "Me enfermé" });
  });

  it("el estado con su marca (ícono y palabra, DESIGN.md)", () => {
    expect(linkStatusMark("reserved")).toBe("booked");
    expect(linkStatusMark("confirmed")).toBe("confirmed");
    expect(linkStatusMark("cancelled")).toBe("cancelled");
    expect(linkStatusMark("cancelled_late")).toBe("cancelled_late");
  });
});
