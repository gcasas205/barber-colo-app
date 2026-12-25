"use server";

import { z } from "zod";
import { getInbox, markInboxRead, sendTest, subscribe, unreadCount, unsubscribe } from "@/modules/notifications";
import { getActor } from "@/server/auth/actor";
import { deliverSoon, notificationsDeps } from "@/server/notifications";
import { type AvisoView, toAvisoView } from "./aviso-view";

/** Cuántos avisos muestra la ventana de la campana; el resto está en la bandeja (Avisos). */
const POPOVER_ITEMS = 8;

const Subscription = z.object({
  endpoint: z.string().max(1000),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
});

/** RF-6, RF-12: guarda la suscripción de este celular para la sesión (también al abrir la app, por si cambió). */
export async function saveSubscriptionAction(input: unknown): Promise<boolean> {
  const parsed = Subscription.safeParse(input);
  if (!parsed.success) return false;
  const r = await subscribe(notificationsDeps(), await getActor(), parsed.data, new Date());
  return r.ok;
}

/** RF-10: "Desactivar" (el navegador ya se desuscribió). */
export async function removeSubscriptionAction(endpoint: string): Promise<void> {
  if (typeof endpoint !== "string" || endpoint.length > 1000) return;
  await unsubscribe(notificationsDeps(), await getActor(), endpoint);
}

/** RF-9: aviso de prueba a la bandeja y a los celulares de la sesión. */
export async function sendTestAction(): Promise<boolean> {
  const r = await sendTest(notificationsDeps(), await getActor(), new Date());
  if (r.ok) deliverSoon();
  return r.ok;
}

/** RF-14, RF-16: la cantidad de la campana (al llegar un push o al volver a mostrar la pantalla). */
export async function unreadCountAction(): Promise<number> {
  return unreadCount(notificationsDeps(), await getActor(), new Date());
}

/** RF-15: marca leídos los que se ven (solo los propios). */
export async function markReadAction(ids: string[]): Promise<void> {
  if (!Array.isArray(ids)) return;
  await markInboxRead(notificationsDeps(), await getActor(), ids.slice(0, 100).map(String), new Date());
}

/**
 * RF-14: lo que muestra la ventana de la campana: los últimos avisos de la bandeja (null si no se pudo leer).
 * `now` es la hora del servidor, para que "hace 5 min" no dependa del reloj del celular.
 */
export async function recentAvisosAction(): Promise<{ items: AvisoView[]; now: number } | null> {
  const now = new Date();
  try {
    const inbox = await getInbox(notificationsDeps(), await getActor(), now);
    return inbox.ok ? { items: inbox.value.slice(0, POPOVER_ITEMS).map(toAvisoView), now: now.getTime() } : null;
  } catch {
    return null;
  }
}
