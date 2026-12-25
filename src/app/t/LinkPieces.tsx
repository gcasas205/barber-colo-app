import { CircleAlert, Minus } from "lucide-react";
import Link from "next/link";
import { Button } from "@/ui/Button";
import { Plate } from "@/ui/Plate";
import { ContactLink } from "../_reservar/ContactLink";
import { when } from "../_reservar/turno-text";
import type { LinkTurno } from "./link-turno";

/**
 * RF-14: el enlace no existe, el cliente canceló, el turno terminó o ya se vinculó. La misma pantalla en todos los
 * casos y sin ningún dato del turno: quien adivina un token no aprende nada.
 */
export function InvalidLink({ whatsapp }: { whatsapp: string }) {
  return (
    <section aria-labelledby="titulo-enlace" className="flex flex-col items-start gap-4">
      <h1 id="titulo-enlace" className="text-[28px] font-bold leading-tight">
        Este enlace ya no es válido
      </h1>
      <p className="text-tinta-suave">Puede que el turno ya haya pasado o que se haya cancelado. Si Colo te mandó otro enlace, usá ese. Si necesitás un turno, escribile a Colo.</p>
      <ContactLink number={whatsapp} />
    </section>
  );
}

/** Sin conexión o con el servidor caído: no es que el enlace no sirva, así que se puede reintentar. */
export function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <section aria-labelledby="titulo-falla" className="flex flex-col items-start gap-4">
      <h1 id="titulo-falla" className="text-[28px] font-bold leading-tight">
        No pudimos abrir tu turno
      </h1>
      <p className="inline-flex items-start gap-2 font-bold" role="alert">
        <CircleAlert aria-hidden size={20} strokeWidth={2.5} className="mt-0.5 shrink-0 text-alerta" />
        Revisá tu conexión y probá de nuevo.
      </p>
      <Button variant="esmalte" onClick={onRetry}>
        Probar de nuevo
      </Button>
    </section>
  );
}

/** RF-16 (cambio del 2026-12-02): Colo canceló el turno; se ve el motivo hasta la hora de fin, sin poder cambiarlo. */
export function CancelledByColo({ turno, whatsapp }: { turno: LinkTurno; whatsapp: string }) {
  const reason = turno.notice?.kind === "cancelled" ? turno.notice.reason : null;
  return (
    <section aria-labelledby="titulo-cancelado" className="flex flex-col items-start gap-4">
      <h1 id="titulo-cancelado" className="text-[28px] font-bold leading-tight">
        Colo canceló tu turno
      </h1>
      <Plate className="flex w-full flex-col gap-2 p-5 shadow-[inset_0_0_0_2px_var(--alerta)]" role="status">
        <p className="inline-flex items-center gap-2 self-start rounded-full bg-neutro-fondo px-3 py-1 text-[15px] font-bold text-neutro">
          <Minus aria-hidden size={16} strokeWidth={2.75} /> Cancelado
        </p>
        <p className="text-[18px]">
          {turno.serviceName} · {when(turno.start)}
        </p>
        {reason ? (
          <p>
            <span className="font-bold">Motivo:</span> {reason}
          </p>
        ) : null}
      </Plate>
      <p className="text-tinta-suave">Escribile a Colo para acordar otro horario.</p>
      <ContactLink number={whatsapp} />
    </section>
  );
}

/** Lo que ve quien canceló desde el enlace (que a partir de ahora ya no sirve). */
export function CancelledByYou({ turno, late, whatsapp }: { turno: LinkTurno; late: boolean; whatsapp: string }) {
  return (
    <section aria-labelledby="titulo-cancelaste" className="flex flex-col items-start gap-4">
      <h1 id="titulo-cancelaste" role="status" className="text-[28px] font-bold leading-tight">
        Cancelaste tu turno
      </h1>
      <p>
        {turno.serviceName} · {when(turno.start)}. El horario quedó libre para otra persona.
        {late ? " Quedó registrado como cancelación tarde." : ""}
      </p>
      <p className="text-tinta-suave">Si querés otro turno, escribile a Colo.</p>
      <ContactLink number={whatsapp} />
    </section>
  );
}

/**
 * Decisión de Gonzalo (2026-12-25): la invitación a crear cuenta se oculta hasta que esté el ingreso con Google (hoy
 * "Crear mi cuenta" llevaría al ingreso de las cuentas de prueba). Para mostrarla, poner esto en `true`.
 */
export const SHOW_ACCOUNT_INVITE = false;

/** RF-17: siempre, abajo y discreta; nunca obliga. */
export function AccountInvite() {
  return (
    <aside aria-labelledby="titulo-cuenta" className="flex flex-col gap-2 border-t-2 border-linea pt-6">
      <h2 id="titulo-cuenta" className="text-[20px] font-bold">
        Creá tu cuenta
      </h2>
      <p className="text-tinta-suave">
        Con tu cuenta ves tus turnos, los cambiás y reservás sin escribirle a Colo. Si usás este mismo celular, este turno pasa a tu cuenta.
      </p>
      <Link
        href="/"
        prefetch={false}
        className="inline-flex min-h-[52px] items-center self-start font-bold underline decoration-2 underline-offset-4 focus-visible:outline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste"
      >
        Crear mi cuenta
      </Link>
    </aside>
  );
}
