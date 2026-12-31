"use client";

import { FlaskConical } from "lucide-react";
import { useActionState } from "react";
import { Chip } from "@/ui/Chip";
import { guardedForm } from "../_sesion/attempt";
import { FormAlert } from "../_sesion/FormBits";
import { signInAsDemo, type LoginState } from "./actions";
import { loginErrorText, OFFLINE } from "./login-errors";

/** Lo que el servidor le pasa a la pantalla de cada cuenta de prueba: la clave, el rol y el correo. Nunca la contraseña. */
export type DemoOption = { key: string; role: string; email: string };

const ALERT_TITLE = "No pudimos ingresar con esa cuenta de prueba";

type DemoAction = (prev: LoginState, form: FormData) => Promise<LoginState>;

/** Si se corta la red al entrar, el estado pasa a `OFFLINE` (aviso en la pantalla) en vez de llegar al error boundary (S-07). */
export const guardedDemo = (action: DemoAction) => guardedForm<LoginState>(action, () => ({ error: OFFLINE }));

/**
 * Cuentas de prueba (D-11, RF-22). Tocar una entra directo: el botón manda su clave y el servidor resuelve el correo y la
 * contraseña (S-01). Solo se dibuja con `DEMO_ENABLED=true` (lo decide la página); con la demo apagada no existe.
 * Es lo último y lo más callado de la pantalla de ingreso (terciario), y dice «Modo de prueba» con ícono y palabra.
 */
export function DemoLogin({ options }: { options: DemoOption[] }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(guardedDemo(signInAsDemo), {});
  return <DemoLoginView options={options} state={state} pending={pending} action={action} />;
}

export function DemoLoginView({
  options,
  state,
  pending,
  action,
}: {
  options: DemoOption[];
  state: LoginState;
  pending: boolean;
  action: (form: FormData) => void;
}) {
  return (
    <section aria-labelledby="titulo-demo" className="flex flex-col gap-3 border-t-2 border-linea pt-6">
      <div className="flex flex-col items-start gap-2">
        <h2 id="titulo-demo">
          <Chip tone="neutro" icon={FlaskConical}>
            Modo de prueba
          </Chip>
        </h2>
        <p className="text-[15px] text-tinta-suave">Tocá una cuenta para ingresar. Son cuentas de ejemplo para probar la app.</p>
      </div>
      {state.error ? <FormAlert title={ALERT_TITLE}>{loginErrorText(state.error)?.replace(`${ALERT_TITLE}. `, "")}</FormAlert> : null}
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
