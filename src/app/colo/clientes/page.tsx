import type { Metadata } from "next";
import { connection } from "next/server";
import { listCustomers, listLinkNotices } from "@/modules/customers";
import { getActor } from "@/server/auth/actor";
import { customersStore } from "@/server/customers";
import { DemoBanner } from "../../_sesion/DemoBanner";
import { NoAccess } from "../../_sesion/NoAccess";
import { AppFrame } from "../../_sesion/AppFrame";
import { ColoSignOut } from "../ColoNav";
import { CustomerList } from "../CustomerList";
import { LinkNotices } from "../Linking";

/** Con sesión y CSP con nonce: ruta bloqueante (RNF-4 de la 002). */
export const instant = false;

export const metadata: Metadata = { title: "Clientes · El Colo", robots: { index: false } };

/**
 * RF-19 a RF-21 de la 002: la lista de clientes, ahora como sección del panel (spec 004, RF-21). Spec 005, T9: avisos
 * de vinculación, vincular y desvincular.
 */
export default async function ClientesPage() {
  await connection();
  const actor = await getActor();
  if (actor.kind !== "barber") return <NoAccess actor={actor} />;
  const store = { store: customersStore() };
  // Spec 005, RF-18: los avisos de vinculaciones automáticas, arriba de la lista.
  const [list, notices] = await Promise.all([listCustomers(store, actor, null), listLinkNotices(store, actor)]);
  const { items, next } = list.ok ? list.value : { items: [], next: null };
  return (
    <AppFrame area="colo" current="/colo/clientes" banner={actor.demo ? <DemoBanner /> : null}>
      <div className="flex flex-col gap-1">
        <h1 className="text-[28px] font-bold leading-tight">Clientes</h1>
        <p className="text-tinta-suave">Del más nuevo al más antiguo.</p>
      </div>
      <LinkNotices notices={notices.map(({ id, manualId, manualName, targetName }) => ({ id, manualId, manualName, targetName }))} />
      <CustomerList initial={items} next={next} />
      <ColoSignOut />
    </AppFrame>
  );
}
