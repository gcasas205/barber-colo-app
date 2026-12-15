import { describe, expect, it } from "vitest";
import {
  agendaTab,
  approvalExpired,
  ATTENDANCE_POLICY,
  attendanceBase,
  canCorrect,
  canMark,
  currentAppointment,
  overlapping,
  statusOnApproval,
  unmarkedByDay,
  historyCounts,
} from "./attendance";
import type { AppointmentStatus } from "./policy";

const at = (hhmm: string, day = "2026-11-25") => new Date(`${day}T${hhmm}:00-03:00`);
const ALL: AppointmentStatus[] = [
  "pending_approval",
  "reserved",
  "confirmed",
  "unconfirmed",
  "attended",
  "cancelled",
  "cancelled_late",
  "released",
  "rejected",
  "no_show",
];

describe("canMark (RF-1, RF-9, DA-3)", () => {
  it("caso 1: a las 15:59 no; a las 16:00 sí; a las 19:00 todavía sí", () => {
    const a = { status: "confirmed" as const, start: at("16:00") };
    expect(canMark(a, at("15:59"))).toEqual({ ok: false, error: "NOT_STARTED" });
    expect(canMark(a, new Date(at("16:00").getTime() - 1))).toEqual({ ok: false, error: "NOT_STARTED" });
    expect(canMark(a, at("16:00"))).toEqual({ ok: true, value: undefined });
    expect(canMark(a, at("19:00"))).toEqual({ ok: true, value: undefined });
  });

  it("caso 18 y 17: Reservado (el reloj no corrió) y Sin confirmar se marcan igual", () => {
    expect(canMark({ status: "reserved", start: at("16:00") }, at("16:05")).ok).toBe(true);
    expect(canMark({ status: "unconfirmed", start: at("16:00") }, at("16:05")).ok).toBe(true);
  });

  it("RF-9: los demás estados no se marcan, ni antes ni después del inicio", () => {
    const markable = new Set(["reserved", "confirmed", "unconfirmed"]);
    for (const status of ALL.filter((s) => !markable.has(s))) {
      expect(canMark({ status, start: at("16:00") }, at("17:00"))).toEqual({ ok: false, error: "NOT_MARKABLE" });
      expect(canMark({ status, start: at("16:00") }, at("15:00"))).toEqual({ ok: false, error: "NOT_MARKABLE" });
    }
  });
});

describe("canCorrect (RF-8, DA-4, caso 5)", () => {
  const markedAt = at("10:00", "2026-11-23"); // lunes

  it("el plazo es de 48 h", () => {
    expect(ATTENDANCE_POLICY.correctionHours).toBe(48);
  });

  it("caso 5: marca el lunes 10:00 → se corrige hasta el miércoles 10:00 inclusive", () => {
    for (const status of ["attended", "no_show"] as const) {
      expect(canCorrect({ status, markedAt }, at("10:00", "2026-11-23"))).toEqual({ ok: true, value: undefined });
      expect(canCorrect({ status, markedAt }, at("10:00", "2026-11-25"))).toEqual({ ok: true, value: undefined });
      const justAfter = new Date(at("10:00", "2026-11-25").getTime() + 1);
      expect(canCorrect({ status, markedAt }, justAfter)).toEqual({ ok: false, error: "CORRECTION_EXPIRED" });
      expect(canCorrect({ status, markedAt }, at("10:01", "2026-11-25"))).toEqual({ ok: false, error: "CORRECTION_EXPIRED" });
    }
  });

  it("sin marca no hay nada que corregir", () => {
    for (const status of ALL.filter((s) => s !== "attended" && s !== "no_show")) {
      expect(canCorrect({ status, markedAt: null }, at("10:00"))).toEqual({ ok: false, error: "NOT_MARKED" });
      expect(canCorrect({ status, markedAt }, at("10:00", "2026-11-23"))).toEqual({ ok: false, error: "NOT_MARKED" });
    }
    expect(canCorrect({ status: "attended", markedAt: null }, at("10:00"))).toEqual({ ok: false, error: "NOT_MARKED" });
  });
});

describe("approvalExpired (RF-15, caso 7, caso 24)", () => {
  const a = { status: "pending_approval" as const, start: at("18:00") };

  it("caso 7: a la 1 h exacta (17:00) vence; un instante antes, no", () => {
    expect(ATTENDANCE_POLICY.approvalDecisionLeadMinutes).toBe(60);
    expect(approvalExpired(a, new Date(at("17:00").getTime() - 1))).toBe(false);
    expect(approvalExpired(a, at("17:00"))).toBe(true);
    expect(approvalExpired(a, at("17:01"))).toBe(true);
    expect(approvalExpired(a, at("19:00"))).toBe(true);
  });

  it("solo vence lo que está Por aprobar", () => {
    for (const status of ALL.filter((s) => s !== "pending_approval")) {
      expect(approvalExpired({ status, start: at("18:00") }, at("17:30"))).toBe(false);
    }
  });
});

describe("statusOnApproval (RF-13, caso 8)", () => {
  it("caso 8: aprobada a las 16:58 una reserva de las 18:00 queda Reservado", () => {
    expect(statusOnApproval(at("18:00"), at("16:58"))).toBe("reserved");
  });

  it("si cambiaran los plazos y faltara menos de 1 h, nacería Confirmado (initialStatus de la 004)", () => {
    expect(statusOnApproval(at("18:00"), at("17:30"))).toBe("confirmed");
  });
});

describe("attendanceBase (RF-2, RF-3, P-17, caso 9)", () => {
  const turn = { serviceId: "corte", priceCents: 1_800_000 };

  it("mismo servicio: el precio base congelado al reservar, aunque hoy valga otra cosa", () => {
    expect(attendanceBase(turn, null)).toEqual({ serviceChanged: false, basePriceCents: 1_800_000 });
    expect(attendanceBase(turn, { id: "corte", priceCents: 1_900_000 })).toEqual({
      serviceChanged: false,
      basePriceCents: 1_800_000,
    });
  });

  it("caso 9: Corte $ 18.000 → Completo al precio de hoy, $ 20.000", () => {
    expect(attendanceBase(turn, { id: "completo", priceCents: 2_000_000 })).toEqual({
      serviceChanged: true,
      basePriceCents: 2_000_000,
    });
  });

  it("rechaza montos que no son centavos enteros no negativos (RNF-3)", () => {
    expect(() => attendanceBase({ serviceId: "corte", priceCents: 18_000.5 }, null)).toThrow();
    expect(() => attendanceBase(turn, { id: "completo", priceCents: -1 })).toThrow();
    expect(attendanceBase(turn, { id: "gratis", priceCents: 0 }).basePriceCents).toBe(0);
  });
});

describe("agendaTab (RF-22)", () => {
  it("cada estado va a su pestaña", () => {
    const tabs = Object.fromEntries(ALL.map((s) => [s, agendaTab(s)]));
    expect(tabs).toEqual({
      pending_approval: "upcoming",
      reserved: "upcoming",
      confirmed: "upcoming",
      unconfirmed: "upcoming",
      attended: "attended",
      cancelled: "cancelled_or_no_show",
      cancelled_late: "cancelled_or_no_show",
      released: "cancelled_or_no_show",
      rejected: "cancelled_or_no_show",
      no_show: "cancelled_or_no_show",
    });
  });
});

describe("currentAppointment (RF-25)", () => {
  const item = (id: string, status: AppointmentStatus, start: string, end: string) => ({
    id,
    status,
    start: at(start),
    end: at(end),
  });

  it("el activo en curso: desde el inicio inclusive hasta el fin exclusive", () => {
    const items = [item("a", "confirmed", "16:00", "16:30")];
    expect(currentAppointment(items, new Date(at("16:00").getTime() - 1))).toBeNull();
    expect(currentAppointment(items, at("16:00"))?.id).toBe("a");
    expect(currentAppointment(items, new Date(at("16:30").getTime() - 1))?.id).toBe("a");
    expect(currentAppointment(items, at("16:30"))).toBeNull();
  });

  it("el más temprano si hay varios, sin importar el orden del arreglo", () => {
    const items = [item("tarde", "reserved", "16:15", "16:45"), item("temprano", "unconfirmed", "16:00", "16:30")];
    expect(currentAppointment(items, at("16:20"))?.id).toBe("temprano");
  });

  it("ignora los marcados, cancelados y por aprobar", () => {
    const items = ALL.filter((s) => !["reserved", "confirmed", "unconfirmed"].includes(s)).map((s) =>
      item(s, s, "16:00", "16:30"),
    );
    expect(currentAppointment(items, at("16:10"))).toBeNull();
    expect(currentAppointment([], at("16:10"))).toBeNull();
  });
});

describe("unmarkedByDay (RF-26, caso 15)", () => {
  const now = at("09:00", "2026-11-25"); // miércoles

  it("cuenta por día local los activos de días anteriores a hoy, en orden", () => {
    const items = [
      { status: "confirmed" as const, start: at("16:00", "2026-11-24") },
      { status: "reserved" as const, start: at("10:00", "2026-11-23") },
      { status: "unconfirmed" as const, start: at("11:00", "2026-11-24") },
    ];
    expect(unmarkedByDay(items, now)).toEqual([
      { date: "2026-11-23", count: 1 },
      { date: "2026-11-24", count: 2 },
    ]);
  });

  it("caso 15: un turno de las 23:30 del lunes es del lunes, aunque en UTC sea martes", () => {
    const items = [{ status: "reserved" as const, start: at("23:30", "2026-11-23") }];
    expect(unmarkedByDay(items, now)).toEqual([{ date: "2026-11-23", count: 1 }]);
  });

  it("un turno de las 00:00 de hoy no es de un día anterior; el de las 00:00 de ayer sí", () => {
    const items = [
      { status: "reserved" as const, start: at("00:00", "2026-11-25") },
      { status: "reserved" as const, start: at("00:00", "2026-11-24") },
    ];
    expect(unmarkedByDay(items, now)).toEqual([{ date: "2026-11-24", count: 1 }]);
  });

  it("los marcados, cancelados y por aprobar no cuentan", () => {
    const items = ALL.filter((s) => !["reserved", "confirmed", "unconfirmed"].includes(s)).map((status) => ({
      status,
      start: at("10:00", "2026-11-24"),
    }));
    expect(unmarkedByDay(items, now)).toEqual([]);
  });
});

describe("overlapping (RF-4, caso 10)", () => {
  const other = (id: string, start: string, end: string) => ({ id, start: at(start), end: at(end) });

  it("caso 10: Corte 10:00 pasado a Claritos (10:00–12:00) choca con el turno de las 10:30", () => {
    const others = [other("juan", "10:30", "11:00"), other("luego", "12:00", "12:30"), other("antes", "09:30", "10:00")];
    expect(overlapping({ start: at("10:00"), end: at("12:00") }, others).map((o) => o.id)).toEqual(["juan"]);
  });

  it("tocarse en el borde no es superponerse; cubrir por dentro o por fuera sí; ordenados por inicio", () => {
    const others = [other("fuera", "09:00", "13:00"), other("dentro", "10:15", "10:45"), other("borde", "10:00", "10:01")];
    expect(overlapping({ start: at("10:00"), end: at("11:00") }, others).map((o) => o.id)).toEqual([
      "fuera",
      "borde",
      "dentro",
    ]);
    expect(overlapping({ start: at("10:01"), end: at("10:15") }, others).map((o) => o.id)).toEqual(["fuera"]);
  });
});

describe("historyCounts (RF-27)", () => {
  it("cuenta asistencias, faltas, cancelaciones tarde y reprogramaciones tarde del cliente", () => {
    const ev = (kind: string, actor: string, late: boolean) => ({ kind, actor, late });
    expect(
      historyCounts([
        { status: "attended", events: [ev("rescheduled", "customer", true), ev("attended", "barber", false)] },
        { status: "attended", events: [ev("rescheduled", "customer", false)] },
        { status: "no_show", events: [ev("rescheduled", "barber", true)] },
        { status: "cancelled_late", events: [ev("cancelled", "customer", true)] },
        { status: "cancelled", events: [] },
      ]),
    ).toEqual({ attended: 2, noShows: 1, lateCancels: 1, lateReschedules: 1 });
    expect(historyCounts([])).toEqual({ attended: 0, noShows: 0, lateCancels: 0, lateReschedules: 0 });
  });
});
