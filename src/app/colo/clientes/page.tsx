import type { Metadata } from "next";
import { connection } from "next/server";
import { listCustomers, listPendingLinkings } from "@/modules/customers";
import { getActor } from "@/server/auth/actor";
import { customersStore } from "@/server/customers";
import { DemoBanner } from "../../_sesion/DemoBanner";
import { NoAccess } from "../../_sesion/NoAccess";
import { AppFrame } from "../../_sesion/AppFrame";
import { ColoSignOut } from "../ColoNav";
import { CustomerList } from "../CustomerList";
import { PendingLinkings } from "../Linking";

/** Con sesión y CSP con nonce: ruta bloqueante (RNF-4 de la 002). */
export const instant = false;

export const metadata: Metadata = { title: "Clientes · El Colo", robots: { index: false } };

/**
 * RF-19 a RF-21 de la 002: la lista de clientes, ahora como sección del panel (spec 004, RF-21). Spec 005, T9: avisos
 * por aprobar, vincular y desvincular.
 */
export default async function ClientesPage() {
  await connection();
  const actor = await getActor();
  if (actor.kind !== "barber") return <NoAccess actor={actor} />;
  const store = { store: customersStore() };
  // Spec 005, RF-18: las cuentas que esperan la aprobación de Colo, arriba de la lista.
  const [list, pending] = await Promise.all([listCustomers(store, actor, null), listPendingLinkings(store, actor)]);
  const { items, next } = list.ok ? list.value : { items: [], next: null };
  return (
    <AppFrame area="colo" current="/colo/clientes" banner={actor.demo ? <DemoBanner /> : null}>
      <div className="flex flex-col gap-1">
        <h1 className="text-[28px] font-bold leading-tight">Clientes</h1>
        <p className="text-tinta-suave">Del más nuevo al más antiguo.</p>
      </div>
      <PendingLinkings items={pending.map(({ id, manualId, manualName, targetName }) => ({ id, manualId, manualName, targetName }))} />
      <CustomerList initial={items} next={next} />
      <ColoSignOut />
    </AppFrame>
  );
}
