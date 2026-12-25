"use server";

import { revalidatePath } from "next/cache";
import { dismissLinkNotice, linkCustomers, searchCustomers, setNickname, unlinkCustomer, type ListCursor } from "@/modules/customers";
import { getActor } from "@/server/auth/actor";
import { customersStore } from "@/server/customers";
import { linkIssuer } from "@/server/links";
import type { CustomerMatch } from "./cargar-types";
import { clientesPage } from "./clientes-data";
import type { ClientesPage, LinkResult } from "./clientes-types";

export type NicknameState = { error?: string; saved?: boolean };

/** RF-20: Colo pone, cambia o borra (vacío) un sobrenombre. La autorización está en el caso de uso. */
export async function saveNicknameAction(_prev: NicknameState, form: FormData): Promise<NicknameState> {
  const result = await setNickname(
    { store: customersStore() },
    await getActor(),
    String(form.get("customerId") ?? ""),
    String(form.get("nickname") ?? "").slice(0, 200),
  );
  if (!result.ok) return { error: result.error === "NICKNAME_LENGTH" ? "NICKNAME_LENGTH" : "TRY_AGAIN" };
  revalidatePath("/colo/clientes");
  return { saved: true };
}

/** RF-19: la siguiente tanda de 50 (y desde la 005, lo vinculado a cada cuenta). */
export async function loadMoreCustomers(after: ListCursor | null): Promise<ClientesPage> {
  return clientesPage(await getActor(), after);
}

/** Textos para Colo de lo que puede salir mal al vincular o desvincular. */
const MESSAGES: Record<string, string> = {
  NOT_LINKABLE: "Esa persona ya no se puede vincular: ya está vinculada o dejó de existir.",
  NOT_LINKED: "Ese cliente ya no está vinculado.",
  PHONE_TAKEN: "No se puede desvincular: el celular de este cliente lo usa ahora otro cliente (por ejemplo, la propia cuenta). Primero tiene que cambiarlo.",
  NOT_ALLOWED: "No tenés permiso para hacer esto.",
  NO_LINK: "Todavía no se puede armar el enlace del turno. Avisale a Gonzalo.",
};
const fail = (code: string): LinkResult => ({ ok: false, error: MESSAGES[code] ?? "No pudimos guardar. Probá de nuevo." });
const isMissingLinkEnv = (e: unknown) => e instanceof Error && /LINK_(TOKEN_SECRET|HASH_PEPPER)/.test(e.message);

/** Spec 005, RF-19 a RF-21: vincula un cliente sin cuenta con un titular o una persona a cargo. */
export async function linkCustomersAction(manualId: unknown, targetId: unknown): Promise<LinkResult> {
  if (typeof manualId !== "string" || typeof targetId !== "string") return fail("TRY_AGAIN");
  const r = await linkCustomers({ store: customersStore() }, await getActor(), manualId, targetId, new Date());
  if (r.ok) revalidatePath("/colo/clientes");
  return r.ok ? { ok: true } : fail(r.error);
}

/** Spec 005, RF-22b: deshace una vinculación; los turnos futuros reciben un enlace nuevo (no el viejo). */
export async function unlinkCustomerAction(manualId: unknown): Promise<LinkResult> {
  if (typeof manualId !== "string") return fail("TRY_AGAIN");
  const issuer = linkIssuer("");
  const newLink = (id: string) => {
    const { nonce, hash } = issuer.issue(id);
    return { nonce, hash };
  };
  try {
    const r = await unlinkCustomer({ store: customersStore(), newLink }, await getActor(), manualId, new Date());
    if (r.ok) revalidatePath("/colo/clientes");
    return r.ok ? { ok: true } : fail(r.error);
  } catch (e) {
    if (isMissingLinkEnv(e)) return fail("NO_LINK");
    throw e;
  }
}

/** Spec 005, RF-19: a quién se puede vincular un cliente sin cuenta (titulares y personas a cargo). */
export async function searchLinkTargetsAction(query: unknown): Promise<CustomerMatch[]> {
  if (typeof query !== "string") return [];
  const found = await searchCustomers({ store: customersStore() }, await getActor(), query.slice(0, 60));
  return found.filter((c) => c.kind !== "guest");
}

/** Spec 005, RF-18: los avisos ya se vieron (se muestran una vez; después, "Desvincular" sigue en la tarjeta). */
export async function markLinkNoticesSeenAction(ids: unknown): Promise<void> {
  if (!Array.isArray(ids)) return;
  const actor = await getActor();
  const now = new Date();
  for (const id of ids.slice(0, 50)) if (typeof id === "string") await dismissLinkNotice({ store: customersStore() }, actor, id, now);
}
