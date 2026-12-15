import { describe, expect, it } from "vitest";
import {
  ACTIVE_STATUSES,
  canTransition,
  changeTiming,
  customerCanReschedule,
  initialStatus,
  isActiveStatus,
  isUpcoming,
  validateBarberReason,
  type AppointmentStatus,
} from "./policy";

const at = (hhmm: string, day = "2026-11-25") => new Date(`${day}T${hhmm}:00-03:00`);
const appt = (start: string, bookedAt: string, extra: Partial<{ end: string; reschedules: number }> = {}) => ({
  start: at(start),
  end: at(extra.end ?? start.replace(/^(\d\d)/, (h) => String(Number(h) + 1).padStart(2, "0"))),
  bookedAt: at(bookedAt),
  customerReschedules: extra.reschedules ?? 0,
});

describe("initialStatus (RF-8, RN-31, caso 8)", () => {
  it("con menos de 1 h nace Confirmado; con 1 h o más, Reservado", () => {
    expect(initialStatus(at("16:00"), at("15:20"))).toBe("confirmed");
    expect(initialStatus(at("16:00"), at("15:00"))).toBe("reserved");
    expect(initialStatus(at("16:00"), at("13:00"))).toBe("reserved");
  });
});

describe("changeTiming (RF-14, RF-15, RF-17, RF-19)", () => {
  it("caso 5: exactamente 4 h antes no es tarde", () => {
    expect(changeTiming(appt("16:00", "09:00"), at("12:00"))).toBe("on_time");
    expect(changeTiming(appt("16:00", "09:00"), at("12:01"))).toBe("late");
  });

  it("caso 4: dentro de los 10 min siguientes a reservar no es tarde, aunque falten menos de 4 h", () => {
    expect(changeTiming(appt("11:00", "08:00"), at("08:09"))).toBe("on_time");
    expect(changeTiming(appt("11:00", "08:00"), at("08:10"))).toBe("on_time");
    expect(changeTiming(appt("11:00", "08:00"), at("08:11"))).toBe("late");
  });

  it("caso 3: reservado a las 15:20 para las 16:00, cancelar a las 15:25 está en el margen", () => {
    expect(changeTiming(appt("16:00", "15:20"), at("15:25"))).toBe("on_time");
  });

  it("RF-19: desde el inicio ya no se puede", () => {
    expect(changeTiming(appt("16:00", "09:00"), at("16:00"))).toBe("started");
  });
});

describe("isUpcoming (clarificación 2)", () => {
  it("cuenta mientras no terminó", () => {
    const a = appt("16:00", "09:00", { end: "16:30" });
    expect(isUpcoming(a, at("16:29"))).toBe(true);
    expect(isUpcoming(a, at("16:30"))).toBe(false);
  });
});

describe("customerCanReschedule (RF-18, RF-19, caso 7)", () => {
  it("hasta 2 veces y antes de empezar", () => {
    expect(customerCanReschedule(appt("16:00", "09:00", { reschedules: 1 }), at("10:00"))).toEqual({ ok: true, value: undefined });
    expect(customerCanReschedule(appt("16:00", "09:00", { reschedules: 2 }), at("10:00"))).toEqual({ ok: false, error: "RESCHEDULE_LIMIT" });
    expect(customerCanReschedule(appt("16:00", "09:00"), at("16:00"))).toEqual({ ok: false, error: "STARTED" });
  });
});

describe("validateBarberReason (RF-24, RF-25)", () => {
  it("obligatorio, de 3 a 200 caracteres, sin espacios de más", () => {
    expect(validateBarberReason("  Me enfermé  ")).toEqual({ ok: true, value: "Me enfermé" });
    expect(validateBarberReason("ok")).toEqual({ ok: false, error: "REASON_LENGTH" });
    expect(validateBarberReason("x".repeat(201))).toEqual({ ok: false, error: "REASON_LENGTH" });
  });
});

describe("largo del motivo de Colo (ub-mode)", () => {
  it("de 3 a 200 caracteres", () => {
    expect(validateBarberReason("abc")).toEqual({ ok: true, value: "abc" });
    expect(validateBarberReason("ab").ok).toBe(false);
    expect(validateBarberReason("a".repeat(200)).ok).toBe(true);
    expect(validateBarberReason("a".repeat(201)).ok).toBe(false);
  });
});

describe("estados de la 007 y la 008 (RF-1, D7-22, RF-11)", () => {
  it("activos: Por aprobar, Reservado, Confirmado y SinConfirmar; los finales no", () => {
    expect(ACTIVE_STATUSES).toEqual(["pending_approval", "reserved", "confirmed", "unconfirmed"]);
    for (const s of ["pending_approval", "reserved", "confirmed", "unconfirmed"] as const) expect(isActiveStatus(s)).toBe(true);
    for (const s of ["cancelled", "cancelled_late", "released", "rejected", "attended", "no_show"] as const) {
      expect(isActiveStatus(s)).toBe(false);
    }
  });

  it("RF-11: quien requiere aprobación nace Por aprobar aunque falte menos de 1 h", () => {
    expect(initialStatus(at("16:00"), at("13:00"), "requires_approval")).toBe("pending_approval");
    expect(initialStatus(at("16:00"), at("15:30"), "requires_approval")).toBe("pending_approval");
    expect(initialStatus(at("16:00"), at("13:00"), "normal")).toBe("reserved");
  });

  // La tabla de la máquina de estados de las specs 007 y 008.
  const allowed: [AppointmentStatus, AppointmentStatus][] = [
    ["reserved", "confirmed"], // confirma en la ventana o reprograma a menos de 1 h
    ["reserved", "unconfirmed"], // vence la ventana
    ["reserved", "reserved"], // reprogramar
    ["reserved", "cancelled"],
    ["reserved", "cancelled_late"],
    ["confirmed", "reserved"], // reprogramar a 1 h o más
    ["confirmed", "confirmed"], // reprogramar a menos de 1 h (asumido)
    ["confirmed", "cancelled"],
    ["confirmed", "cancelled_late"],
    ["unconfirmed", "confirmed"], // Colo mantiene o reprograma a menos de 1 h
    ["unconfirmed", "released"], // Colo libera
    ["unconfirmed", "reserved"], // reprogramar a 1 h o más
    ["unconfirmed", "cancelled"],
    ["unconfirmed", "cancelled_late"],
    // Spec 008.
    ["pending_approval", "pending_approval"], // reprogramar sigue Por aprobar (DA-14)
    ["pending_approval", "reserved"], // aprobar
    ["pending_approval", "confirmed"], // aprobar (si cambian los plazos)
    ["pending_approval", "rejected"], // rechazar o vencer
    ["pending_approval", "cancelled"], // cancelar nunca es tarde (DA-15)
    ["reserved", "attended"],
    ["reserved", "no_show"],
    ["confirmed", "attended"],
    ["confirmed", "no_show"],
    ["unconfirmed", "attended"], // P-09, caso 17
    ["unconfirmed", "no_show"],
    ["attended", "no_show"], // corrección (P-06)
    ["no_show", "attended"],
  ];
  const statuses: AppointmentStatus[] = [
    "pending_approval",
    "reserved",
    "confirmed",
    "unconfirmed",
    "cancelled",
    "cancelled_late",
    "released",
    "rejected",
    "attended",
    "no_show",
  ];
  const pairs = statuses.flatMap((from) => statuses.map((to) => [from, to] as [AppointmentStatus, AppointmentStatus]));

  it.each(pairs)("canTransition %s → %s según la tabla", (from, to) => {
    const expected = allowed.some(([f, t]) => f === from && t === to);
    expect(canTransition(from, to)).toBe(expected);
  });

  it("los estados finales no salen; Liberado no vuelve a activo; el sistema nunca libera solo desde Reservado", () => {
    expect(canTransition("released", "reserved")).toBe(false);
    expect(canTransition("reserved", "released")).toBe(false);
    expect(canTransition("confirmed", "unconfirmed")).toBe(false);
    expect(canTransition("unconfirmed", "unconfirmed")).toBe(false);
  });
});
