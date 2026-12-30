"use client";

import { useActionState } from "react";
import { FormAlert } from "../_sesion/FormBits";
import { errorText } from "../_sesion/messages";
import { signInAsDemo, type LoginState } from "./actions";

/** Lo que el servidor le pasa a la pantalla de cada cuenta de prueba: la clave, el rol y el correo. Nunca la contraseña. */
export type DemoOption = { key: string; role: string; email: string };

const ALERT_TITLE = "No pudimos ingresar con esa cuenta de prueba";

/**
 * Cuentas de prueba (D-11, RF-22). Tocar una entra directo: el botón manda su clave y el servidor resuelve el correo y la
 * contraseña (S-01). Solo se dibuja con `DEMO_ENABLED=true` (lo decide la página); con la demo apagada no existe.
 */
export function DemoLogin({ options }: { options: DemoOption[] }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(signInAsDemo, {});

  return (
    <section aria-labelledby="titulo-demo" className="flex flex-col gap-3 border-t-2 border-linea pt-6">
      <h2 id="titulo-demo" className="text-[15px] font-bold text-tinta-suave">
        Modo de prueba · tocá una cuenta para ingresar
      </h2>
      {state.error ? <FormAlert title={ALERT_TITLE}>{errorText(state.error)?.replace(`${ALERT_TITLE}. `, "")}</FormAlert> : null}
      <form action={action} className="flex flex-col gap-2">
        <ul className="flex flex-col gap-2">
          {options.map((o) => (
            <li key={o.key}>
              <button
                type="submit"
                name="key"
                value={o.key}
                disabled={pending}
                className="flex min-h-[56px] w-full min-w-0 items-center justify-between gap-3 rounded-[var(--radius-control)] bg-chapa px-4 py-3 text-left shadow-[var(--shadow-chapa-clara)] hover:shadow-[inset_0_0_0_2px_var(--esmalte-200)] focus-visible:outline focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-poste disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="shrink-0 font-bold">{o.role}</span>
                <span className="min-w-0 truncate text-[15px] text-tinta-suave">{o.email}</span>
              </button>
            </li>
          ))}
        </ul>
        <p role="status" className="min-h-[1.5rem] text-[15px] font-bold text-tinta-suave">
          {pending ? "Ingresando…" : null}
        </p>
      </form>
    </section>
  );
}
