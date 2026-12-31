import { consecutiveNoShows } from "@/modules/conduct";
import type { Actor } from "@/modules/identity";
import { err, ok, type Result } from "@/shared/kernel";
import { attendanceBase, canCorrect, canMark, overlapping } from "../domain/attendance";
import type { MarkStatus } from "../domain/policy";
import type { Appointment, AppointmentsDeps, AppointmentsTx, NextCutBenefit, ServiceChange, SettlementDiscount } from "./ports";
import { endOf } from "./slots";

// Spec 008 (plan §4.3): marcar Asistió / No vino y corregir. Solo Colo (RF-31). Cada caso de uso corre en una
// transacción con la fila del turno bloqueada (`get`): dos marcas a la vez dejan una sola (caso 16, RNF-1).

const NOT_ALLOWED = err("NOT_ALLOWED" as const);
const NOT_FOUND = err("NOT_FOUND" as const);

/** RF-4: los turnos con los que choca el servicio nuevo (hora y cliente). */
export type Overlaps = { overlaps: { id: string; start: Date; end: Date; customerName: string }[] };
export type AttendedOptions = { serviceId?: string; confirmOverlap?: boolean };
/**
 * Asistió lleva lo que Colo necesita para cobrar (spec 009, RF-25): el servicio con que quedó el turno, el descuento total y
 * el detalle por beneficio. Sin descuentos: `discountCents` 0 y `discounts` vacío.
 */
export type MarkResult =
  | { status: "attended"; finalPriceCents: number; serviceName: string; discountCents: number; discounts: SettlementDiscount[] }
  | { status: "no_show"; consecutiveNoShows: number };
type Attended = Extract<MarkResult, { status: "attended" }>;
type AttendedError = "SERVICE_UNAVAILABLE" | Overlaps;

/**
 * RF-2, RF-3, RF-4 (P-17): Asistió, con el servicio elegido si cambió. Spec 009: el servicio con que queda el turno se lee
 * siempre (el elegido o el del turno, aunque esté desactivado: caso 34) y su opción "suma para beneficios" decide si hay visita
 * y descuentos (RF-10, RF-17, RF-18); un servicio que ya no existe no suma. `settle` calcula con las visitas previas al inicio
 * del turno (S-5) y `setMark` guarda la liquidación. `markedAt`: la primera marca (al corregir se conserva, DA-4).
 */
async function attend(
  tx: AppointmentsTx,
  a: Appointment,
  opts: AttendedOptions,
  markedAt: Date,
  now: Date,
): Promise<Result<Attended & { serviceChange: ServiceChange | null; nextCut: NextCutBenefit[] }, AttendedError>> {
  const changes = !!opts.serviceId && opts.serviceId !== a.serviceId;
  const chosen = changes ? await tx.service(opts.serviceId!) : null;
  if (changes && !chosen?.active) return err("SERVICE_UNAVAILABLE");
  const current = chosen ?? (await tx.service(a.serviceId));
  const { serviceChanged, basePriceCents } = attendanceBase(a, chosen);
  const period = serviceChanged ? endOf(a.start, chosen!.durationMinutes) : a;
  if (serviceChanged && !opts.confirmOverlap) {
    const clashes = overlapping(period, await tx.activeOverlapping(period, a.id));
    if (clashes.length > 0) return err({ overlaps: clashes });
  }
  const serviceId = serviceChanged ? chosen!.id : a.serviceId;
  const settlement = await tx.settle({
    customerId: a.customerId,
    countsForBenefits: current?.countsForBenefits ?? false,
    basePriceCents,
    start: a.start,
    now,
  });
  await tx.setMark(a.id, {
    status: "attended",
    markedAt,
    settlement,
    ...(serviceChanged ? { service: { id: serviceId, period, priceCents: basePriceCents } } : {}),
  });
  const serviceChange = serviceChanged
    ? { fromServiceId: a.serviceId, toServiceId: serviceId, fromPriceCents: a.priceCents, toPriceCents: basePriceCents }
    : null;
  return ok({
    status: "attended",
    finalPriceCents: settlement.finalPriceCents,
    serviceName: chosen?.name ?? a.serviceName,
    discountCents: settlement.discountCents,
    discounts: settlement.discounts,
    serviceChange,
    nextCut: settlement.nextCut,
  });
}

/**
 * RF-33, RF-34, RF-37: "Tu próximo corte tiene X % de descuento", en la misma transacción. Un solo aviso por turno (la clave
 * es del turno: corregir y volver a marcar no repite). Si `nextCut` viene vacío (el servicio no suma, es un invitado, el turno
 * no es del mes en curso o ya hay una visita posterior) no hay aviso. Si la persona no tiene cuenta, la 006 lo deja sin destino.
 */
async function announceNextCut(tx: AppointmentsTx, a: Appointment, nextCut: NextCutBenefit[], now: Date): Promise<void> {
  if (nextCut.length === 0) return;
  const benefits = nextCut.map(({ kind, n, percent }) => ({ kind, n, percent }));
  await tx.notify(
    {
      recipient: { to: "customer", customerId: a.customerId, appointmentId: a.id },
      kind: "benefit_next_cut",
      data: { personName: a.customerName, start: a.start, percent: benefits.reduce((sum, b) => sum + b.percent, 0), benefits },
      appointmentId: a.id,
      url: "/reservar",
      dedupeKey: `benefit_next_cut:${a.id}`,
    },
    now,
  );
}

/** RF-5, RF-7: Faltó sin liquidación y aviso al cliente con sus faltas seguidas (la 006 decide si le llega). */
async function miss(tx: AppointmentsTx, a: Appointment, markedAt: Date, now: Date): Promise<number> {
  await tx.setMark(a.id, { status: "no_show", markedAt });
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
    const r = await attend(tx, a, opts, markedAt, now);
    if (!r.ok) return r;
    const { serviceChange, nextCut, ...result } = r.value;
    await tx.addEvent(event(a, actor, kind, now, serviceChange));
    await announceNextCut(tx, a, nextCut, now);
    return ok(result);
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
    // Spec 009 (RF-4, DT-7): el mismo orden que reservar, reprogramar y cancelar: primero los ajustes, después el turno.
    await tx.lockScheduleShared();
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
    await tx.lockScheduleShared();
    const a = await tx.get(id);
    if (!a) return NOT_FOUND;
    const can = canCorrect(a, now);
    if (!can.ok) return can;
    if (a.status === to) return err("SAME_MARK" as const);
    return apply(tx, actor, a, to, opts, "attendance_corrected", a.markedAt!, now);
  });
}
