import "server-only";
import { listCustomers, listLinkedManuals, listLinkNotices, type ListCursor } from "@/modules/customers";
import type { Actor } from "@/modules/identity";
import { customersStore } from "@/server/customers";
import type { ClientesPage, NoticeView } from "./clientes-types";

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

/** Spec 005, RF-18: las cuentas que se vincularon solas y Colo todavía no vio. */
export async function noticesView(actor: Actor): Promise<NoticeView[]> {
  return (await listLinkNotices({ store: customersStore() }, actor)).map((n) => ({ ...n, linkedAt: n.linkedAt.getTime() }));
}
