"use client";

import type { ReactNode } from "react";
import { currentSubscription } from "../avisos/push-client";
import { signOut, signOutEverywhere } from "../ingresar/actions";
import { FormAlert } from "./FormBits";
import { leaveSession } from "./leave-session";
import { useGuardedAction, type GuardedError } from "./useGuardedAction";

/**
 * Lo que se ve si no se pudo salir porque se cortó la red: la misma alerta de todos los formularios (problema = voz de alerta,
 * con ícono y palabras), en el lugar del botón. No lleva otro botón: repetir es volver a tocar Salir, que está ahí mismo y es
 * seguro. `w-full` para que en una fila (la franja de prueba) ocupe su propio renglón.
 */
export function SignOutNotice({ error }: { error: GuardedError | null }) {
  if (!error) return null;
  return (
    <div className="mb-3 w-full">
      <FormAlert title="No pudimos cerrar la sesión">{error.message}</FormAlert>
    </div>
  );
}

/**
 * Salir (RF-5 y RF-5b de la 002). Spec 006, RF-11: antes, este navegador deja de recibir avisos y el servidor
 * borra su suscripción, para que no le lleguen avisos de otra persona (`leaveSession`). Si se corta la red, el aviso
 * aparece arriba del botón (`SignOutNotice`) y la persona sigue con su sesión.
 */
export function SignOutForm({ everywhere = false, className, children }: { everywhere?: boolean; className?: string; children: ReactNode }) {
  const { error, run } = useGuardedAction();
  const leave = (form: FormData) =>
    run((call) =>
      leaveSession(
        form,
        { everywhere, online: () => navigator.onLine, subscription: currentSubscription, signOut, signOutEverywhere },
        call,
      ),
    );
  return (
    <form action={leave} className={className}>
      <SignOutNotice error={error} />
      {children}
    </form>
  );
}
