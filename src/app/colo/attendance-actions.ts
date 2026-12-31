"use server";

import { approveBooking, correctAttendance, markAttended, markNoShow, rejectBooking, type MarkResult, type Overlaps } from "@/modules/appointments";
import { benefitLabel, type BenefitKind } from "@/modules/pricing";
import { appointmentsDeps } from "@/server/appointments";
import { getActor } from "@/server/auth/actor";

// Spec 008, T7: marcar, corregir, aprobar y rechazar desde la agenda. La autorización (solo Colo) está en cada caso
// de uso; la agenda vuelve a pedir el día después (AgendaScreen).

/**
 * Spec 009 (plan §4.2, RF-25): lo que Colo necesita para cobrar un turno que acaba de marcar Asistió: el servicio con que quedó,
 * el precio base, el descuento total, el final y un renglón por beneficio con su nombre. Es el valor de la liquidación guardada.
 */
export type SettlementView = {
  turnoId: string;
  serviceName: string;
  baseCents: number;
  discountCents: number;
  finalCents: number;
  discounts: { label: string; percent: number; amountCents: number }[];
};

export type MarkResultView =
  /** `settlement` solo viene al marcar o corregir **a Asistió**; ninguna pantalla lo usa todavía (lo consume T7). */
  | { ok: true; settlement?: SettlementView }
  | { ok: false; error: string }
  /** RF-4: choca con otros turnos; se puede marcar igual. */
  | { ok: false; overlaps: { start: number; customerName: string }[] };

const MESSAGES: Record<string, string> = {
  NOT_STARTED: "Este turno todavía no empezó.",
  NOT_MARKABLE: "Este turno ya no se puede marcar.",
  NOT_MARKED: "Este turno todavía no está marcado.",
  CORRECTION_EXPIRED: "Pasaron más de 48 h desde la marca: ya no se puede corregir.",
  SAME_MARK: "Ya estaba marcado así.",
  SERVICE_UNAVAILABLE: "Ese servicio ya no se ofrece. Elegí otro.",
  NOT_PENDING: "Esa reserva ya se decidió.",
  APPROVAL_EXPIRED: "Llegaste tarde: faltaba menos de 1 h y la reserva se rechazó sola. Le avisamos al cliente.",
  REASON_LENGTH: "El motivo tiene que tener entre 3 y 200 caracteres.",
  NOT_FOUND: "Ese turno ya no está.",
  NOT_ALLOWED: "No tenés permiso para hacer esto.",
};
const fail = (code: string) => ({ ok: false as const, error: MESSAGES[code] ?? "No se pudo guardar. Probá de nuevo." });

type Raw = { ok: true } | { ok: false; error: string | Overlaps };
function view(r: Raw): MarkResultView {
  if (r.ok) return { ok: true };
  if (typeof r.error === "string") return fail(r.error);
  return { ok: false, overlaps: r.error.overlaps.map((o) => ({ start: o.start.getTime(), customerName: o.customerName })) };
}

/** Los tipos de beneficio son un `check` de la base; uno desconocido (no debería) se muestra como "Descuento" y no rompe el cobro. */
const labelOf = (kind: string, n: number | null) => {
  try {
    return benefitLabel(kind as BenefitKind, n);
  } catch {
    return "Descuento";
  }
};
type MarkRaw = { ok: true; value: MarkResult } | { ok: false; error: string | Overlaps };
/** Marcar o corregir: igual que `view`, y si quedó Asistió suma el cobro (el base es final + descuento: `final = base − descuento`, RNF-3). */
function markView(r: MarkRaw, turnoId: string): MarkResultView {
  if (!r.ok) return view(r);
  const v = r.value;
  if (v.status !== "attended") return { ok: true };
  return {
    ok: true,
    settlement: {
      turnoId,
      serviceName: v.serviceName,
      baseCents: v.finalPriceCents + v.discountCents,
      discountCents: v.discountCents,
      finalCents: v.finalPriceCents,
      discounts: v.discounts.map((d) => ({ label: labelOf(d.kind, d.n), percent: d.percent, amountCents: d.amountCents })),
    },
  };
}
const opts = (serviceId: unknown, confirmOverlap: unknown) => ({
  ...(typeof serviceId === "string" && serviceId ? { serviceId } : {}),
  confirmOverlap: confirmOverlap === true,
});

/** RF-1 a RF-4. */
export async function markAttendedAction(id: unknown, serviceId?: unknown, confirmOverlap?: unknown): Promise<MarkResultView> {
  if (typeof id !== "string") return fail("TRY_AGAIN");
  return markView(await markAttended(appointmentsDeps(), await getActor(), id, opts(serviceId, confirmOverlap), new Date()), id);
}

/** RF-5. */
export async function markNoShowAction(id: unknown): Promise<MarkResultView> {
  if (typeof id !== "string") return fail("TRY_AGAIN");
  return view(await markNoShow(appointmentsDeps(), await getActor(), id, new Date()));
}

/** RF-8. */
export async function correctAttendanceAction(id: unknown, to: unknown, serviceId?: unknown, confirmOverlap?: unknown): Promise<MarkResultView> {
  if (typeof id !== "string" || (to !== "attended" && to !== "no_show")) return fail("TRY_AGAIN");
  return markView(await correctAttendance(appointmentsDeps(), await getActor(), id, to, opts(serviceId, confirmOverlap), new Date()), id);
}

/** RF-13. */
export async function approveAction(id: unknown): Promise<MarkResultView> {
  if (typeof id !== "string") return fail("TRY_AGAIN");
  return view(await approveBooking(appointmentsDeps(), await getActor(), id, new Date()));
}

/** RF-14 (motivo opcional). */
export async function rejectAction(id: unknown, reason: unknown): Promise<MarkResultView> {
  if (typeof id !== "string" || typeof reason !== "string") return fail("TRY_AGAIN");
  return view(await rejectBooking(appointmentsDeps(), await getActor(), id, reason.slice(0, 400), new Date()));
}
