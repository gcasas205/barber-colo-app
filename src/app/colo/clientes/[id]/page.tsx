import type { Metadata } from "next";
import { connection } from "next/server";
import { getActor } from "@/server/auth/actor";
import { getCustomerFile } from "@/server/customer-file";
import { DemoBanner } from "../../../_sesion/DemoBanner";
import { NoAccess } from "../../../_sesion/NoAccess";
import { AppFrame } from "../../../_sesion/AppFrame";
import { CustomerFileView } from "../CustomerFileView";
import { toFileView } from "../file-view";

/** Con sesión y CSP con nonce: ruta bloqueante (RNF-4 de la 002). */
export const instant = false;

export const metadata: Metadata = { title: "Ficha · El Colo", robots: { index: false } };

/** Spec 008, RF-27, RF-28: la ficha del cliente (solo Colo, RF-31). */
export default async function FichaPage({ params }: PageProps<"/colo/clientes/[id]">) {
  await connection();
  const actor = await getActor();
  if (actor.kind !== "barber") return <NoAccess actor={actor} />;
  const { id } = await params;
  const file = await getCustomerFile(actor, id, new Date());
  return (
    <AppFrame area="colo" current="/colo/clientes" banner={actor.demo ? <DemoBanner /> : null}>
      {file.ok ? <CustomerFileView file={toFileView(file.value)} /> : <p className="text-[17px]">No encontramos ese cliente.</p>}
    </AppFrame>
  );
}
