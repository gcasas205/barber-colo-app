import type { Actor } from "@/modules/identity";
import { err, ok, type Result } from "@/shared/kernel";
import { PhoneConflictError, type CustomerRow, type CustomersStore, type CustomersTx, type LinkedManual, type LinkNotice, type NewLink } from "./ports";

type Deps = { store: CustomersStore };
/** `lockCustomers` solo devuelve clientes no dados de baja; además, no vinculados. */
const isActive = (c: CustomerRow | undefined): c is CustomerRow => !!c && !c.linkedTo;

/**
 * Spec 005, RF-20 (y RF-18): une `manual` (sin cuenta) a `target` (de una cuenta). Mueve todos sus turnos, que
 * pierden el enlace (clarificación 4), y guarda cuáles movió para poder deshacerlo.
 */
export async function linkInTx(
  tx: CustomersTx,
  manualId: string,
  targetId: string,
  by: { kind: "system" | "barber"; userId: string | null },
  now: Date,
): Promise<void> {
  const moved = await tx.moveAppointments(manualId, targetId);
  await tx.linkGuest(manualId, targetId);
  await tx.recordLinking({ manualId, targetId, at: now, by: by.kind, userId: by.userId, movedAppointmentIds: moved });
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
      if (!linking) return err("NOT_LINKED");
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

/** Spec 005, RF-18: las vinculaciones que hizo el sistema y Colo todavía no vio. */
export async function listLinkNotices(deps: Deps, actor: Actor): Promise<LinkNotice[]> {
  if (actor.kind !== "barber") return [];
  return deps.store.transaction((tx) => tx.unseenLinkNotices());
}

export async function dismissLinkNotice(deps: Deps, actor: Actor, id: string, now: Date): Promise<void> {
  if (actor.kind !== "barber") return;
  await deps.store.transaction((tx) => tx.markLinkNoticeSeen(id, now));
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
