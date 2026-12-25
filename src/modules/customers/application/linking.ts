import type { Actor } from "@/modules/identity";
import { err, ok, type Result } from "@/shared/kernel";
import { PhoneConflictError, type CustomerRow, type CustomersStore, type CustomersTx, type LinkedManual, type NewLink, type PendingLinking } from "./ports";

type Deps = { store: CustomersStore };
/** `lockCustomers` solo devuelve clientes no dados de baja; además, no vinculados. */
const isActive = (c: CustomerRow | undefined): c is CustomerRow => !!c && !c.linkedTo;

/**
 * Spec 005, RF-20 (y RF-18): une `manual` (sin cuenta) a `target` (de una cuenta).
 * - Colo la hace a mano (`barber`): mueve todos sus turnos, que pierden el enlace (clarificación 4), y guarda cuáles
 *   movió para poder deshacerlo. Nace aprobada.
 * - Al registrarse la cuenta (`system`): se une para que la cuenta pueda guardar su celular, pero queda PENDIENTE
 *   (decisión del 2026-12-25): no se mueve nada ni se toca el enlace hasta que Colo apruebe.
 */
export async function linkInTx(
  tx: CustomersTx,
  manualId: string,
  targetId: string,
  by: { kind: "system" | "barber"; userId: string | null },
  now: Date,
): Promise<void> {
  const approved = by.kind === "barber";
  const moved = approved ? await tx.moveAppointments(manualId, targetId) : [];
  await tx.linkGuest(manualId, targetId);
  await tx.recordLinking({ manualId, targetId, at: now, by: by.kind, userId: by.userId, movedAppointmentIds: moved, approved });
}

/** RF-19, RF-21: solo un cliente sin cuenta, activo, con un titular o una persona a cargo activos. */
function linkable(rows: CustomerRow[], manualId: string, targetId: string): boolean {
  const manual = rows.find((c) => c.id === manualId);
  const target = rows.find((c) => c.id === targetId);
  return manualId !== targetId && isActive(manual) && manual.role === "guest" && isActive(target) && target.role !== "guest";
}

/** Spec 005, RF-19 a RF-21: Colo vincula un cliente sin cuenta con un titular o una persona a cargo. */
export async function linkCustomers(
  deps: Deps,
  actor: Actor,
  manualId: string,
  targetId: string,
  now: Date,
): Promise<Result<void, "NOT_ALLOWED" | "NOT_LINKABLE">> {
  if (actor.kind !== "barber") return err("NOT_ALLOWED");
  return deps.store.transaction(async (tx) => {
    const rows = await tx.lockCustomers([manualId, targetId]);
    if (!linkable(rows, manualId, targetId)) return err("NOT_LINKABLE" as const);
    await linkInTx(tx, manualId, targetId, { kind: "barber", userId: actor.userId }, now);
    return ok(undefined);
  });
}

/**
 * Spec 005, RF-22b: Colo deshace una vinculación. El cliente vuelve a ser sin cuenta, recupera los turnos que se
 * movieron (los que siguen en la cuenta) y sus turnos futuros tienen un enlace nuevo. Si otro cliente tomó su
 * celular mientras tanto, no se desvincula.
 */
export async function unlinkCustomer(
  deps: Deps & { newLink: NewLink },
  actor: Actor,
  manualId: string,
  now: Date,
): Promise<Result<void, "NOT_ALLOWED" | "NOT_LINKED" | "PHONE_TAKEN">> {
  if (actor.kind !== "barber") return err("NOT_ALLOWED");
  const run = () =>
    deps.store.transaction(async (tx): Promise<Result<void, "NOT_LINKED">> => {
      await tx.lockCustomers([manualId]); // dos pedidos a la vez: el segundo ya no encuentra la vinculación abierta
      const linking = await tx.openLinkingOf(manualId);
      if (!linking || linking.pending) return err("NOT_LINKED"); // una pendiente no se desvincula: se rechaza
      await tx.lockCustomers([linking.targetId]);
      await tx.unlinkCustomer(manualId);
      await tx.moveAppointmentsBack(linking.movedAppointmentIds, linking.targetId, manualId);
      await tx.closeLinking(linking.id, now, actor.userId);
      await tx.reissueLinks(manualId, now, deps.newLink);
      return ok(undefined);
    });
  try {
    return await run();
  } catch (e) {
    if (e instanceof PhoneConflictError) return err("PHONE_TAKEN");
    throw e;
  }
}

/** Spec 005, RF-18 (cambio del 2026-12-25): las cuentas que se registraron con el celular de un cliente y esperan a Colo. */
export async function listPendingLinkings(deps: Deps, actor: Actor): Promise<PendingLinking[]> {
  if (actor.kind !== "barber") return [];
  return deps.store.transaction((tx) => tx.pendingLinkings());
}

/** La vinculación pendiente de `manualId`, con las dos filas bloqueadas; null si no hay o ya se resolvió. */
async function lockPending(tx: CustomersTx, manualId: string) {
  await tx.lockCustomers([manualId]); // dos decisiones a la vez: la segunda ya no la encuentra pendiente
  const linking = await tx.openLinkingOf(manualId);
  if (!linking?.pending) return null;
  const rows = await tx.lockCustomers([linking.manualId, linking.targetId]);
  return { linking, manual: rows.find((c) => c.id === linking.manualId), target: rows.find((c) => c.id === linking.targetId) };
}

/**
 * Colo aprueba: es la misma persona. Los turnos del cliente pasan a la cuenta y su enlace deja de servir (igual que
 * una vinculación hecha por Colo).
 */
export async function approveLinking(deps: Deps, actor: Actor, manualId: string, now: Date): Promise<Result<void, "NOT_ALLOWED" | "NOT_PENDING">> {
  if (actor.kind !== "barber") return err("NOT_ALLOWED");
  return deps.store.transaction(async (tx) => {
    const pending = await lockPending(tx, manualId);
    if (!pending) return err("NOT_PENDING" as const);
    const moved = await tx.moveAppointments(pending.linking.manualId, pending.linking.targetId);
    await tx.approveLinking(pending.linking.id, now, moved);
    return ok(undefined);
  });
}

/**
 * Colo rechaza: no es la misma persona. A la cuenta se le saca el celular (si todavía es ese) y el cliente vuelve a ser
 * el de antes, con su turno y su enlace. Si otro cliente ya tomó el celular del cliente, no se puede.
 */
export async function rejectLinking(deps: Deps, actor: Actor, manualId: string, now: Date): Promise<Result<void, "NOT_ALLOWED" | "NOT_PENDING" | "PHONE_TAKEN">> {
  if (actor.kind !== "barber") return err("NOT_ALLOWED");
  const run = () =>
    deps.store.transaction(async (tx): Promise<Result<void, "NOT_PENDING">> => {
      const pending = await lockPending(tx, manualId);
      if (!pending) return err("NOT_PENDING");
      const { linking, manual, target } = pending;
      if (manual?.phone && target?.phone === manual.phone) await tx.clearPhone(linking.targetId);
      await tx.unlinkCustomer(linking.manualId);
      await tx.closeLinking(linking.id, now, actor.userId);
      return ok(undefined);
    });
  try {
    return await run();
  } catch (e) {
    if (e instanceof PhoneConflictError) return err("PHONE_TAKEN");
    throw e;
  }
}

/**
 * Spec 005, RF-22b: lo que está vinculado a cada cuenta de la lista de Clientes. Un cliente vinculado deja de
 * ser un cliente de la lista, así que "Desvincular" vive en la tarjeta de la cuenta. Solo Colo.
 */
export async function listLinkedManuals(deps: Deps, actor: Actor, holderIds: string[]): Promise<Record<string, LinkedManual[]>> {
  if (actor.kind !== "barber" || holderIds.length === 0) return {};
  const rows = await deps.store.transaction((tx) => tx.openLinkingsOfHolders(holderIds));
  const byHolder: Record<string, LinkedManual[]> = {};
  for (const { holderId, linked } of rows) (byHolder[holderId] ??= []).push(linked);
  return byHolder;
}
