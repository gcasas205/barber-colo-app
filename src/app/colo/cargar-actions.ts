"use server";

import { barberSlots, bookByBarber, shareFor, type Share } from "@/modules/appointments";
import { createManualCustomer, searchCustomers } from "@/modules/customers";
import { appointmentsDeps } from "@/server/appointments";
import { getActor } from "@/server/auth/actor";
import { customersStore } from "@/server/customers";
import { appOrigin, linkIssuer } from "@/server/links";
import { whatsappHref } from "../_reservar/whatsapp";
import { instantFrom } from "../_sesion/input";
import type { CustomerMatch, LoadResult, NewCustomerResult, ShareResult } from "./cargar-types";
import { dayOf, toSlots, type SlotList } from "./slot-list";

/** Textos para Colo (no los de los clientes: acá "escribile a Colo" no tiene sentido). */
const MESSAGES: Record<string, string> = {
  NAME_LENGTH: "El nombre tiene que tener entre 2 y 40 letras.",
  PHONE_INVALID: "Revisá el celular: le falta el código de área o no es un celular.",
  PHONE_FOREIGN: "Por ahora solo se cargan celulares de Argentina.",
  SLOT_TAKEN: "Ese horario ya no está libre. Elegí otro.",
  SERVICE_UNAVAILABLE: "Ese servicio ya no se ofrece.",
  CUSTOMER_NOT_FOUND: "No encontramos a ese cliente. Buscalo de nuevo.",
  NOT_FOUND: "Ese turno ya no está activo.",
  ENDED: "Ese turno ya terminó o se canceló.",
  NOT_ALLOWED: "No tenés permiso para hacer esto.",
  NO_PHONE: "Este cliente no tiene celular cargado para escribirle.",
  NO_LINK: "Todavía no se puede armar el enlace del turno. Avisale a Gonzalo.",
};
const text = (code: string) => MESSAGES[code] ?? "No pudimos guardar. Probá de nuevo.";

/**
 * RF-2: buscar clientes por nombre o celular. `accountsOnly`: solo titulares y personas a cargo (para vincular; el
 * filtro va en la consulta, antes del tope de resultados). La autorización está en el caso de uso (solo el barbero).
 */
export async function searchCustomersAction(query: unknown, accountsOnly?: unknown): Promise<CustomerMatch[]> {
  if (typeof query !== "string") return [];
  return searchCustomers({ store: customersStore() }, await getActor(), query.slice(0, 60), { accountsOnly: accountsOnly === true });
}

/** RF-3 y RF-4: cliente nuevo, o el que ya tiene ese celular. */
export async function createCustomerAction(name: unknown, phone: unknown): Promise<NewCustomerResult> {
  if (typeof name !== "string" || typeof phone !== "string") return { ok: false, error: text("TRY_AGAIN") };
  const r = await createManualCustomer({ store: customersStore() }, await getActor(), { name: name.slice(0, 120), phone: phone.slice(0, 40) });
  if (r.ok) return { ok: true, id: r.value.id };
  if (r.error === "NOT_ALLOWED") return { ok: false, error: text("NOT_ALLOWED") };
  if ("existing" in r.error) return { ok: false, existing: r.error.existing };
  const f = r.error.fields;
  return { ok: false, fields: { name: f.name && text(f.name), phone: f.phone && text(f.phone) } };
}

/** RF-1: horarios libres de un día para el servicio elegido. */
export async function slotsAction(serviceId: unknown, day: unknown): Promise<SlotList> {
  const date = dayOf(day);
  if (typeof serviceId !== "string" || !date) return [];
  return toSlots(await barberSlots(appointmentsDeps(), await getActor(), serviceId, date, new Date()));
}

const hrefOf = (share: Share) => (share.phone ? whatsappHref(share.phone, share.text) : null);
/** Los secretos del enlace se leen al armarlo: si faltan, el caso de uso falla y la transacción se deshace. */
const isMissingLinkEnv = (e: unknown) => e instanceof Error && /LINK_(TOKEN_SECRET|HASH_PEPPER)/.test(e.message);

/** RF-1 a RF-8: carga el turno y devuelve el WhatsApp ya armado. */
export async function loadTurnoAction(customerId: unknown, serviceId: unknown, start: unknown): Promise<LoadResult> {
  const startAt = instantFrom(start);
  if (typeof customerId !== "string" || typeof serviceId !== "string" || !startAt) return { ok: false, error: text("TRY_AGAIN") };
  try {
    const links = linkIssuer(await appOrigin());
    const r = await bookByBarber(appointmentsDeps(), await getActor(), { customerId, serviceId, start: startAt }, new Date(), links);
    if (r.ok) {
      const a = r.value.appointment;
      return { ok: true, id: a.id, start: a.start.getTime(), href: hrefOf(r.value.share), hasLink: r.value.share.link !== null };
    }
    if (typeof r.error === "object") {
      const u = r.error.hasUpcoming;
      return { ok: false, error: "Ya tiene un turno.", upcoming: { start: u.start.getTime(), end: u.end.getTime(), serviceName: u.serviceName } };
    }
    return { ok: false, error: text(r.error) };
  } catch (e) {
    if (isMissingLinkEnv(e)) return { ok: false, error: text("NO_LINK") };
    throw e;
  }
}

/** RF-9 y RF-10: el mismo mensaje, para volver a mandarlo desde el turno de la agenda. */
export async function shareTurnoAction(id: unknown): Promise<ShareResult> {
  if (typeof id !== "string") return { ok: false, error: text("TRY_AGAIN") };
  try {
    const r = await shareFor(appointmentsDeps(), await getActor(), id, new Date(), linkIssuer(await appOrigin()));
    if (!r.ok) return { ok: false, error: text(r.error) };
    const href = hrefOf(r.value);
    return href ? { ok: true, href } : { ok: false, error: text("NO_PHONE") };
  } catch (e) {
    if (isMissingLinkEnv(e)) return { ok: false, error: text("NO_LINK") };
    throw e;
  }
}
