import { describe, expect, it } from "vitest";
import type { BarberNotice } from "@/modules/appointments";
import { noticeText, noticeViewOf } from "./notice-view";

const at = (hhmm: string, day = "2026-11-26") => new Date(`${day}T${hhmm}:00-03:00`);
const base: BarberNotice & { isSelf: boolean } = {
  eventId: "e1",
  customerId: "c1",
  customerName: "Tomi (demo)",
  kind: "cancelled",
  serviceName: "Corte",
  fromStart: at("16:00"),
  toStart: null,
  reason: "Me enfermé",
  isSelf: false,
};

describe("el aviso de Colo para el cliente (spec 004, RF-20; 004b, RF-14)", () => {
  it("pasa a lo que muestra la pantalla: fechas en milisegundos y el nombre sin la marca de prueba", () => {
    expect(noticeViewOf(base)).toEqual({
      eventId: "e1",
      kind: "cancelled",
      serviceName: "Corte",
      fromStart: at("16:00").getTime(),
      toStart: null,
      reason: "Me enfermé",
      customerName: "Tomi",
      isSelf: false,
    });
    expect(noticeViewOf({ ...base, kind: "rescheduled", toStart: at("17:00") }).toStart).toBe(at("17:00").getTime());
  });

  it("canceló: dice de quién era el turno, el servicio, el día y la hora", () => {
    expect(noticeText(noticeViewOf(base))).toBe("Colo canceló el turno de Tomi de Corte del jueves 26 de noviembre a las 16:00.");
    expect(noticeText(noticeViewOf({ ...base, isSelf: true }))).toBe("Colo canceló tu turno de Corte del jueves 26 de noviembre a las 16:00.");
  });

  it("movió: dice el día y la hora nuevos", () => {
    const moved = noticeViewOf({ ...base, isSelf: true, kind: "rescheduled", toStart: at("10:00", "2026-11-27") });
    expect(noticeText(moved)).toBe("Colo pasó tu turno de Corte al viernes 27 de noviembre a las 10:00.");
  });
});
