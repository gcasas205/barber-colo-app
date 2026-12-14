import { describe, expect, it } from "vitest";
import { localDate } from "@/shared/kernel";
import {
  barberNudge,
  canDecideUnconfirmed,
  CONFIRMATION_POLICY,
  confirmationDeadline,
  confirmationRequestAt,
  confirmCheck,
  confirmView,
  dailyJobDay,
  dueAction,
  reminderAt,
  tickIsStale,
  validateNoticeMinute,
  type DeadlineState,
  type NoticeSettings,
} from "./deadlines";

// Instantes fijos en hora de Buenos Aires (el desfase va escrito: no depende de la zona de la máquina).
const at = (hhmmss: string, day = THU) => new Date(`${day}T${hhmmss.length === 5 ? `${hhmmss}:00` : hhmmss}-03:00`);
const TUE = "2026-12-01";
const WED = "2026-12-02";
const THU = "2026-12-03"; // jueves 3 de diciembre de 2026
const FRI = "2026-12-04";

/** Turno de Corte del jueves a las 16:00, reservado el martes, sin marcas. */
function turno(over: Partial<DeadlineState> = {}): DeadlineState {
  return {
    status: "reserved",
    start: at("16:00"),
    end: at("16:30"),
    slotSetAt: at("10:00", TUE),
    reminderSentAt: null,
    confirmationRequestedAt: null,
    lateConfirmedAt: null,
    ...over,
  };
}

const S: NoticeSettings = { reminderMinute: 1200, dailySummaryMinute: 480 }; // 20:00 y 08:00

describe("CONFIRMATION_POLICY", () => {
  it("pedido 1 h antes (el mismo valor que RN-31), ventana de 30 min, reloj detenido a los 5 min", () => {
    expect(CONFIRMATION_POLICY).toEqual({ leadMinutes: 60, windowMinutes: 30, tickStaleMinutes: 5 });
  });
});

describe("reminderAt (RF-2, casos 2 y 23)", () => {
  it("a la hora configurada del día anterior, en Buenos Aires", () => {
    expect(reminderAt(at("16:00"), 1200)).toEqual(at("20:00", WED));
    expect(reminderAt(at("16:00"), 0)).toEqual(at("00:00", WED));
    expect(reminderAt(at("16:00"), 1425)).toEqual(at("23:45", WED));
  });

  it("caso 2: el turno del lunes se recuerda el domingo", () => {
    expect(reminderAt(at("10:00", "2026-12-07"), 1200)).toEqual(at("20:00", "2026-12-06"));
  });

  it("caso 23: turnos a las 23:30 y a las 00:00 toman el día anterior local (no el de UTC)", () => {
    expect(reminderAt(at("23:30"), 1200)).toEqual(at("20:00", WED));
    expect(reminderAt(at("00:00", FRI), 1200)).toEqual(at("20:00", THU));
  });

  it("fin de mes y de año: el turno del 1.º se recuerda el último día del mes anterior", () => {
    expect(reminderAt(at("10:00", "2027-01-01"), 1200)).toEqual(at("20:00", "2026-12-31"));
    expect(reminderAt(at("00:00", "2027-01-01"), 1200)).toEqual(at("20:00", "2026-12-31"));
    expect(reminderAt(at("10:00", "2026-12-01"), 1200)).toEqual(at("20:00", "2026-11-30"));
  });
});

describe("confirmationRequestAt y confirmationDeadline (RF-7, RF-8, D7-01)", () => {
  it("caso 3: el pedido sale 1 h antes del inicio, aunque el local abra después", () => {
    expect(confirmationRequestAt(at("16:00"))).toEqual(at("15:00"));
    expect(confirmationRequestAt(at("09:00"))).toEqual(at("08:00"));
  });

  it("turno a las 00:15: el pedido es a las 23:15 del día anterior", () => {
    expect(confirmationRequestAt(at("00:15", FRI))).toEqual(at("23:15", THU));
  });

  it("sin pedido no hay vencimiento", () => {
    expect(confirmationDeadline(turno())).toBeNull();
  });

  it("30 min desde que salió el pedido (casos 4 y 7), con tope en el inicio (caso 8)", () => {
    expect(confirmationDeadline(turno({ confirmationRequestedAt: at("15:00") }))).toEqual(at("15:30"));
    expect(confirmationDeadline(turno({ confirmationRequestedAt: at("15:20") }))).toEqual(at("15:50"));
    expect(confirmationDeadline(turno({ confirmationRequestedAt: at("15:30") }))).toEqual(at("16:00"));
    expect(confirmationDeadline(turno({ confirmationRequestedAt: at("15:45") }))).toEqual(at("16:00"));
  });
});

describe("dueAction: recordatorio del día anterior (RF-2 a RF-4)", () => {
  it("sale desde las 20:00:00 del día anterior hasta la medianoche", () => {
    expect(dueAction(turno(), S, at("19:59:59", WED))).toBeNull();
    expect(dueAction(turno(), S, at("20:00:00", WED))).toBe("remind");
    expect(dueAction(turno(), S, at("23:59:59", WED))).toBe("remind");
  });

  it("RF-4, caso 21: reloj detenido de 19:50 a 00:10, ese recordatorio ya no sale", () => {
    expect(dueAction(turno(), S, at("00:00", THU))).toBeNull();
    expect(dueAction(turno(), S, at("00:10", THU))).toBeNull();
  });

  it("dos días antes tampoco sale, aunque ya pasaron las 20:00", () => {
    expect(dueAction(turno(), S, at("21:00", TUE))).toBeNull();
  });

  it("una sola vez: con la marca puesta no se repite", () => {
    expect(dueAction(turno({ reminderSentAt: at("20:00", WED) }), S, at("20:01", WED))).toBeNull();
  });

  it("también a un Confirmado (RF-2), nunca a SinConfirmar, Liberado ni cancelados", () => {
    expect(dueAction(turno({ status: "confirmed" }), S, at("20:00", WED))).toBe("remind");
    for (const status of ["unconfirmed", "released", "cancelled", "cancelled_late"] as const) {
      expect(dueAction(turno({ status }), S, at("20:00", WED))).toBeNull();
    }
  });

  it("caso 1, RF-3: reservado a las 19:59 lo recibe; a las 20:00:00, no", () => {
    expect(dueAction(turno({ slotSetAt: at("19:59:59", WED) }), S, at("20:00", WED))).toBe("remind");
    expect(dueAction(turno({ slotSetAt: at("20:00:00", WED) }), S, at("20:00", WED))).toBeNull();
    expect(dueAction(turno({ slotSetAt: at("20:00:00", WED) }), S, at("20:05", WED))).toBeNull();
  });

  it("caso 2: el turno del lunes se recuerda el domingo a las 20:00", () => {
    const monday = turno({ start: at("10:00", "2026-12-07"), end: at("10:30", "2026-12-07") });
    expect(dueAction(monday, S, at("20:00", "2026-12-06"))).toBe("remind");
  });

  it("caso 20: Colo pasa el recordatorio a las 18:00 a las 19:00; salen enseguida, salvo los reservados desde las 18:00", () => {
    const s = { ...S, reminderMinute: 1080 };
    expect(dueAction(turno(), s, at("19:00", WED))).toBe("remind");
    expect(dueAction(turno({ slotSetAt: at("17:59", WED) }), s, at("19:00", WED))).toBe("remind");
    expect(dueAction(turno({ slotSetAt: at("18:00", WED) }), s, at("19:00", WED))).toBeNull();
  });

  it("caso 22: turno a las 00:15 con recordatorio a las 23:45: el pedido (23:15) gana y no hay recordatorio", () => {
    const late = { ...S, reminderMinute: 1425 };
    const t = turno({ start: at("00:15", FRI), end: at("00:45", FRI) });
    expect(dueAction(t, late, at("23:45", THU))).toBe("request_confirmation");
    expect(dueAction({ ...t, status: "confirmed" }, late, at("23:45", THU))).toBeNull();
  });

  it("el recordatorio deja de salir justo a la hora del pedido (RF-4)", () => {
    const t = turno({ status: "confirmed", start: at("00:15", FRI), end: at("00:45", FRI) });
    const s = { ...S, reminderMinute: 1380 }; // 23:00
    expect(dueAction(t, s, at("23:00", THU))).toBe("remind");
    expect(dueAction(t, s, at("23:14:59", THU))).toBe("remind");
    expect(dueAction(t, s, at("23:15:00", THU))).toBeNull();
  });

  it("caso 23: turnos a las 23:30 y a las 00:00 se recuerdan el día anterior local", () => {
    const t2330 = turno({ start: at("23:30"), end: at("23:59") });
    expect(dueAction(t2330, S, at("20:00", WED))).toBe("remind");
    expect(dueAction(t2330, S, at("20:00", THU))).toBeNull();
    const t0000 = turno({ start: at("00:00", FRI), end: at("00:30", FRI) });
    expect(dueAction({ ...t0000, status: "confirmed" }, S, at("20:00", THU))).toBe("remind");
    expect(dueAction({ ...t0000, status: "confirmed" }, S, at("22:59", THU))).toBe("remind");
    expect(dueAction({ ...t0000, status: "confirmed" }, S, at("23:00", THU))).toBeNull();
    expect(dueAction(t0000, S, at("20:00", WED))).toBeNull();
  });

  it("fin de mes y de año: el turno del 1 de enero se recuerda el 31 de diciembre", () => {
    const newYear = turno({ start: at("10:00", "2027-01-01"), end: at("10:30", "2027-01-01"), slotSetAt: at("10:00", "2026-12-20") });
    expect(dueAction(newYear, S, at("19:59", "2026-12-31"))).toBeNull();
    expect(dueAction(newYear, S, at("20:00", "2026-12-31"))).toBe("remind");
    expect(dueAction(newYear, S, at("00:00", "2027-01-01"))).toBeNull();
  });
});

describe("dueAction: pedido de confirmación (RF-7 a RF-9, RN-32)", () => {
  it("sale a las 15:00:00 exactas a un Reservado", () => {
    expect(dueAction(turno(), S, at("14:59:59"))).toBeNull();
    expect(dueAction(turno(), S, at("15:00:00"))).toBe("request_confirmation");
  });

  it("caso 4: reservado el mismo jueves a las 14:45, sin recordatorio y con pedido a las 15:00", () => {
    const t = turno({ slotSetAt: at("14:45") });
    expect(dueAction(t, S, at("14:50"))).toBeNull();
    expect(dueAction(t, S, at("15:00"))).toBe("request_confirmation");
  });

  it("RF-9, caso 5: un Confirmado nunca recibe pedido (tampoco el que nació Confirmado a las 15:10)", () => {
    const t = turno({ status: "confirmed", slotSetAt: at("15:10") });
    for (const time of ["15:10", "15:30", "15:59", "16:10"]) expect(dueAction(t, S, at(time))).toBeNull();
  });

  it("casos 7 y 8: con el reloj atrasado sale igual mientras no empezó", () => {
    expect(dueAction(turno(), S, at("15:20"))).toBe("request_confirmation");
    expect(dueAction(turno(), S, at("15:59:59"))).toBe("request_confirmation");
  });

  it("caso 9, D7-02: si ya empezó, no sale y queda Reservado", () => {
    expect(dueAction(turno(), S, at("16:00"))).toBeNull();
    expect(dueAction(turno(), S, at("16:10"))).toBeNull();
  });

  it("caso 18: reprogramado el jueves 15:10 a las 18:00, nuevo pedido a las 17:00 y sin recordatorio", () => {
    const t = turno({ start: at("18:00"), end: at("18:30"), slotSetAt: at("15:10") });
    expect(dueAction(t, S, at("15:10"))).toBeNull();
    expect(dueAction(t, S, at("16:59"))).toBeNull();
    expect(dueAction(t, S, at("17:00"))).toBe("request_confirmation");
  });

  it("caso 19: un Confirmado del jueves pasado el martes al viernes vuelve a recibir recordatorio y pedido", () => {
    const t = turno({ start: at("16:00", FRI), end: at("16:30", FRI), slotSetAt: at("11:00", TUE) });
    expect(dueAction(t, S, at("20:00", WED))).toBeNull();
    expect(dueAction(t, S, at("20:00", THU))).toBe("remind");
    expect(dueAction(t, S, at("15:00", FRI))).toBe("request_confirmation");
  });
});

describe("dueAction: vencimiento (RF-16, D7-01)", () => {
  const asked = (time: string) => turno({ reminderSentAt: at("20:00", WED), confirmationRequestedAt: at(time) });

  it("caso 6: a las 15:29:59 sigue abierta; a las 15:30:00 vence", () => {
    expect(dueAction(asked("15:00"), S, at("15:29:59"))).toBeNull();
    expect(dueAction(asked("15:00"), S, at("15:30:00"))).toBe("expire");
  });

  it("caso 7: pedido a las 15:20, vence a las 15:50", () => {
    expect(dueAction(asked("15:20"), S, at("15:49:59"))).toBeNull();
    expect(dueAction(asked("15:20"), S, at("15:50"))).toBe("expire");
  });

  it("caso 8: pedido a las 15:45, vence en el inicio", () => {
    expect(dueAction(asked("15:45"), S, at("15:59:59"))).toBeNull();
    expect(dueAction(asked("15:45"), S, at("16:00"))).toBe("expire");
  });

  it("caso 10: el reloj vuelve a las 16:10, ya empezado, y vence igual", () => {
    expect(dueAction(asked("15:00"), S, at("16:10"))).toBe("expire");
  });

  it("un Confirmado con pedido no vence", () => {
    expect(dueAction({ ...asked("15:00"), status: "confirmed" }, S, at("15:30"))).toBeNull();
  });

  it("caso 22: turno a las 00:15 con pedido a las 23:15 vence a las 23:45", () => {
    const t = turno({ start: at("00:15", FRI), end: at("00:45", FRI), confirmationRequestedAt: at("23:15", THU) });
    expect(dueAction(t, { ...S, reminderMinute: 1425 }, at("23:45", THU))).toBe("expire");
  });
});

describe("confirmCheck (RF-11 a RF-13, RF-15, D7-04)", () => {
  it("RF-12: antes de la hora del pedido, TOO_EARLY", () => {
    expect(confirmCheck(turno(), at("20:00", WED))).toBe("TOO_EARLY");
    expect(confirmCheck(turno(), at("14:59:59"))).toBe("TOO_EARLY");
  });

  it("desde la hora del pedido, aunque el reloj todavía no lo mandó, OK", () => {
    expect(confirmCheck(turno(), at("15:00"))).toBe("OK");
    expect(confirmCheck(turno(), at("15:59:59"))).toBe("OK");
  });

  it("caso 6: con el pedido de las 15:00, a las 15:29:59 OK y a las 15:30:00 LATE", () => {
    const t = turno({ confirmationRequestedAt: at("15:00") });
    expect(confirmCheck(t, at("15:29:59"))).toBe("OK");
    expect(confirmCheck(t, at("15:30:00"))).toBe("LATE");
  });

  it("Reservado desde el inicio: STARTED, haya salido o no el pedido", () => {
    expect(confirmCheck(turno(), at("16:00"))).toBe("STARTED");
    expect(confirmCheck(turno({ confirmationRequestedAt: at("15:00") }), at("16:00"))).toBe("STARTED");
  });

  it("RF-15: un Confirmado ya está confirmado", () => {
    expect(confirmCheck(turno({ status: "confirmed" }), at("15:10"))).toBe("ALREADY_CONFIRMED");
  });

  it("RF-13, caso 15: SinConfirmar responde LATE hasta el fin del turno", () => {
    const t = turno({ status: "unconfirmed", confirmationRequestedAt: at("15:00") });
    expect(confirmCheck(t, at("15:35"))).toBe("LATE");
    expect(confirmCheck(t, at("16:29:59"))).toBe("LATE");
    expect(confirmCheck(t, at("16:30"))).toBe("NOT_ACTIVE");
  });

  it("Liberado y cancelados: NOT_ACTIVE", () => {
    for (const status of ["released", "cancelled", "cancelled_late"] as const) {
      expect(confirmCheck(turno({ status }), at("15:10"))).toBe("NOT_ACTIVE");
    }
  });
});

describe("canDecideUnconfirmed (RF-17 a RF-19, D7-06)", () => {
  const unconfirmed = turno({ status: "unconfirmed" });

  it("Colo decide un SinConfirmar hasta el inicio (caso 13 sí, caso 14 no)", () => {
    expect(canDecideUnconfirmed(unconfirmed, at("15:40"))).toEqual({ ok: true, value: undefined });
    expect(canDecideUnconfirmed(unconfirmed, at("15:59:59"))).toEqual({ ok: true, value: undefined });
    expect(canDecideUnconfirmed(unconfirmed, at("16:00"))).toEqual({ ok: false, error: "STARTED" });
    expect(canDecideUnconfirmed(unconfirmed, at("16:01"))).toEqual({ ok: false, error: "STARTED" });
  });

  it("solo SinConfirmar (caso 17: si el cliente confirmó antes, el turno cambió)", () => {
    for (const status of ["reserved", "confirmed", "released", "cancelled"] as const) {
      expect(canDecideUnconfirmed(turno({ status }), at("15:40"))).toEqual({ ok: false, error: "NOT_UNCONFIRMED" });
      expect(canDecideUnconfirmed(turno({ status }), at("16:10"))).toEqual({ ok: false, error: "NOT_UNCONFIRMED" });
    }
  });
});

describe("confirmView (RF-12, RF-13, RF-30, RF-31)", () => {
  it("antes de la ventana, a qué hora se pide", () => {
    expect(confirmView(turno(), at("20:00", WED))).toEqual({ kind: "too_early", at: at("15:00") });
    expect(confirmView(turno(), at("14:59:59"))).toEqual({ kind: "too_early", at: at("15:00") });
  });

  it("con el pedido enviado, abierta hasta el vencimiento", () => {
    expect(confirmView(turno({ confirmationRequestedAt: at("15:00") }), at("15:00"))).toEqual({ kind: "open", until: at("15:30") });
    expect(confirmView(turno({ confirmationRequestedAt: at("15:20") }), at("15:49:59"))).toEqual({ kind: "open", until: at("15:50") });
    expect(confirmView(turno({ confirmationRequestedAt: at("15:45") }), at("15:50"))).toEqual({ kind: "open", until: at("16:00") });
  });

  it("si el reloj todavía no mandó el pedido, la ventana se cuenta desde ahora, con tope en el inicio (asumido)", () => {
    expect(confirmView(turno(), at("15:00"))).toEqual({ kind: "open", until: at("15:30") });
    expect(confirmView(turno(), at("15:10"))).toEqual({ kind: "open", until: at("15:40") });
    expect(confirmView(turno(), at("15:45"))).toEqual({ kind: "open", until: at("16:00") });
  });

  it("vencida (aunque el reloj no la procesó) o SinConfirmar: tarde, hasta el fin del turno", () => {
    expect(confirmView(turno({ confirmationRequestedAt: at("15:00") }), at("15:30"))).toEqual({ kind: "late" });
    expect(confirmView(turno({ status: "unconfirmed" }), at("15:35"))).toEqual({ kind: "late" });
    expect(confirmView(turno({ status: "unconfirmed" }), at("16:29:59"))).toEqual({ kind: "late" });
    expect(confirmView(turno({ status: "unconfirmed" }), at("16:30"))).toBeNull();
  });

  it("Confirmado: confirmado; Reservado empezado, Liberado y cancelados: nada", () => {
    expect(confirmView(turno({ status: "confirmed" }), at("10:00"))).toEqual({ kind: "confirmed" });
    expect(confirmView(turno(), at("16:00"))).toBeNull();
    expect(confirmView(turno({ confirmationRequestedAt: at("15:00") }), at("16:00"))).toBeNull();
    for (const status of ["released", "cancelled", "cancelled_late"] as const) expect(confirmView(turno({ status }), at("15:10"))).toBeNull();
  });
});

describe("barberNudge (RF-6, RF-10, D7-21)", () => {
  const noPush = (over: Partial<DeadlineState> = {}) => ({ ...turno(over), reachable: false, hasPhone: true });

  it("cliente sin avisos con celular: Recordar mientras el turno activo no empezó", () => {
    expect(barberNudge(noPush(), at("10:00", WED))).toBe("reminder");
    expect(barberNudge(noPush({ status: "confirmed" }), at("15:10"))).toBe("reminder");
    expect(barberNudge(noPush({ status: "unconfirmed" }), at("15:40"))).toBe("reminder");
    expect(barberNudge(noPush(), at("15:59:59"))).toBe("reminder");
    expect(barberNudge(noPush(), at("16:00"))).toBeNull();
  });

  it("RF-10, caso 26: Pedir confirmación mientras la ventana de un Reservado está abierta", () => {
    const asked = noPush({ confirmationRequestedAt: at("15:00") });
    expect(barberNudge(asked, at("15:00"))).toBe("confirm");
    expect(barberNudge(asked, at("15:29:59"))).toBe("confirm");
    expect(barberNudge(asked, at("15:30"))).toBe("reminder");
    expect(barberNudge({ ...asked, status: "confirmed" }, at("15:10"))).toBe("reminder");
  });

  it("nada si recibe avisos, si no tiene celular o si el turno no está activo", () => {
    expect(barberNudge({ ...noPush(), reachable: true }, at("10:00", WED))).toBeNull();
    expect(barberNudge({ ...noPush({ confirmationRequestedAt: at("15:00") }), reachable: true }, at("15:10"))).toBeNull();
    expect(barberNudge({ ...noPush(), hasPhone: false }, at("10:00", WED))).toBeNull();
    for (const status of ["released", "cancelled", "cancelled_late"] as const) {
      expect(barberNudge(noPush({ status }), at("10:00", WED))).toBeNull();
    }
  });
});

describe("dailyJobDay (RF-24, RF-25, caso 27)", () => {
  it("hoy, desde la hora indicada y hasta la medianoche", () => {
    expect(dailyJobDay(at("07:59:59"), 480)).toBeNull();
    expect(dailyJobDay(at("08:00"), 480)).toEqual(localDate(THU));
    expect(dailyJobDay(at("09:10"), 480)).toEqual(localDate(THU));
    expect(dailyJobDay(at("23:59"), 480)).toEqual(localDate(THU));
  });

  it("caso 27: si el reloj vuelve a las 00:05 del día siguiente, el de ayer no sale", () => {
    expect(dailyJobDay(at("00:05", FRI), 480)).toBeNull();
  });

  it("a las 00:00 con la hora en 00:00, y el día local al cambiar de año", () => {
    expect(dailyJobDay(at("00:00", FRI), 0)).toEqual(localDate(FRI));
    expect(dailyJobDay(at("20:00", "2026-12-31"), 1200)).toEqual(localDate("2026-12-31"));
    expect(dailyJobDay(at("23:59", "2026-12-31"), 1200)).toEqual(localDate("2026-12-31"));
    expect(dailyJobDay(at("00:00", "2027-01-01"), 1200)).toBeNull();
  });
});

describe("tickIsStale (RF-29, caso 29)", () => {
  it("detenido si nunca corrió o si pasaron más de 5 min", () => {
    expect(tickIsStale(null, at("10:00"))).toBe(true);
    expect(tickIsStale(at("10:00"), at("10:05:00"))).toBe(false);
    expect(tickIsStale(at("10:00"), new Date(at("10:05:00").getTime() + 1))).toBe(true);
    expect(tickIsStale(at("10:00"), at("10:06"))).toBe(true);
    expect(tickIsStale(at("10:00"), at("10:00"))).toBe(false);
  });
});

describe("validateNoticeMinute (RF-26)", () => {
  it("de 00:00 a 23:45, en pasos de 15 min", () => {
    for (const m of [0, 15, 480, 1200, 1425]) expect(validateNoticeMinute(m)).toEqual({ ok: true, value: m });
    for (const m of [-15, 1, 10, 1440, 1455, 7.5, Number.NaN]) {
      expect(validateNoticeMinute(m)).toEqual({ ok: false, error: "NOTICE_MINUTE" });
    }
  });
});
