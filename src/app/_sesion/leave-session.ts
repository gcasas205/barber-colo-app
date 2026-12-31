import type { Call } from "./useGuardedAction";

/** Lo mínimo de la suscripción push de este navegador que hace falta para salir. */
export type PushSub = { endpoint: string; unsubscribe: () => Promise<boolean> };

export type LeaveDeps = {
  everywhere: boolean;
  /** `navigator.onLine`: false es seguro (sin conexión); true no garantiza internet. */
  online: () => boolean;
  subscription: () => Promise<PushSub | null>;
  signOut: (form: FormData) => Promise<void>;
  signOutEverywhere: () => Promise<void>;
};

/**
 * Salir (RF-5 y RF-5b de la 002). Spec 006, RF-11: antes, este navegador deja de recibir avisos y el servidor borra su
 * suscripción, para que no le lleguen avisos de otra persona. Va por separado del componente para probarlo sin DOM.
 *
 * - La acción del servidor corre dentro de `call` (lectura: repetir es seguro y no hay nada que mirar): si se corta la red
 *   queda un aviso en el lugar en vez de la pantalla de error (S-07). Si anda, redirige al ingreso (Next navega).
 * - Sin conexión del todo no se toca la suscripción del celular: la persona seguiría con la sesión abierta y sin avisos.
 *   (Con una conexión que se cae a mitad de camino, `navigator.onLine` no lo sabe: queda como riesgo conocido, y volver a
 *   activar los avisos desde Mi perfil lo arregla.)
 */
export async function leaveSession(form: FormData, deps: LeaveDeps, call: Call): Promise<void> {
  const sub = await deps.subscription().catch(() => null);
  if (sub) {
    form.set("endpoint", sub.endpoint);
    if (deps.online()) await sub.unsubscribe().catch(() => false);
  }
  await call(() => (deps.everywhere ? deps.signOutEverywhere() : deps.signOut(form)), "read");
}
