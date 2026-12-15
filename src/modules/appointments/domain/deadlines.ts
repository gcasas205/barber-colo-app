import { addDays, err, instantAt, localDateOf, minuteOfDayOf, ok, type LocalDate, type MinuteOfDay, type Result } from "@/shared/kernel";
import { APPOINTMENT_POLICY, isActiveStatus, type AppointmentStatus } from "./policy";

/** Plazos de la spec 007 (RN-07, RN-08, RF-29). Fijos por ahora (D7-14). */
export const CONFIRMATION_POLICY = {
  /** El pedido sale 1 h antes del inicio: el mismo valor que decide si una reserva nace Confirmado (RN-31). */
  leadMinutes: APPOINTMENT_POLICY.confirmationLeadMinutes,
  /** Ventana para confirmar desde que sale el pedido, con tope en el inicio (D7-01). */
  windowMinutes: 30,
  /** Sin corridas del reloj por más que esto, la agenda avisa que está detenido. */
  tickStaleMinutes: 5,
} as const;

/** Horas configurables en Ajustes (RF-26, D7-20). */
export type NoticeSettings = { reminderMinute: MinuteOfDay; dailySummaryMinute: MinuteOfDay };

/** Lo que los plazos necesitan de un turno. `slotSetAt`: reserva o última reprogramación (RN-29, D7-11). */
export type DeadlineState = {
  status: AppointmentStatus;
  start: Date;
  end: Date;
  slotSetAt: Date;
  reminderSentAt: Date | null;
  confirmationRequestedAt: Date | null;
  lateConfirmedAt: Date | null;
};

const MINUTE = 60_000;
const plusMinutes = (d: Date, minutes: number) => new Date(d.getTime() + minutes * MINUTE);
const earliest = (a: Date, b: Date) => (a.getTime() <= b.getTime() ? a : b);

/** RF-2: a la hora del recordatorio del día anterior al turno, ambos en hora de Buenos Aires. */
export function reminderAt(start: Date, reminderMinute: MinuteOfDay): Date {
  return instantAt(addDays(localDateOf(start), -1), reminderMinute);
}

/** RF-7: 1 h antes del inicio (aritmética de minutos: no cambia de día por la zona). */
export function confirmationRequestAt(start: Date): Date {
  return plusMinutes(start, -CONFIRMATION_POLICY.leadMinutes);
}

/** 30 min desde que salió el pedido, con tope en el inicio (RF-8). Sin pedido no hay vencimiento (D7-01). */
export function confirmationDeadline(a: Pick<DeadlineState, "start" | "confirmationRequestedAt">): Date | null {
  return a.confirmationRequestedAt ? windowEnd(a.confirmationRequestedAt, a.start) : null;
}

const windowEnd = (requestedAt: Date, start: Date) => earliest(plusMinutes(requestedAt, CONFIRMATION_POLICY.windowMinutes), start);

const reached = (now: Date, moment: Date) => now.getTime() >= moment.getTime();

export type DueAction = "remind" | "request_confirmation" | "expire";

/**
 * Qué le toca ahora al turno según el reloj (plan §3). Solo mira Reservado y Confirmado: un turno de la 008 por
 * aprobar nunca recibe recordatorio ni pedido.
 */
export function dueAction(a: DeadlineState, s: NoticeSettings, now: Date): DueAction | null {
  const requestAt = confirmationRequestAt(a.start);
  if (a.status === "reserved") {
    const deadline = confirmationDeadline(a);
    // Caso 10: vence aunque ya haya empezado.
    if (deadline) return reached(now, deadline) ? "expire" : null;
    // RN-32, RF-8; caso 9: después del inicio, nada (queda Reservado, D7-02).
    if (reached(now, requestAt) && !reached(now, a.start)) return "request_confirmation";
  }
  if (a.status !== "reserved" && a.status !== "confirmed") return null;
  return remindIsDue(a, s, now, requestAt) ? "remind" : null;
}

function remindIsDue(a: DeadlineState, s: NoticeSettings, now: Date, requestAt: Date): boolean {
  if (a.reminderSentAt) return false;
  const at = reminderAt(a.start, s.reminderMinute);
  return (
    reached(now, at) &&
    a.slotSetAt.getTime() < at.getTime() && // RF-3: reservado o movido a la hora exacta, no
    localDateOf(now) === addDays(localDateOf(a.start), -1) && // RF-4: solo el día anterior
    !reached(now, requestAt) // RF-4, caso 22: nunca después del pedido
  );
}

export type ConfirmCheck = "OK" | "ALREADY_CONFIRMED" | "LATE" | "TOO_EARLY" | "STARTED" | "NOT_ACTIVE";

/** ¿Puede el cliente confirmar ahora? (RF-11 a RF-13, RF-15, D7-04). */
export function confirmCheck(a: DeadlineState, now: Date): ConfirmCheck {
  switch (a.status) {
    case "confirmed":
      return "ALREADY_CONFIRMED";
    case "unconfirmed":
      return reached(now, a.end) ? "NOT_ACTIVE" : "LATE";
    case "reserved":
      return reservedCheck(a, now);
    default:
      return "NOT_ACTIVE";
  }
}

function reservedCheck(a: DeadlineState, now: Date): ConfirmCheck {
  if (reached(now, a.start)) return "STARTED";
  if (!reached(now, confirmationRequestAt(a.start))) return "TOO_EARLY";
  const deadline = confirmationDeadline(a);
  // Caso 6: vencida aunque el reloj todavía no la procesó. Sin pedido, el cliente se adelanta al reloj: OK.
  return deadline && reached(now, deadline) ? "LATE" : "OK";
}

/** Mantener o Liberar: solo un SinConfirmar que no empezó (RF-17 a RF-19, D7-06). */
export function canDecideUnconfirmed(
  a: Pick<DeadlineState, "status" | "start">,
  now: Date,
): Result<void, "NOT_UNCONFIRMED" | "STARTED"> {
  if (a.status !== "unconfirmed") return err("NOT_UNCONFIRMED");
  return reached(now, a.start) ? err("STARTED") : ok(undefined);
}

export type ConfirmView = { kind: "too_early"; at: Date } | { kind: "open"; until: Date } | { kind: "late" } | { kind: "confirmed" } | null;

/** Lo que muestran /turnos y /t sobre la confirmación (RF-12, RF-13, RF-30, RF-31). */
export function confirmView(a: DeadlineState, now: Date): ConfirmView {
  switch (confirmCheck(a, now)) {
    case "ALREADY_CONFIRMED":
      return { kind: "confirmed" };
    case "LATE":
      return { kind: "late" };
    case "TOO_EARLY":
      return { kind: "too_early", at: confirmationRequestAt(a.start) };
    case "OK":
      // Si el reloj todavía no mandó el pedido, la ventana contaría desde ahora (asumido en la T1).
      return { kind: "open", until: windowEnd(a.confirmationRequestedAt ?? now, a.start) };
    default:
      return null;
  }
}

export type Nudge = "reminder" | "confirm" | null;

/**
 * Botón de WhatsApp en la agenda para un cliente sin avisos con celular (RF-6, RF-10, D7-21): "Pedir confirmación"
 * con la ventana abierta de un Reservado; si no, "Recordar" mientras el turno activo no empezó.
 */
export function barberNudge(a: DeadlineState & { reachable: boolean; hasPhone: boolean }, now: Date): Nudge {
  if (a.reachable || !a.hasPhone || !isActiveStatus(a.status) || reached(now, a.start)) return null;
  const deadline = confirmationDeadline(a);
  return a.status === "reserved" && deadline && !reached(now, deadline) ? "confirm" : "reminder";
}

/** Avisos de día fijo (RF-5, RF-24, RF-25): hoy, si ya pasó esa hora local; nunca el día anterior (D7-12). */
export function dailyJobDay(now: Date, minute: MinuteOfDay): LocalDate | null {
  return minuteOfDayOf(now) >= minute ? localDateOf(now) : null;
}

/** RF-29: el reloj está detenido si nunca corrió o si su última corrida fue hace más de 5 min. */
export function tickIsStale(lastTickAt: Date | null, now: Date): boolean {
  return !lastTickAt || now.getTime() > plusMinutes(lastTickAt, CONFIRMATION_POLICY.tickStaleMinutes).getTime();
}

const NOTICE_MINUTE_STEP = 15;
const LAST_NOTICE_MINUTE = 1425; // 23:45

/** RF-26: horas de 00:00 a 23:45 en pasos de 15 min. */
export function validateNoticeMinute(m: number): Result<MinuteOfDay, "NOTICE_MINUTE"> {
  const valid = Number.isInteger(m) && m >= 0 && m <= LAST_NOTICE_MINUTE && m % NOTICE_MINUTE_STEP === 0;
  return valid ? ok(m) : err("NOTICE_MINUTE");
}
