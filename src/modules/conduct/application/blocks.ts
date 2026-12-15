import type { Actor } from "@/modules/identity";
import { err, ok, type Result } from "@/shared/kernel";
import { validateBlockNote } from "../domain/conduct";
import type { ConductDeps } from "./ports";

// Spec 008 (RF-18, RF-31, CU-20): solo Colo bloquea y desbloquea. Bloquear no cancela el turno futuro ni avisa al
// cliente (DA-9): la ficha se lo muestra a Colo para que decida (RF-20).

const NOT_ALLOWED = err("NOT_ALLOWED" as const);

export async function blockCustomer(
  deps: ConductDeps,
  actor: Actor,
  customerId: string,
  rawNote: string,
  now: Date,
): Promise<Result<void, "NOT_ALLOWED" | "NOT_FOUND" | "NOTE_LENGTH" | "ALREADY_BLOCKED">> {
  if (actor.kind !== "barber") return NOT_ALLOWED;
  const note = validateBlockNote(rawNote);
  if (!note.ok) return note;
  return deps.transaction(async (tx) => {
    if (!(await tx.lockCustomer(customerId))) return err("NOT_FOUND" as const);
    if (await tx.openBlock(customerId)) return err("ALREADY_BLOCKED" as const);
    await tx.block(customerId, actor.userId, note.value, now);
    return ok(undefined);
  });
}

export async function unblockCustomer(
  deps: ConductDeps,
  actor: Actor,
  customerId: string,
  now: Date,
): Promise<Result<void, "NOT_ALLOWED" | "NOT_FOUND" | "NOT_BLOCKED">> {
  if (actor.kind !== "barber") return NOT_ALLOWED;
  return deps.transaction(async (tx) => {
    if (!(await tx.lockCustomer(customerId))) return err("NOT_FOUND" as const);
    if (!(await tx.openBlock(customerId))) return err("NOT_BLOCKED" as const);
    await tx.unblock(customerId, actor.userId, now);
    return ok(undefined);
  });
}
