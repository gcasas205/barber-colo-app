/** Ayudas del navegador para los avisos (spec 006). Solo se usan dentro de efectos o de toques. */

export const SW_URL = "/sw.js";

/** La clave pública VAPID (base64url) como la pide `pushManager.subscribe`. */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64url.length / 4) * 4, "=");
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration(SW_URL);
  return (await reg?.pushManager?.getSubscription()) ?? null;
}

/** Evento de la ventana para que las campanas se pongan al día (al leer la bandeja o al llegar un push). */
export const NOTICES_CHANGED = "avisos-cambiaron";
