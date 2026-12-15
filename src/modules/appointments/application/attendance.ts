import { consecutiveNoShows } from "@/modules/conduct";
import type { Actor } from "@/modules/identity";
import { err, localDateOf, ok, type Result } from "@/shared/kernel";
import { attendanceBase, canCorrect, canMark, overlapping } from "../domain/attendance";
import type { MarkStatus } from "../domain/policy";
import type { Appointment, AppointmentsDeps, AppointmentsTx, ServiceChange } from "./ports";
import { endOf } from "./slots";

// Spec 008 (plan §4.3): marcar Asistió / No vino y corregir. Solo Colo (RF-31). Cada caso de uso corre en una
// transacción con la fila del turno bloqueada (`get`): dos marcas a la vez dejan una sola (caso 16, RNF-1).

const NOT_ALLOWED = err("NOT_ALLOWED" as const);
const NOT_FOUND = err("NOT_FOUND" as const);

/** RF-4: los turnos con los que choca el servicio nuevo (hora y cliente). */
export type Overlaps = { overlaps: { id: string; start: Date; end: Date; customerName: string }[] };
export type AttendedOptions = { serviceId?: string; confirmOverlap?: boolean };
export type MarkResult = { status: "attended"; finalPriceCents: number } | { status: "no_show"; consecutiveNoShows: number };
type AttendedError = "SERVICE_UNAVAILABLE" | Overlaps;

/**
 * RF-2, RF-3, RF-4 (P-17): Asistió, con el servicio elegido si cambió. El precio final lo da `settle` (la 009 suma
 * los descuentos ahí). `markedAt`: la primera marca (al corregir se conserva, DA-4).
 */
async function attend(
  tx: AppointmentsTx,
  a: Appointment,
  opts: AttendedOptions,
  markedAt: Date,
): Promise<Result<{ status: "attended"; finalPriceCents: number; serviceChange: ServiceChange | null }, AttendedError>> {
  const chosen = opts.serviceId && opts.serviceId !== a.serviceId ? await tx.service(opts.serviceId) : null;
  if (opts.serviceId && opts.serviceId !== a.serviceId && !chosen?.active) return err("SERVICE_UNAVAILABLE");
  const { serviceChanged, basePriceCents } = attendanceBase(a, chosen);
  const period = serviceChanged ? endOf(a.start, chosen!.durationMinutes) : a;
  if (serviceChanged && !opts.confirmOverlap) {
    const clashes = overlapping(period, await tx.activeOverlapping(period, a.id));
    if (clashes.length > 0) return err({ overlaps: clashes });
  }
  const serviceId = serviceChanged ? chosen!.id : a.serviceId;
  const { finalPriceCents } = await tx.settle({ customerId: a.customerId, serviceId, basePriceCents, date: localDateOf(a.start) });
  await tx.setMark(a.id, {
    status: "attended",
    markedAt,
    finalPriceCents,
    ...(serviceChanged ? { service: { id: serviceId, period, priceCents: basePriceCents } } : {}),
  });
  const serviceChange = serviceChanged
    ? { fromServiceId: a.serviceId, toServiceId: serviceId, fromPriceCents: a.priceCents, toPriceCents: basePriceCents }
    : null;
  return ok({ status: "attended", finalPriceCents, serviceChange });
}

/** RF-5, RF-7: Faltó sin liquidación y aviso al cliente con sus faltas seguidas (la 006 decide si le llega). */
async function miss(tx: AppointmentsTx, a: Appointment, markedAt: Date, now: Date): Promise<number> {
  await tx.setMark(a.id, { status: "no_show", markedAt, finalPriceCents: null });
  const count = consecutiveNoShows(await tx.marksOf(a.customerId));
  await tx.notify(
    {
      recipient: { to: "customer", customerId: a.customerId, appointmentId: a.id },
      kind: "no_show_recorded",
      data: { personName: a.customerName, start: a.start, count },
      appointmentId: a.id,
      url: "/turnos",
      // Una corrección a Faltó es otro hecho y vuelve a avisar (DA-6).
      dedupeKey: `no_show_recorded:${a.id}:${now.getTime()}`,
    },
    now,
  );
  return count;
}

const event = (a: Appointment, actor: Extract<Actor, { kind: "barber" }>, kind: "attended" | "no_show" | "attendance_corrected", now: Date, serviceChange: ServiceChange | null = null) => ({
  appointmentId: a.id,
  at: now,
  actor: "barber" as const,
  actorUserId: actor.userId,
  kind,
  from: null,
  to: null,
  late: false,
  reason: null,
  serviceChange,
});

/** Marca o corrige: el camino común de los tres casos de uso. */
async function apply(
  tx: AppointmentsTx,
  actor: Extract<Actor, { kind: "barber" }>,
  a: Appointment,
  to: MarkStatus,
  opts: AttendedOptions,
  kind: "attended" | "no_show" | "attendance_corrected",
  markedAt: Date,
  now: Date,
): Promise<Result<MarkResult, AttendedError>> {
  if (to === "attended") {
    const r = await attend(tx, a, opts, markedAt);
    if (!r.ok) return r;
    await tx.addEvent(event(a, actor, kind, now, r.value.serviceChange));
    return ok({ status: "attended", finalPriceCents: r.value.finalPriceCents });
  }
  await tx.addEvent(event(a, actor, kind, now));
  return ok({ status: "no_show", consecutiveNoShows: await miss(tx, a, markedAt, now) });
}

type MarkError = "NOT_ALLOWED" | "NOT_FOUND" | "NOT_STARTED" | "NOT_MARKABLE";

async function mark(
  deps: AppointmentsDeps,
  actor: Actor,
  id: string,
  to: MarkStatus,
  opts: AttendedOptions,
  now: Date,
): Promise<Result<MarkResult, MarkError | AttendedError>> {
  if (actor.kind !== "barber") return NOT_ALLOWED;
  return deps.transaction(async (tx) => {
    const a = await tx.get(id);
    if (!a) return NOT_FOUND;
    const can = canMark(a, now);
    if (!can.ok) return can;
    return apply(tx, actor, a, to, opts, to, now, now);
  });
}

/** RF-1 a RF-4: Colo marca Asistió (con otro servicio si cambió en el sillón). */
export function markAttended(deps: AppointmentsDeps, actor: Actor, id: string, opts: AttendedOptions, now: Date) {
  return mark(deps, actor, id, "attended", opts, now);
}

/** RF-1, RF-5 a RF-7: Colo marca No vino. */
export function markNoShow(deps: AppointmentsDeps, actor: Actor, id: string, now: Date) {
  return mark(deps, actor, id, "no_show", {}, now);
}

/** RF-8 (P-06, DA-4): corregir una marca dentro de las 48 h desde la primera; conserva la hora de esa marca. */
export async function correctAttendance(
  deps: AppointmentsDeps,
  actor: Actor,
  id: string,
  to: MarkStatus,
  opts: AttendedOptions,
  now: Date,
): Promise<Result<MarkResult, "NOT_ALLOWED" | "NOT_FOUND" | "NOT_MARKED" | "CORRECTION_EXPIRED" | "SAME_MARK" | AttendedError>> {
  if (actor.kind !== "barber") return NOT_ALLOWED;
  return deps.transaction(async (tx) => {
    const a = await tx.get(id);
    if (!a) return NOT_FOUND;
    const can = canCorrect(a, now);
    if (!can.ok) return can;
    if (a.status === to) return err("SAME_MARK" as const);
    return apply(tx, actor, a, to, opts, "attendance_corrected", a.markedAt!, now);
  });
}
