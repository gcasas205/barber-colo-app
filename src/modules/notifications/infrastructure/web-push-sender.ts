import webpush from "web-push";
import type { PushSender } from "../application/ports";

export type VapidKeys = { publicKey: string; privateKey: string; subject: string };
type Send = (typeof webpush)["sendNotification"];

/** Tiempo máximo de cada envío: el reloj tiene ~8 s para todo (plan §4). */
const TIMEOUT_MS = 5000;

const statusOf = (e: unknown): number | "network" => {
  const code = (e as { statusCode?: unknown } | null)?.statusCode;
  return typeof code === "number" ? code : "network";
};

/**
 * Push estándar (Web Push con VAPID, contenido cifrado con RFC 8291) con la librería `web-push`. Nunca lanza:
 * devuelve el código del servicio de push o "network". No registra nada (ni el endpoint ni el contenido, RNF-3).
 */
export function createWebPushSender(keys: VapidKeys, send: Send = webpush.sendNotification): PushSender {
  return {
    async send(sub, payload, opts) {
      try {
        const r = await send({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.authSecret } }, payload, {
          vapidDetails: keys,
          TTL: opts.ttl,
          urgency: opts.urgency,
          ...(opts.topic ? { topic: opts.topic } : {}),
          contentEncoding: "aes128gcm",
          timeout: TIMEOUT_MS,
        });
        return r.statusCode;
      } catch (e) {
        return statusOf(e);
      }
    },
  };
}
