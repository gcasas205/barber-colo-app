"use client";

import { Info, UserRound } from "lucide-react";
import { useActionState, useId } from "react";
import { Button } from "@/ui/Button";
import { guardedForm } from "../_sesion/attempt";
import { FormAlert } from "../_sesion/FormBits";
import { signInAsGuest, type GuestState } from "./actions";
import { loginErrorText, OFFLINE } from "./login-errors";

type GuestAction = (prev: GuestState, form: FormData) => Promise<GuestState>;

/** Si se corta la red al entrar, el estado pasa a `OFFLINE` (aviso en la pantalla) en vez de llegar al error boundary (S-07). */
export const guardedGuest = (action: GuestAction) => guardedForm<GuestState>(action, () => ({ form: OFFLINE }));

/**
 * Spec 004, RF-4: entrar como invitado con un toque, con el aviso de los descuentos (RF-15 de la 002).
 * Acción secundaria de la pantalla de ingreso: la principal es Google (`GoogleButton`), porque el invitado no suma visitas.
 */
export function GuestForm() {
  const [state, action, pending] = useActionState<GuestState, FormData>(guardedGuest(signInAsGuest), {});
  return <GuestFormView state={state} pending={pending} action={action} />;
}

export function GuestFormView({ state, pending, action }: { state: GuestState; pending: boolean; action: (form: FormData) => void }) {
  const noteId = useId();
  return (
    <form action={action} className="flex flex-col gap-3">
      {state.form ? <FormAlert title="No pudimos entrar">{loginErrorText(state.form)}</FormAlert> : null}
      <Button type="submit" disabled={pending} aria-describedby={noteId} className="w-full">
        <UserRound aria-hidden size={22} strokeWidth={2.5} />
        {pending ? "Entrando…" : "Entrar como invitado"}
      </Button>
      {/* Es información, no el estado de un registro: esmalte claro con ícono, no ámbar (DESIGN.md, las tres voces). */}
      <p id={noteId} className="flex items-start gap-2 rounded-[var(--radius-control)] bg-esmalte-100 px-4 py-3 text-[15px] text-tinta">
        <Info aria-hidden size={18} strokeWidth={2.5} className="mt-0.5 shrink-0" />
        <span>
          <strong>Como invitado no acumulás visitas para los descuentos.</strong> Tu nombre y tu celular te los pedimos recién al reservar.
        </span>
      </p>
    </form>
  );
}
