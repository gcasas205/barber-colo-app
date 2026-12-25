"use server";

import { revalidatePath } from "next/cache";
import { approveLinking, linkCustomers, rejectLinking, searchLinkTargets, unlinkCustomer } from "@/modules/customers";
import { getActor } from "@/server/auth/actor";
import { customersStore } from "@/server/customers";
import { requestLinkIssuer } from "@/server/links";
import { optionOf } from "./manual-types";
import type { CustomerOption } from "./manual-types";

// Spec 005, T9: Clientes vincula y desvincula. La autorización (solo el barbero, RF-23) está en cada caso de uso.

export type LinkActionResult = { ok: true } | { ok: false; error: string };

const MESSAGES: Record<string, string> = {
  NOT_ALLOWED: "No tenés permiso para hacer esto.",
  NOT_LINKABLE: "Ya no se puede vincular: puede que ya esté vinculado o que la cuenta ya no exista. Actualizá la página.",
  NOT_LINKED: "Ya no estaba vinculado. Actualizá la página.",
  NOT_PENDING: "Esta vinculación ya se resolvió. Actualizá la página.",
  PHONE_TAKEN: "Otro cliente usa ahora ese celular. Para seguir, ese cliente tiene que cambiar su celular primero.",
};
const failed = (code: string): LinkActionResult => ({ ok: false, error: MESSAGES[code] ?? "No pudimos guardar. Probá de nuevo." });
const id = (v: unknown) => (typeof v === "string" ? v.slice(0, 64) : "");

/** RF-19: titulares y personas a cargo, por nombre o celular. */
export async function searchLinkTargetsAction(query: unknown): Promise<CustomerOption[]> {
  if (typeof query !== "string") return [];
  const found = await searchLinkTargets({ store: customersStore() }, await getActor(), query.slice(0, 100));
  return found.map(optionOf);
}

/** RF-19 a RF-22: vincula un cliente sin cuenta con un titular o una persona a cargo. */
export async function linkCustomersAction(manualId: unknown, targetId: unknown): Promise<LinkActionResult> {
  const r = await linkCustomers({ store: customersStore() }, await getActor(), id(manualId), id(targetId), new Date());
  if (!r.ok) return failed(r.error);
  revalidatePath("/colo/clientes");
  return { ok: true };
}

/** RF-22b: lo vuelve a separar; sus turnos futuros tienen un enlace nuevo (Colo lo reenvía desde la agenda). */
export async function unlinkCustomerAction(manualId: unknown): Promise<LinkActionResult> {
  const issuer = await requestLinkIssuer();
  const r = await unlinkCustomer({ store: customersStore(), newLink: (a) => issuer.issue(a) }, await getActor(), id(manualId), new Date());
  if (!r.ok) return failed(r.error);
  revalidatePath("/colo/clientes");
  return { ok: true };
}

/** RF-18: Colo aprueba: es la misma persona; sus turnos pasan a la cuenta. */
export async function approveLinkingAction(manualId: unknown): Promise<LinkActionResult> {
  const r = await approveLinking({ store: customersStore() }, await getActor(), id(manualId), new Date());
  if (!r.ok) return failed(r.error);
  revalidatePath("/colo/clientes");
  return { ok: true };
}

/** RF-18: Colo rechaza: no es la misma persona; la cuenta se queda sin ese celular. */
export async function rejectLinkingAction(manualId: unknown): Promise<LinkActionResult> {
  const r = await rejectLinking({ store: customersStore() }, await getActor(), id(manualId), new Date());
  if (!r.ok) return failed(r.error);
  revalidatePath("/colo/clientes");
  return { ok: true };
}
