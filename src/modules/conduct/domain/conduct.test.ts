import { describe, expect, it } from "vitest";
import {
  consecutiveNoShows,
  earliestStart,
  eligibility,
  NO_SHOW_POLICY,
  validateBlockNote,
  type Mark,
} from "./conduct";

const at = (hhmm: string, day = "2026-11-25") => new Date(`${day}T${hhmm}:00-03:00`);
const attended = (day: string): Mark => ({ start: at("10:00", day), outcome: "attended" });
const noShow = (day: string, hhmm = "10:00"): Mark => ({ start: at(hhmm, day), outcome: "no_show" });

describe("consecutiveNoShows (RF-6, DA-2)", () => {
  it("sin marcas, o solo con asistencias, no hay faltas", () => {
    expect(consecutiveNoShows([])).toBe(0);
    expect(consecutiveNoShows([attended("2026-11-20"), attended("2026-11-21")])).toBe(0);
  });

  it("si nunca asistió, cuentan todas sus faltas", () => {
    expect(consecutiveNoShows([noShow("2026-11-20"), noShow("2026-11-21"), noShow("2026-11-22")])).toBe(3);
  });

  it("caso 2: Faltó, Faltó, Asistió, Faltó → 1", () => {
    const marks = [noShow("2026-11-20"), noShow("2026-11-21"), attended("2026-11-22"), noShow("2026-11-23")];
    expect(consecutiveNoShows(marks)).toBe(1);
  });

  it("caso 3: las cancelaciones no son marcas, no cortan la racha", () => {
    // Faltó, Faltó, (cancelación tarde: no llega como marca), Faltó.
    expect(consecutiveNoShows([noShow("2026-11-20"), noShow("2026-11-21"), noShow("2026-11-23")])).toBe(3);
  });

  it("caso 4: cuenta la hora del turno, no el orden de la marca (arreglo desordenado)", () => {
    // Colo marcó primero Asistió el de hoy y después Faltó el de ayer.
    expect(consecutiveNoShows([attended("2026-11-25"), noShow("2026-11-24")])).toBe(0);
    expect(consecutiveNoShows([noShow("2026-11-26"), attended("2026-11-25"), noShow("2026-11-24")])).toBe(1);
  });

  it("una falta a la misma hora que la última asistencia no cuenta (solo las posteriores)", () => {
    expect(consecutiveNoShows([noShow("2026-11-25"), attended("2026-11-25")])).toBe(0);
    expect(consecutiveNoShows([noShow("2026-11-25", "10:01"), attended("2026-11-25")])).toBe(1);
  });

  it("toma la asistencia más nueva aunque haya otras más viejas después en el arreglo", () => {
    const marks = [attended("2026-11-24"), noShow("2026-11-23"), attended("2026-11-10"), noShow("2026-11-25")];
    expect(consecutiveNoShows(marks)).toBe(1);
  });
});

describe("eligibility (I-13, RF-19, P-16)", () => {
  it("el umbral es 3 faltas seguidas (RN-16)", () => {
    expect(NO_SHOW_POLICY.approvalThreshold).toBe(3);
  });

  it("normal con menos de 3 faltas; requiere aprobación desde 3", () => {
    const base = { blocked: false, holderBlocked: false };
    expect(eligibility({ ...base, consecutiveNoShows: 0 })).toBe("normal");
    expect(eligibility({ ...base, consecutiveNoShows: 2 })).toBe("normal");
    expect(eligibility({ ...base, consecutiveNoShows: 3 })).toBe("requires_approval");
    expect(eligibility({ ...base, consecutiveNoShows: 7 })).toBe("requires_approval");
  });

  it("bloqueado gana sobre la aprobación, propio o del titular (caso 12)", () => {
    expect(eligibility({ blocked: true, holderBlocked: false, consecutiveNoShows: 0 })).toBe("blocked");
    expect(eligibility({ blocked: false, holderBlocked: true, consecutiveNoShows: 0 })).toBe("blocked");
    expect(eligibility({ blocked: true, holderBlocked: false, consecutiveNoShows: 5 })).toBe("blocked");
    expect(eligibility({ blocked: false, holderBlocked: true, consecutiveNoShows: 5 })).toBe("blocked");
  });
});

describe("earliestStart (RF-11, caso 6)", () => {
  const notice = { minNoticeMinutes: 30, approvalMinNoticeMinutes: 120 };

  it("normal: ahora + la anticipación común", () => {
    expect(earliestStart("normal", at("14:00"), notice)).toEqual(at("14:30"));
  });

  it("caso 6: con aprobación, a las 14:00 el primero es 16:00 (16:00 sí, 15:45 no)", () => {
    const first = earliestStart("requires_approval", at("14:00"), notice);
    expect(first).toEqual(at("16:00"));
    expect(at("15:45").getTime() < first.getTime()).toBe(true);
  });

  it("con aprobación nunca es antes que la anticipación común", () => {
    const big = { minNoticeMinutes: 180, approvalMinNoticeMinutes: 120 };
    expect(earliestStart("requires_approval", at("14:00"), big)).toEqual(at("17:00"));
  });

  it("cruza la medianoche local sin problema", () => {
    expect(earliestStart("requires_approval", at("23:00"), notice)).toEqual(at("01:00", "2026-11-26"));
  });
});

describe("validateBlockNote (RF-18)", () => {
  it("vacía o solo espacios → sin nota", () => {
    expect(validateBlockNote("")).toEqual({ ok: true, value: null });
    expect(validateBlockNote("   \n ")).toEqual({ ok: true, value: null });
  });

  it("limpia los espacios y acepta de 3 a 200 caracteres", () => {
    expect(validateBlockNote("  no   paga  ")).toEqual({ ok: true, value: "no paga" });
    expect(validateBlockNote("abc")).toEqual({ ok: true, value: "abc" });
    expect(validateBlockNote("x".repeat(200))).toEqual({ ok: true, value: "x".repeat(200) });
  });

  it("menos de 3 o más de 200 → NOTE_LENGTH", () => {
    expect(validateBlockNote("ok")).toEqual({ ok: false, error: "NOTE_LENGTH" });
    expect(validateBlockNote("x".repeat(201))).toEqual({ ok: false, error: "NOTE_LENGTH" });
  });
});
