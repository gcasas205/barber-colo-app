import "server-only";
import { listCustomers, listLinkedManuals, listPendingLinkings, type ListCursor } from "@/modules/customers";
import type { Actor } from "@/modules/identity";
import { customersStore } from "@/server/customers";
import type { ClientesPage, PendingView } from "./clientes-types";

/** Una tanda de la lista de Clientes (RF-19 de la 002) con lo vinculado a cada cuenta (spec 005, RF-22b). */
export async function clientesPage(actor: Actor, after: ListCursor | null): Promise<ClientesPage> {
  const deps = { store: customersStore() };
  const list = await listCustomers(deps, actor, after);
  const { items, next } = list.ok ? list.value : { items: [], next: null };
  const linked = await listLinkedManuals(deps, actor, items.filter((c) => c.role === "holder").map((c) => c.id));
  return {
    items,
    next,
    linked: Object.fromEntries(Object.entries(linked).map(([holder, list]) => [holder, list.map((l) => ({ ...l, linkedAt: l.linkedAt.getTime() }))])),
  };
}

/** Spec 005, RF-18 (cambio del 2026-12-25): las cuentas que se registraron con el celular de un cliente y esperan a Colo. */
export async function pendingView(actor: Actor): Promise<PendingView[]> {
  return (await listPendingLinkings({ store: customersStore() }, actor)).map((p) => ({
    id: p.id,
    manualId: p.manualId,
    manualName: p.manualName,
    targetName: p.targetName,
    linkedAt: p.linkedAt.getTime(),
  }));
}
