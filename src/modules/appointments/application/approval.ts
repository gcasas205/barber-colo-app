import type { Eligibility } from "@/modules/conduct";
import type { Actor } from "@/modules/identity";
import { err, localDateOf, ok, type Result } from "@/shared/kernel";
import { ATTENDANCE_POLICY, approvalExpired, statusOnApproval } from "../domain/attendance";
import { validateBarberReason } from "../domain/policy";
import { membersOf, viewerOf } from "./access";
import type { Appointment, AppointmentsDeps, AppointmentsTx } from "./ports";

// Spec 008 (plan §4.3): reservas Por aprobar. Aprobar, rechazar y el vencimiento automático (paso del reloj).

const NOT_ALLOWED = err("NOT_ALLOWED" as const);
const NOT_FOUND = err("NOT_FOUND" as const);
const NOT_PENDING = err("NOT_PENDING" as const);
const MINUTE = 60_000;
const DEFAULT_LIMIT = 50;

const toCustomer = (a: Appointment) => ({ to: "customer" as const, customerId: a.customerId, appointmentId: a.id });

/** RF-12 (caso 25): el único aviso a Colo por una reserva Por aprobar, con Aprobar (directa) y Rechazar (abre la agenda). */
export async function requestApproval(tx: AppointmentsTx, a: Appointment, count: number, now: Date): Promise<void> {
  const contact = await tx.contactFor(a.customerId);
  await tx.notify(
    {
      recipient: { to: "barber" },
      kind: "approval_requested",
      data: { personName: a.customerName, holderName: contact?.holderName ?? null, serviceName: a.serviceName, start: a.start, count },
      appointmentId: a.id,
      actions: ["approve", "reject"],
      url: `/colo?dia=${localDateOf(a.start)}`,
      // La acción Aprobar vence junto con la reserva (RF-15, RF-40 de la 006).
      expiresAt: new Date(a.start.getTime() - ATTENDANCE_POLICY.approvalDecisionLeadMinutes * MINUTE),
      urgent: true,
      dedupeKey: `approval_requested:${a.id}:${a.slotSetAt.getTime()}`,
    },
    now,
  );
}

/** RF-15: vence una reserva Por aprobar (actor: sistema). Lo usan el reloj y la aprobación que llega tarde. */
async function expireCore(tx: AppointmentsTx, a: Appointment, now: Date): Promise<boolean> {
  if (!(await tx.setStatusIf(a.id, "pending_approval", "rejected"))) return false;
  await tx.addEvent({ appointmentId: a.id, at: now, actor: "system", actorUserId: null, kind: "rejected", from: null, to: null, late: false, reason: null });
  await tx.notify(
    {
      recipient: toCustomer(a),
      kind: "booking_expired",
      data: { personName: a.customerName, start: a.start },
      appointmentId: a.id,
      url: "/reservar",
      dedupeKey: `booking_expired:${a.id}`,
    },
    now,
  );
  return true;
}

/** RF-13 (DA-22, caso 24): aprobar antes del vencimiento; si ya venció, la rechaza y avisa que llegó tarde. */
export async function approveBooking(
  deps: AppointmentsDeps,
  actor: Actor,
  id: string,
  now: Date,
): Promise<Result<{ personName: string; start: Date }, "NOT_ALLOWED" | "NOT_FOUND" | "NOT_PENDING" | "APPROVAL_EXPIRED">> {
  if (actor.kind !== "barber") return NOT_ALLOWED;
  return deps.transaction(async (tx) => {
    const a = await tx.get(id);
    if (!a) return NOT_FOUND;
    if (a.status !== "pending_approval") return NOT_PENDING;
    if (approvalExpired(a, now)) {
      await expireCore(tx, a, now);
      return err("APPROVAL_EXPIRED" as const);
    }
    await tx.setStatusIf(a.id, "pending_approval", statusOnApproval(a.start, now));
    await tx.addEvent({ appointmentId: a.id, at: now, actor: "barber", actorUserId: actor.userId, kind: "approved", from: null, to: null, late: false, reason: null });
    await tx.notify(
      {
        recipient: toCustomer(a),
        kind: "booking_approved",
        data: { personName: a.customerName, start: a.start },
        appointmentId: a.id,
        url: "/turnos",
        dedupeKey: `booking_approved:${a.id}`,
      },
      now,
    );
    return ok({ personName: a.customerName, start: a.start });
  });
}

/** RF-14 (DA-7): rechazar con motivo opcional (vacío, o de 3 a 200). Libera el horario y avisa al cliente. */
export async function rejectBooking(
  deps: AppointmentsDeps,
  actor: Actor,
  id: string,
  rawReason: string,
  now: Date,
): Promise<Result<void, "NOT_ALLOWED" | "NOT_FOUND" | "NOT_PENDING" | "REASON_LENGTH">> {
  if (actor.kind !== "barber") return NOT_ALLOWED;
  const empty = rawReason.trim() === "";
  const checked = empty ? null : validateBarberReason(rawReason);
  if (checked && !checked.ok) return checked;
  const reason = checked?.value ?? null;
  return deps.transaction(async (tx) => {
    const a = await tx.get(id);
    if (!a) return NOT_FOUND;
    if (!(await tx.setStatusIf(a.id, "pending_approval", "rejected"))) return NOT_PENDING;
    await tx.addEvent({ appointmentId: a.id, at: now, actor: "barber", actorUserId: actor.userId, kind: "rejected", from: null, to: null, late: false, reason });
    await tx.notify(
      {
        recipient: toCustomer(a),
        kind: "booking_rejected",
        data: { personName: a.customerName, start: a.start, reason },
        appointmentId: a.id,
        url: "/reservar",
        dedupeKey: `booking_rejected:${a.id}`,
      },
      now,
    );
    return ok(undefined);
  });
}

/**
 * RF-15 (DA-21): paso del reloj. Busca las vencidas en una transacción corta y procesa cada una en la suya: si una
 * falla, las demás se rechazan igual. Idempotente: una segunda corrida no encuentra nada.
 */
export async function expirePendingApprovals(
  deps: AppointmentsDeps,
  now: Date,
  opts: { limit?: number; onError?: (id: string, e: unknown) => void } = {},
): Promise<{ expired: number; failed: number }> {
  const ids = await deps.transaction((tx) => tx.pendingApprovalCandidates(now, opts.limit ?? DEFAULT_LIMIT));
  const counts = { expired: 0, failed: 0 };
  for (const id of ids) {
    try {
      const done = await deps.transaction(async (tx) => {
        const a = await tx.lockPendingApproval(id);
        return !!a && approvalExpired(a, now) && (await expireCore(tx, a, now));
      });
      if (done) counts.expired += 1;
    } catch (e) {
      counts.failed += 1;
      opts.onError?.(id, e);
    }
  }
  return counts;
}

export type BookingEligibility = { eligibility: Eligibility; consecutiveNoShows: number; minNoticeMinutes: number };

/** RF-11, RF-19: lo que la pantalla Reservar e Inicio necesitan de la persona (la suya o una a cargo). */
export async function getBookingEligibility(
  deps: AppointmentsDeps,
  actor: Actor,
  forCustomerId?: string,
): Promise<Result<BookingEligibility, "NOT_ALLOWED">> {
  // Sin exigir los datos de contacto: el aviso de aprobación o bloqueo va antes de pedirlos (RF-11, RF-19).
  const who = viewerOf(actor);
  if (!who) return NOT_ALLOWED;
  return deps.transaction(async (tx) => {
    const target = forCustomerId ?? who.customerId;
    if (target !== who.customerId && !(await membersOf(tx, who)).includes(target)) return NOT_ALLOWED;
    return ok(await eligibilityWithNotice(tx, target));
  });
}

/** La habilitación con la anticipación que le corresponde (la mayor de las dos si requiere aprobación). */
export async function eligibilityWithNotice(tx: AppointmentsTx, customerId: string): Promise<BookingEligibility> {
  const [{ eligibility, consecutiveNoShows }, notice] = await Promise.all([tx.eligibilityOf(customerId), tx.bookingNotice()]);
  const minNoticeMinutes =
    eligibility === "requires_approval" ? Math.max(notice.minNoticeMinutes, notice.approvalMinNoticeMinutes) : notice.minNoticeMinutes;
  return { eligibility, consecutiveNoShows, minNoticeMinutes };
}

/** RF-21: la habilitación de un cliente para Colo (la advertencia de "Cargar turno"). */
export async function customerEligibility(deps: AppointmentsDeps, actor: Actor, customerId: string): Promise<Result<Eligibility, "NOT_ALLOWED">> {
  if (actor.kind !== "barber") return NOT_ALLOWED;
  return ok(await deps.transaction(async (tx) => (await tx.eligibilityOf(customerId)).eligibility));
}
