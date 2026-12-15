import { err, ok, type Result } from "@/shared/kernel";

/** Reglas de Turnos de la spec 004 (RN-10, RN-31, RN-33, P-14). */
export const APPOINTMENT_POLICY = {
  /** Plazo para cancelar o reprogramar sin que quede como tarde (RN-10). */
  lateThresholdMinutes: 240,
  /** Margen para corregir un error después de reservar (RN-33, RF-39). */
  correctionMinutes: 10,
  /** Con menos de esto, la reserva nace Confirmado (RN-31). */
  confirmationLeadMinutes: 60,
  /** Reprogramaciones del cliente por turno (I-7b). */
  maxCustomerReschedules: 2,
  reasonLength: { min: 3, max: 200 },
} as const;

/**
 * Máquina de estados de las specs 007 y 008 (RF-1): activos Por aprobar, Reservado, Confirmado y SinConfirmar
 * (ocupan el horario); finales Cancelado, CanceladoTarde, Liberado, Rechazado, Asistió y Faltó (estos dos se
 * corrigen entre sí dentro de las 48 h, P-06).
 */
export type ActiveStatus = "pending_approval" | "reserved" | "confirmed" | "unconfirmed";
export type MarkStatus = "attended" | "no_show";
export type AppointmentStatus = ActiveStatus | MarkStatus | "cancelled" | "cancelled_late" | "released" | "rejected";

/** La única lista de estados activos (ocupan el horario, D7-22; la 008 suma Por aprobar, RF-11). */
export const ACTIVE_STATUSES: readonly ActiveStatus[] = ["pending_approval", "reserved", "confirmed", "unconfirmed"];

export function isActiveStatus(s: AppointmentStatus): s is ActiveStatus {
  return (ACTIVE_STATUSES as readonly AppointmentStatus[]).includes(s);
}

/**
 * Spec 007: los que reciben recordatorio y pedido de confirmación (el reloj los mira). SinConfirmar ya pasó por el
 * pedido; Por aprobar (008) nunca lo recibe.
 */
export const DEADLINE_STATUSES = ["reserved", "confirmed"] as const satisfies readonly ActiveStatus[];

const CANCELLED = ["cancelled", "cancelled_late"] as const;

const MARKS = ["attended", "no_show"] as const;

/**
 * Transiciones de las specs 007 y 008. Los estados finales no salen, salvo la corrección Asistió ↔ Faltó (P-06).
 * Por aprobar: aprobar (Reservado o Confirmado), rechazar o vencer, cancelar y reprogramar (sigue Por aprobar).
 */
const TRANSITIONS: Readonly<Record<AppointmentStatus, readonly AppointmentStatus[]>> = {
  pending_approval: ["pending_approval", "reserved", "confirmed", "rejected", "cancelled"],
  reserved: ["confirmed", "unconfirmed", "reserved", ...CANCELLED, ...MARKS],
  confirmed: ["reserved", "confirmed", ...CANCELLED, ...MARKS],
  unconfirmed: ["confirmed", "released", "reserved", ...CANCELLED, ...MARKS],
  attended: ["no_show"],
  no_show: ["attended"],
  cancelled: [],
  cancelled_late: [],
  released: [],
  rejected: [],
};

export function canTransition(from: AppointmentStatus, to: AppointmentStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

const MINUTE = 60_000;

/**
 * RF-8 (007): con menos de 1 h nace Confirmado (reservar en ese momento ya es confirmar). RF-11 (008): si el
 * cliente requiere aprobación, nace Por aprobar.
 */
export function initialStatus(
  start: Date,
  now: Date,
  eligibility: "normal" | "requires_approval" = "normal",
): "pending_approval" | "reserved" | "confirmed" {
  if (eligibility === "requires_approval") return "pending_approval";
  return start.getTime() - now.getTime() < APPOINTMENT_POLICY.confirmationLeadMinutes * MINUTE ? "confirmed" : "reserved";
}

/** Un turno es "futuro" mientras no terminó (clarificación 2). */
export const isUpcoming = (a: { end: Date }, now: Date) => a.end.getTime() > now.getTime();

/**
 * Cancelar o reprogramar ahora, ¿es a tiempo o tarde? Con 4 h o más, o dentro de los 10 min siguientes a
 * reservar, es a tiempo (RF-14, RF-17). Desde el inicio ya no se puede (RF-19).
 */
export function changeTiming(a: { start: Date; bookedAt: Date }, now: Date): "on_time" | "late" | "started" {
  const t = now.getTime();
  if (t >= a.start.getTime()) return "started";
  if (t - a.bookedAt.getTime() <= APPOINTMENT_POLICY.correctionMinutes * MINUTE) return "on_time";
  return a.start.getTime() - t >= APPOINTMENT_POLICY.lateThresholdMinutes * MINUTE ? "on_time" : "late";
}

/** RF-18, RF-19. */
export function customerCanReschedule(
  a: { start: Date; customerReschedules: number },
  now: Date,
): Result<void, "RESCHEDULE_LIMIT" | "STARTED"> {
  if (now.getTime() >= a.start.getTime()) return err("STARTED");
  if (a.customerReschedules >= APPOINTMENT_POLICY.maxCustomerReschedules) return err("RESCHEDULE_LIMIT");
  return ok(undefined);
}

/** RF-24, RF-25: el motivo de Colo es obligatorio y le llega al cliente. */
export function validateBarberReason(raw: string): Result<string, "REASON_LENGTH"> {
  const text = raw.trim().replace(/\s+/g, " ");
  const { min, max } = APPOINTMENT_POLICY.reasonLength;
  return text.length < min || text.length > max ? err("REASON_LENGTH") : ok(text);
}
