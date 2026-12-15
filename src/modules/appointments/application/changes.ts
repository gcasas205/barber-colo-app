import { err, ok, type Result } from "@/shared/kernel";
import { changeTiming, customerCanReschedule, initialStatus } from "../domain/policy";
import type { Appointment, AppointmentsTx } from "./ports";
import { eligibilityWithNotice } from "./approval";
import { endOf, isOffered } from "./slots";

const MINUTE = 60_000;
const isPending = (a: Appointment) => a.status === "pending_approval";

export type ChangeError = "NOT_ALLOWED" | "NOT_FOUND" | "STARTED" | "CONFIRM_LATE";

/**
 * RF-14, RF-15, RF-19 de la 004: el cliente cancela un turno activo (ya bloqueado). Lo usan la app y el enlace
 * (spec 005, RF-12; ahí `userId` es null: no hay sesión). Al cancelar, el enlace deja de existir (plan §2).
 */
export async function cancelCore(
  tx: AppointmentsTx,
  a: Appointment,
  userId: string | null,
  confirmLate: boolean,
  now: Date,
): Promise<Result<{ late: boolean }, ChangeError>> {
  const timing = changeTiming(a, now);
  if (timing === "started") return err("STARTED");
  const late = timing === "late" && !isPending(a); // DA-15: Colo todavía no había aceptado el horario
  if (late && !confirmLate) return err("CONFIRM_LATE"); // RF-15: primero se advierte
  await tx.setStatus(a.id, late ? "cancelled_late" : "cancelled");
  await tx.clearLink(a.id);
  await tx.addEvent({ appointmentId: a.id, at: now, actor: "customer", actorUserId: userId, kind: "cancelled", from: a, to: null, late, reason: null });
  return ok({ late });
}

/** RF-16 a RF-19 de la 004 (P-14): mueve el mismo turno; conserva el precio y el enlace. Con la agenda bloqueada. */
export async function rescheduleCore(
  tx: AppointmentsTx,
  a: Appointment,
  userId: string | null,
  newStart: Date,
  confirmLate: boolean,
  now: Date,
): Promise<Result<Appointment, ChangeError | "RESCHEDULE_LIMIT" | "SLOT_TAKEN">> {
  const can = customerCanReschedule(a, now);
  if (!can.ok) return can;
  // Spec 005, T9: el mismo horario no es un cambio (no gasta uno ni deja evento). La pantalla no lo ofrece.
  if (newStart.getTime() === a.start.getTime()) return ok(a);
  const late = changeTiming(a, now) === "late" && !isPending(a);
  if (late && !confirmLate) return err("CONFIRM_LATE"); // RF-17
  const minutes = Math.round((a.end.getTime() - a.start.getTime()) / MINUTE);
  if (!(await isOffered(tx, { start: newStart, serviceMinutes: minutes, now, exclude: a.id, forBarber: false }))) return err("SLOT_TAKEN");
  // Spec 008 (RF-16, DA-14): una reserva Por aprobar se mueve solo a 2 h o más y sigue Por aprobar.
  if (isPending(a) && newStart.getTime() < now.getTime() + (await eligibilityWithNotice(tx, a.customerId)).minNoticeMinutes * MINUTE) {
    return err("SLOT_TAKEN");
  }
  const period = endOf(newStart, minutes);
  const status = isPending(a) ? "pending_approval" : initialStatus(newStart, now);
  const reschedules = a.customerReschedules + 1;
  if ((await tx.move(a.id, period, status, reschedules, now)) === "OVERLAP") return err("SLOT_TAKEN");
  await tx.addEvent({ appointmentId: a.id, at: now, actor: "customer", actorUserId: userId, kind: "rescheduled", from: a, to: period, late, reason: null });
  return ok({ ...a, ...period, status, customerReschedules: reschedules });
}
