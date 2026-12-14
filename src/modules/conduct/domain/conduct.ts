import { err, ok, type Result } from "@/shared/kernel";

/**
 * Reglas de Conducta de la spec 008 (RN-16, DA-5). Las 2 h para reservas que requieren aprobación (P-04) no van
 * acá: se leen de `schedule_settings.approval_min_notice_minutes`.
 */
export const NO_SHOW_POLICY = {
  /** Faltas seguidas desde las que las reservas las aprueba Colo (RN-16). */
  approvalThreshold: 3,
  /** Largo de la nota del bloqueo (RF-18). */
  noteLength: { min: 3, max: 200 },
} as const;

/** Un turno marcado del cliente: lo que Turnos le pasa a Conducta (Conducta no lee tablas de Turnos). */
export type Mark = { start: Date; outcome: "attended" | "no_show" };

/**
 * RF-6, DA-2: cantidad de Faltó con inicio posterior al del último Asistió (o todas, si nunca asistió). Ordena por
 * la hora del turno, no por el orden del arreglo ni por la hora de la marca (caso 4).
 */
export function consecutiveNoShows(marks: readonly Mark[]): number {
  // Sin asistencias, Math.max() da -Infinity y cuentan todas. Después del último Asistió solo puede haber Faltó.
  const lastAttended = Math.max(...marks.filter((m) => m.outcome === "attended").map((m) => m.start.getTime()));
  return marks.filter((m) => m.start.getTime() > lastAttended).length;
}

export type Eligibility = "normal" | "requires_approval" | "blocked";

/** I-13, RF-19, P-16: bloqueado (propio o del titular) > faltas seguidas ≥ umbral > normal. */
export function eligibility(i: { blocked: boolean; holderBlocked: boolean; consecutiveNoShows: number }): Eligibility {
  if (i.blocked || i.holderBlocked) return "blocked";
  return i.consecutiveNoShows >= NO_SHOW_POLICY.approvalThreshold ? "requires_approval" : "normal";
}

const MINUTE = 60_000;

/**
 * RF-11: el primer inicio que se le puede ofrecer (a la anticipación exacta, sí). Con aprobación, la mayor de las
 * dos anticipaciones de los ajustes. Un bloqueado no reserva: no tiene primer horario (lo frena el que llama).
 */
export function earliestStart(
  e: Exclude<Eligibility, "blocked">,
  now: Date,
  notice: { minNoticeMinutes: number; approvalMinNoticeMinutes: number },
): Date {
  const minutes =
    e === "requires_approval" ? Math.max(notice.minNoticeMinutes, notice.approvalMinNoticeMinutes) : notice.minNoticeMinutes;
  return new Date(now.getTime() + minutes * MINUTE);
}

/** RF-18: nota opcional del bloqueo, solo para Colo. Vacía → null; si no, de 3 a 200 caracteres. */
export function validateBlockNote(raw: string): Result<string | null, "NOTE_LENGTH"> {
  const text = raw.trim().replace(/\s+/g, " ");
  if (text === "") return ok(null);
  const { min, max } = NO_SHOW_POLICY.noteLength;
  return text.length < min || text.length > max ? err("NOTE_LENGTH") : ok(text);
}
