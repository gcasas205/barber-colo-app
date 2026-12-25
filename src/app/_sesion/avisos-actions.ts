"use server";

import { revalidatePath } from "next/cache";
import { dismissBarberNotice, getMyAppointments, getNewByDay } from "@/modules/appointments";
import { dismissLinkNotice, listLinkNotices } from "@/modules/customers";
import { appointmentsDeps } from "@/server/appointments";
import { getActor } from "@/server/auth/actor";
import { customersStore } from "@/server/customers";
import { noticeViewOf } from "../turnos/notice-view";
import { avisoOfLink, avisoOfNotice, avisosOfNewDays, type Aviso } from "./avisos";

/**
 * Los avisos de la campanita del encabezado, según quién es (pedido del 2026-12-25):
 * - un cliente (o invitado): lo último que Colo hizo con sus turnos y no vio;
 * - Colo: las cuentas que se vincularon solas y los turnos nuevos de cada día.
 * Sin sesión, ninguno. La autorización está en cada caso de uso.
 */
export async function loadAvisosAction(): Promise<Aviso[]> {
  const actor = await getActor();
  const now = new Date();
  if (actor.kind === "barber") {
    const [links, news] = await Promise.all([listLinkNotices({ store: customersStore() }, actor), getNewByDay(appointmentsDeps(), actor, now)]);
    return [...links.map(avisoOfLink), ...(news.ok ? avisosOfNewDays(news.value) : [])];
  }
  if (actor.kind === "customer" || actor.kind === "guest") {
    const mine = await getMyAppointments(appointmentsDeps(), actor, now);
    return mine.notice ? [avisoOfNotice(noticeViewOf(mine.notice))] : [];
  }
  return [];
}

/** "Entendido": el aviso se da por visto. Revalida la pantalla que también lo muestra. */
export async function dismissAvisoAction(via: unknown, id: unknown): Promise<void> {
  if (typeof id !== "string" || id.length > 64) return;
  const actor = await getActor();
  const now = new Date();
  if (via === "turno") {
    await dismissBarberNotice(appointmentsDeps(), actor, id, now);
    revalidatePath("/turnos");
  } else if (via === "vinculacion") {
    await dismissLinkNotice({ store: customersStore() }, actor, id, now);
    revalidatePath("/colo/clientes");
  }
}
