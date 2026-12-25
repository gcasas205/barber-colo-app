import type { Actor } from "@/modules/identity";
import { err, ok, type LocalDate, type Result } from "@/shared/kernel";
import { whatsappText } from "../domain/link";
import { initialStatus, isActiveStatus } from "../domain/policy";
import { FRESH_MARKS, type Appointment, type AppointmentsDeps, type AppointmentsTx, type CustomerContact, type LinkIssuer } from "./ports";
import { endOf, isOffered, startsOn } from "./slots";

/** Lo que Colo manda por WhatsApp (RF-8): a qué celular y con qué texto. Sin celular, no hay a quién mandarlo. */
export type Share = { phone: string | null; text: string };

export type BarberBookError = "NOT_ALLOWED" | "CUSTOMER_NOT_FOUND" | "SERVICE_UNAVAILABLE" | "SLOT_TAKEN" | { hasUpcoming: Appointment };

/** RF-8, RF-10: el mensaje va al cliente o, si el turno es de una persona a cargo, a su titular, nombrándola. */
function shareOf(contact: CustomerContact, a: { serviceName: string; start: Date; priceCents: number }, link: string | null): Share {
  const forDependent = contact.holderName !== null;
  const text = whatsappText({
    customerName: forDependent ? contact.holderName! : contact.name,
    forName: forDependent ? contact.name : null,
    serviceName: a.serviceName,
    start: a.start,
    priceCents: a.priceCents,
    link,
  });
  return { phone: contact.phone, text };
}

/** RF-5: el enlace solo para un cliente sin cuenta; uno con cuenta ve el turno en la app (clarificación 3). */
async function issueLink(tx: AppointmentsTx, contact: CustomerContact, id: string, links: LinkIssuer): Promise<string | null> {
  if (contact.hasAccount) return null;
  const { nonce, hash, url } = links.issue(id);
  await tx.setLink(id, { nonce, hash });
  return url;
}

/**
 * Spec 005, RF-1 a RF-7: Colo carga un turno para un cliente. Mismas reglas que una reserva (horario libre con
 * las reglas de la agenda, precio congelado, estado inicial, un turno futuro por cliente: RF-7), con origen
 * `barber` y el evento a nombre de Colo. Devuelve el turno y el mensaje de WhatsApp.
 */
export async function bookByBarber(
  deps: AppointmentsDeps,
  actor: Actor,
  input: { customerId: string; serviceId: string; start: Date },
  now: Date,
  links: LinkIssuer,
): Promise<Result<{ appointment: Appointment; share: Share; warning: "blocked" | "requires_approval" | null }, BarberBookError>> {
  if (actor.kind !== "barber") return err("NOT_ALLOWED");
  return deps.transaction(async (tx) => {
    await tx.lockScheduleShared();
    if (!(await tx.lockCustomer(input.customerId))) return err("CUSTOMER_NOT_FOUND" as const);
    const contact = await tx.contactFor(input.customerId);
    if (!contact || contact.linked) return err("CUSTOMER_NOT_FOUND" as const);
    const upcoming = await tx.upcomingFor(input.customerId, now);
    if (upcoming) return err({ hasUpcoming: upcoming });
    const service = await tx.service(input.serviceId);
    if (!service?.active) return err("SERVICE_UNAVAILABLE" as const);
    // Como cuando Colo mueve un turno (004, RF-25): sin anticipación mínima ni ventana (decisión del 2026-12-02).
    if (!(await isOffered(tx, { start: input.start, serviceMinutes: service.durationMinutes, now, exclude: null, forBarber: true }))) {
      return err("SLOT_TAKEN" as const);
    }
    const period = endOf(input.start, service.durationMinutes);
    const status = initialStatus(input.start, now);
    const id = await tx.insert({ customerId: input.customerId, serviceId: service.id, period, status, priceCents: service.priceCents, bookedAt: now, origin: "barber" });
    if (id === "OVERLAP") return err("SLOT_TAKEN" as const);
    await tx.addEvent({ appointmentId: id, at: now, actor: "barber", actorUserId: actor.userId, kind: "booked", from: null, to: period, late: false, reason: null });
    const link = await issueLink(tx, contact, id, links);
    const appointment: Appointment = {
      id,
      customerId: input.customerId,
      customerName: contact.name,
      serviceId: service.id,
      serviceName: service.name,
      ...period,
      status,
      priceCents: service.priceCents,
      customerReschedules: 0,
      bookedAt: now,
      ...FRESH_MARKS(now),
    };
    // Spec 008, RF-21: se advierte y se deja seguir; nunca nace Por aprobar.
    const { eligibility } = await tx.eligibilityOf(input.customerId);
    return ok({ appointment, share: shareOf(contact, appointment, link), warning: eligibility === "normal" ? null : eligibility });
  });
}

/** Spec 005, RF-9 y RF-10: el mismo mensaje (y el mismo enlace) para volver a mandarlo, mientras el turno esté activo. */
export async function shareFor(
  deps: AppointmentsDeps,
  actor: Actor,
  appointmentId: string,
  now: Date,
  links: LinkIssuer,
): Promise<Result<Share, "NOT_ALLOWED" | "NOT_FOUND" | "ENDED">> {
  if (actor.kind !== "barber") return err("NOT_ALLOWED");
  return deps.transaction(async (tx) => {
    const a = await tx.get(appointmentId);
    if (!a) return err("NOT_FOUND" as const);
    if (!isActiveStatus(a.status) || a.end.getTime() <= now.getTime()) return err("ENDED" as const);
    const contact = await tx.contactFor(a.customerId);
    if (!contact) return err("NOT_FOUND" as const);
    const nonce = contact.hasAccount ? null : await tx.linkNonce(a.id);
    return ok(shareOf(contact, a, nonce ? links.url(a.id, nonce) : null));
  });
}

/**
 * Spec 005, RF-1 (T7): los horarios libres de un día para cargar un turno de ese servicio. Como al cargar: sin
 * anticipación mínima ni ventana (decisión del 2026-12-02), y nunca en el pasado.
 */
export async function barberStartsFor(
  deps: AppointmentsDeps,
  actor: Actor,
  serviceId: string,
  date: LocalDate,
  now: Date,
): Promise<Result<{ start: Date; label: string }[], "NOT_ALLOWED" | "SERVICE_UNAVAILABLE">> {
  if (actor.kind !== "barber") return err("NOT_ALLOWED");
  return deps.transaction(async (tx) => {
    const service = await tx.service(serviceId);
    if (!service?.active) return err("SERVICE_UNAVAILABLE" as const);
    return ok(await startsOn(tx, { date, minutes: service.durationMinutes, exclude: null, now, forBarber: true }));
  });
}
