export type PushEnvironment = {
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  isIos: boolean;
  /** Abierta desde el ícono de inicio (instalada). */
  standalone: boolean;
  permission: "default" | "granted" | "denied";
  /** Este navegador tiene una suscripción guardada. */
  subscribed: boolean;
  /** El servidor tiene las claves de push (caso 18). */
  keysConfigured: boolean;
};

export type PushSetupState = "install_ios" | "can_activate" | "active" | "denied" | "unsupported" | "off";

/** Qué muestra la tarjeta de avisos (RF-2 a RF-8). */
export function pushSetupState(e: PushEnvironment): PushSetupState {
  if (!e.keysConfigured) return "off";
  if (e.isIos && !e.standalone) return "install_ios";
  if (!e.hasServiceWorker || !e.hasPushManager) return "unsupported";
  if (e.permission === "denied") return "denied";
  return e.permission === "granted" && e.subscribed ? "active" : "can_activate";
}
