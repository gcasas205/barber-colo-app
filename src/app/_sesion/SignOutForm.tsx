"use client";

import type { ReactNode } from "react";
import { currentSubscription } from "../avisos/push-client";
import { signOut, signOutEverywhere } from "../ingresar/actions";

/**
 * Salir (RF-5 y RF-5b de la 002). Spec 006, RF-11: antes, este navegador deja de recibir avisos y el servidor
 * borra su suscripción, para que no le lleguen avisos de otra persona.
 */
export function SignOutForm({ everywhere = false, className, children }: { everywhere?: boolean; className?: string; children: ReactNode }) {
  async function leave(form: FormData) {
    const sub = await currentSubscription().catch(() => null);
    if (sub) {
      form.set("endpoint", sub.endpoint);
      await sub.unsubscribe().catch(() => false);
    }
    await (everywhere ? signOutEverywhere() : signOut(form));
  }
  return (
    <form action={leave} className={className}>
      {children}
    </form>
  );
}
