"use server";

import { revalidatePath } from "next/cache";
import { dismissBarberNotice, getMyAppointments, getNewByDay } from "@/modules/appointments";
import { listPendingLinkings } from "@/modules/customers";
import { appointmentsDeps } from "@/server/appointments";
import { getActor } from "@/server/auth/actor";
import { customersStore } from "@/server/customers";
import { noticeViewOf } from "../turnos/notice-view";
import { avisoOfNotice, avisoOfPending, avisosOfNewDays, type Aviso } from "./avisos";

/**
 * Los avisos de la campanita del encabezado, según quién es (pedido del 2026-12-25):
 * - un cliente (o invitado): lo último que Colo hizo con sus turnos y no vio;
 * - Colo: las vinculaciones por aprobar y los turnos nuevos de cada día.
 * Sin sesión, ninguno. La autorización está en cada caso de uso.
 */
export async function loadAvisosAction(): Promise<Aviso[]> {
  const actor = await getActor();
  const now = new Date();
  if (actor.kind === "barber") {
    const [pending, news] = await Promise.all([listPendingLinkings({ store: customersStore() }, actor), getNewByDay(appointmentsDeps(), actor, now)]);
    return [...pending.map(avisoOfPending), ...(news.ok ? avisosOfNewDays(news.value) : [])];
  }
  if (actor.kind === "customer" || actor.kind === "guest") {
    const mine = await getMyAppointments(appointmentsDeps(), actor, now);
    return mine.notice ? [avisoOfNotice(noticeViewOf(mine.notice))] : [];
  }
  return [];
}

/** "Entendido": el aviso de Colo al cliente se da por visto. Revalida la pantalla que también lo muestra. */
export async function dismissAvisoAction(eventId: unknown): Promise<void> {
  if (typeof eventId !== "string" || eventId.length > 64) return;
  await dismissBarberNotice(appointmentsDeps(), await getActor(), eventId, new Date());
  revalidatePath("/turnos");
}
