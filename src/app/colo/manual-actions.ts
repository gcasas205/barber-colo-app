"use server";

import { barberStartsFor, bookByBarber, customerEligibility, shareFor, type Share } from "@/modules/appointments";
import { createManualCustomer, normalizeArPhone, searchCustomers, validateName } from "@/modules/customers";
import { appointmentsDeps } from "@/server/appointments";
import { getActor } from "@/server/auth/actor";
import { customersStore } from "@/server/customers";
import { requestLinkIssuer } from "@/server/links";
import { localDateOf, parseLocalDate } from "@/shared/kernel";
import { whatsappHref } from "../_reservar/whatsapp";
import { agendaData } from "./agenda-data";
import { optionOf, type CreateCustomerResult, type CustomerOption, type LoadTurnoResult, type ShareResult, type ShareView } from "./manual-types";

// Spec 005, T7: Colo carga un turno desde la agenda y lo manda por WhatsApp. La autorización (solo el barbero,
// RF-23) está en cada caso de uso.

const MESSAGES: Record<string, string> = {
  CUSTOMER_NOT_FOUND: "Ese cliente ya no está. Buscalo de nuevo.",
  SERVICE_UNAVAILABLE: "Ese servicio ya no se ofrece. Elegí otro.",
  SLOT_TAKEN: "Ese horario ya no está libre. Elegí otro.",
  NOT_FOUND: "Ese turno ya no está.",
  ENDED: "Ese turno ya no está activo.",
  NOT_ALLOWED: "No tenés permiso para hacer esto.",
};
const message = (code: string) => MESSAGES[code] ?? "No pudimos guardar. Probá de nuevo.";

/** RF-3: los errores de cada campo, escritos para Colo (no para el cliente). */
const FIELD_MESSAGES = {
  name: "El nombre tiene que tener entre 2 y 40 letras.",
  phone: "Revisá el número: tiene que ser un celular argentino, con código de área.",
};

const shareView = (s: Share): ShareView => ({ href: s.phone ? whatsappHref(s.phone, s.text) : null, text: s.text });

/** RF-2: por nombre o por parte del celular. */
export async function searchCustomersAction(query: unknown): Promise<CustomerOption[]> {
  if (typeof query !== "string") return [];
  const found = await searchCustomers({ store: customersStore() }, await getActor(), query.slice(0, 100));
  return found.map(optionOf);
}

/** RF-3 y RF-4: cliente sin cuenta; si el celular ya es de alguien, se devuelve ese. */
export async function createCustomerAction(name: unknown, phone: unknown): Promise<CreateCustomerResult> {
  if (typeof name !== "string" || typeof phone !== "string") return { ok: false, error: message("TRY_AGAIN") };
  const input = { name: name.slice(0, 200), phone: phone.slice(0, 40) };
  const r = await createManualCustomer({ store: customersStore() }, await getActor(), input);
  if (r.ok) {
    const name = validateName(input.name);
    const phone = normalizeArPhone(input.phone);
    const customer = { id: r.value.id, kind: "guest" as const, name: name.ok ? name.value : input.name, nickname: null, phone: phone.ok ? phone.value : null, holderName: null };
    return { ok: true, customer };
  }
  if (r.error === "NOT_ALLOWED") return { ok: false, error: message("NOT_ALLOWED") };
  if ("existing" in r.error) return { ok: false, existing: optionOf(r.error.existing) };
  const { fields } = r.error;
  return { ok: false, fields: { ...(fields.name ? { name: FIELD_MESSAGES.name } : {}), ...(fields.phone ? { phone: FIELD_MESSAGES.phone } : {}) } };
}

/** RF-1: horarios libres de un día para ese servicio. */
export async function loadStartsAction(serviceId: unknown, day: unknown): Promise<{ start: number; label: string }[]> {
  if (typeof serviceId !== "string" || typeof day !== "string") return [];
  const date = parseLocalDate(day);
  if (!date) return [];
  const r = await barberStartsFor(appointmentsDeps(), await getActor(), serviceId, date, new Date());
  return r.ok ? r.value.map((s) => ({ start: s.start.getTime(), label: s.label })) : [];
}

/** RF-5 y RF-7: carga el turno y devuelve el mensaje de WhatsApp (RF-8). */
export async function loadTurnoAction(customerId: unknown, serviceId: unknown, start: unknown): Promise<LoadTurnoResult> {
  if (typeof customerId !== "string" || typeof serviceId !== "string" || typeof start !== "number") return { ok: false, error: message("TRY_AGAIN") };
  const actor = await getActor();
  const now = new Date();
  const r = await bookByBarber(appointmentsDeps(), actor, { customerId, serviceId, start: new Date(start) }, now, await requestLinkIssuer());
  if (r.ok) return { ok: true, start: r.value.appointment.start.getTime(), share: shareView(r.value.share) };
  if (typeof r.error === "string") return { ok: false, error: message(r.error) };
  // RF-7: el turno que ya tiene, como se ve en la agenda (con Mover y Cancelar).
  const { id, start: upcomingStart } = r.error.hasUpcoming;
  const day = await agendaData(actor, localDateOf(upcomingStart), now);
  const upcoming = day?.turnos.find((t) => t.id === id);
  return upcoming ? { ok: false, upcoming } : { ok: false, error: message("TRY_AGAIN") };
}

/** Spec 008, RF-21: si el cliente está bloqueado o tiene 3 faltas seguidas, para advertirlo al cargar. */
export async function customerWarningAction(customerId: unknown): Promise<"blocked" | "requires_approval" | null> {
  if (typeof customerId !== "string") return null;
  const r = await customerEligibility(appointmentsDeps(), await getActor(), customerId);
  return r.ok && r.value !== "normal" ? r.value : null;
}

/** RF-9 y RF-10: el mismo mensaje (y enlace) para volver a mandarlo. */
export async function shareTurnoAction(id: unknown): Promise<ShareResult> {
  if (typeof id !== "string") return { ok: false, error: message("NOT_FOUND") };
  const r = await shareFor(appointmentsDeps(), await getActor(), id, new Date(), await requestLinkIssuer());
  return r.ok ? { ok: true, share: shareView(r.value) } : { ok: false, error: message(r.error) };
}
