import type { Metadata } from "next";
import { connection } from "next/server";
import { getActor } from "@/server/auth/actor";
import { DemoBanner } from "../../_sesion/DemoBanner";
import { NoAccess } from "../../_sesion/NoAccess";
import { AppFrame } from "../../_sesion/AppFrame";
import { ColoSignOut } from "../ColoNav";
import { clientesPage, pendingView } from "../clientes-data";
import { CustomerList } from "../CustomerList";

/** Con sesión y CSP con nonce: ruta bloqueante (RNF-4 de la 002). */
export const instant = false;

export const metadata: Metadata = { title: "Clientes · El Colo", robots: { index: false } };

/** RF-19 a RF-21 de la 002: la lista de clientes, ahora como sección del panel (spec 004, RF-21). */
export default async function ClientesPage() {
  await connection();
  const actor = await getActor();
  if (actor.kind !== "barber") return <NoAccess actor={actor} />;
  const [initial, pending] = await Promise.all([clientesPage(actor, null), pendingView(actor)]);
  return (
    <AppFrame area="colo" current="/colo/clientes" banner={actor.demo ? <DemoBanner /> : null}>
      <div className="flex flex-col gap-1">
        <h1 className="text-[28px] font-bold leading-tight">Clientes</h1>
        <p className="text-tinta-suave">Del más nuevo al más antiguo.</p>
      </div>
      <CustomerList initial={initial} pending={pending} />
      <ColoSignOut />
    </AppFrame>
  );
}
