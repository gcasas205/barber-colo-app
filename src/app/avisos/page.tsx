import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getInbox } from "@/modules/notifications";
import { getActor } from "@/server/auth/actor";
import { notificationsDeps } from "@/server/notifications";
import { AppFrame } from "../_sesion/AppFrame";
import { DemoBanner } from "../_sesion/DemoBanner";
import { AvisosError, AvisosList, type AvisoView } from "./AvisosList";

/** Con sesión y CSP con nonce: ruta bloqueante, sin <Suspense> (RNF-4 de la 002). */
export const instant = false;

export const metadata: Metadata = { title: "Avisos · El Colo", robots: { index: false } };

/** Spec 006, RF-14 a RF-17: la bandeja de avisos (cliente, invitado o Colo). */
export default async function AvisosPage() {
  await connection();
  const actor = await getActor();
  if (actor.kind === "none") redirect("/");
  const now = new Date();
  let items: AvisoView[] | null = null;
  try {
    const inbox = await getInbox(notificationsDeps(), actor, now);
    if (inbox.ok) items = inbox.value.map((i) => ({ id: i.id, title: i.title, body: i.body, url: i.url, createdAt: i.createdAt.getTime(), unread: i.unread, state: i.state }));
  } catch {
    items = null;
  }
  const demo = actor.kind !== "guest" && actor.demo;
  return (
    <AppFrame area={actor.kind === "barber" ? "colo" : "cliente"} current="/avisos" width="angosto" banner={demo ? <DemoBanner /> : null}>
      <h1 className="text-[28px] font-bold leading-tight">Avisos</h1>
      {items ? <AvisosList items={items} now={now.getTime()} /> : <AvisosError />}
    </AppFrame>
  );
}
