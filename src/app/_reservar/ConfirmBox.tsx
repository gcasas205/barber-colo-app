import { CalendarCheck2, CircleAlert, Clock3, Hourglass, Minus } from "lucide-react";
import type { AppointmentStatus } from "@/modules/appointments";
import { Button } from "@/ui/Button";
import type { ConfirmViewMs } from "./confirm-view";
import { PLATE_BUTTON } from "./plate-actions";
import { hour } from "./turno-text";


const STATUS: Partial<Record<AppointmentStatus, [typeof Clock3, string]>> = {
  reserved: [Clock3, "Reservado"],
  confirmed: [CalendarCheck2, "Confirmado"],
  unconfirmed: [CircleAlert, "Sin confirmar"],
  released: [Minus, "Liberado"],
  pending_approval: [Hourglass, "Por aprobar"], // spec 008, RF-29
};

/** Estado del turno sobre la chapa de esmalte, con ícono y palabra (DESIGN.md, I-04). */
export function StatusChip({ status }: { status: AppointmentStatus }) {
  const [Icon, label] = STATUS[status] ?? [Minus, "Cancelado"];
  return (
    <p className="inline-flex items-center gap-2 self-start rounded-full bg-[rgb(243_245_244/0.14)] px-3 py-1 text-[15px] font-bold">
      <Icon aria-hidden size={18} strokeWidth={2.5} /> {label}
    </p>
  );
}

/**
 * Spec 007 (RF-11 a RF-13, RF-30, RF-31): la confirmación del turno en la chapa. Antes de la ventana, a qué hora se
 * pide; en la ventana, "Confirmar" (la acción principal de la pantalla); tarde, "Voy igual" (Colo decide).
 */
export function ConfirmBox({
  confirm,
  lateSent,
  pending,
  onConfirm,
  error = null,
}: {
  confirm: ConfirmViewMs;
  /** Ya avisó "Voy igual" (una sola vez, caso 15). */
  lateSent: boolean;
  pending: boolean;
  onConfirm: () => void;
  error?: string | null;
}) {
  if (!confirm || confirm.kind === "confirmed") return null;
  return (
    <div className="flex flex-col items-start gap-3 border-t-2 border-[rgb(243_245_244/0.18)] pt-3">
      {confirm.kind === "too_early" ? <p className="text-sobre-esmalte-suave">Te pedimos que lo confirmes a las {hour(confirm.at)}.</p> : null}
      {confirm.kind === "open" ? (
        <>
          <p className="text-[18px] font-bold">¿Confirmás el turno?</p>
          <Button variant="principal" className="foco-esmalte" disabled={pending} onClick={onConfirm}>
            {pending ? "Confirmando…" : "Confirmar"}
          </Button>
          <p className="text-sobre-esmalte-suave">Tenés hasta las {hour(confirm.until)}.</p>
        </>
      ) : null}
      {confirm.kind === "late" ? (
        <>
          <p className="font-bold">No se confirmó a tiempo: Colo decide si lo mantiene.</p>
          {lateSent ? (
            <p className="text-sobre-esmalte-suave">Le avisamos a Colo que vas igual.</p>
          ) : (
            <button type="button" className={PLATE_BUTTON} disabled={pending} onClick={onConfirm}>
              {pending ? "Avisando…" : "Voy igual"}
            </button>
          )}
        </>
      ) : null}
      {error ? (
        <p role="alert" className="font-bold">
          {error}
        </p>
      ) : null}
    </div>
  );
}
