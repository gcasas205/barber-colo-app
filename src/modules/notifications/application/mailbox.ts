import type { Actor } from "@/modules/identity";
import type { Mailbox } from "./ports";

/** Bandeja y usuario de la sesión: Colo (cualquier cuenta de barbero, DA-10) o el cliente o invitado. */
export function mailboxOf(actor: Actor): { mailbox: Mailbox; userId: string } | null {
  if (actor.kind === "barber") return { mailbox: { audience: "barber" }, userId: actor.userId };
  if (actor.kind === "customer" || actor.kind === "guest") return { mailbox: { audience: "customer", userId: actor.userId }, userId: actor.userId };
  return null;
}

export const NOT_ALLOWED = { ok: false, error: "NOT_ALLOWED" } as const;
