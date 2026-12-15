import { describe, expect, it } from "vitest";
import { computeAvailability, type ScheduleSnapshot } from "@/modules/schedule";
import { instantAt, localDate } from "@/shared/kernel";
import { rescheduleInput } from "./reschedule-input";

// 2026-11-23 es lunes; la franja es 10:00 a 11:00 y el turno, 10:15 a 10:45.
const at = (m: number) => instantAt(localDate("2026-11-23"), m).getTime();
const turno = { start: at(615), end: at(645) };
const snapshot: ScheduleSnapshot = {
  serverNow: at(480),
  config: { stepMinutes: 15, minNoticeMinutes: 0, maxAdvanceDays: 30 },
  ranges: [{ weekday: 1, opensAt: 600, closesAt: 660 }],
  occupations: [[turno.start, turno.end]],
  notices: [],
  contactWhatsapp: "",
};
const labels = (input: ReturnType<typeof rescheduleInput>) =>
  computeAvailability(input, { day: localDate("2026-11-23") }, "").starts.map((s) => s.label);

describe("rescheduleInput (Reservar ?cambiar= y la página /t)", () => {
  it("el lugar del turno cuenta como libre (caso 6 de la 004), pero su horario actual no se ofrece (spec 005, T9)", () => {
    expect(labels(rescheduleInput(snapshot, turno, 30, new Date(snapshot.serverNow)))).toEqual(["10:00", "10:30"]);
  });

  it("usa la duración del servicio y la hora que recibe", () => {
    const input = rescheduleInput(snapshot, turno, 45, new Date(at(600)));
    expect(input.serviceMinutes).toBe(45);
    expect(labels(input)).toEqual(["10:00"]);
  });
});
