"use server";

import { revalidatePath } from "next/cache";
import { approveLinking, linkCustomers, rejectLinking, setNickname, unlinkCustomer, type ListCursor } from "@/modules/customers";
import type { Actor } from "@/modules/identity";
import { getActor } from "@/server/auth/actor";
import { customersStore } from "@/server/customers";
import { linkIssuer } from "@/server/links";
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
  NOT_PENDING: "Esa vinculación ya se resolvió.",
  PHONE_TAKEN: "No se puede deshacer: el celular de este cliente lo usa ahora otro cliente (por ejemplo, la propia cuenta). Primero tiene que cambiarlo.",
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

/** Spec 005, RF-18 (2026-12-25): la decisión de Colo sobre una vinculación pendiente; revalida Clientes si salió bien. */
async function decide(manualId: unknown, run: (id: string, actor: Actor) => Promise<{ ok: true } | { ok: false; error: string }>): Promise<LinkResult> {
  if (typeof manualId !== "string") return fail("TRY_AGAIN");
  const r = await run(manualId, await getActor());
  if (r.ok) revalidatePath("/colo/clientes");
  return r.ok ? { ok: true } : fail(r.error);
}

/** Colo aprueba: los turnos del cliente pasan a la cuenta. */
export async function approveLinkingAction(manualId: unknown): Promise<LinkResult> {
  return decide(manualId, (id, actor) => approveLinking({ store: customersStore() }, actor, id, new Date()));
}

/** Colo rechaza: a la cuenta se le saca el celular y el cliente queda como estaba. */
export async function rejectLinkingAction(manualId: unknown): Promise<LinkResult> {
  return decide(manualId, (id, actor) => rejectLinking({ store: customersStore() }, actor, id, new Date()));
}
