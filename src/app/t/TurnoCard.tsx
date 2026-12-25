"use client";

import { CalendarCheck2, CalendarClock, Clock3, Megaphone, TriangleAlert } from "lucide-react";
import { useState, useTransition } from "react";
import { APPOINTMENT_POLICY } from "@/modules/appointments";
import { formatPesos, formatDayShort, localDateOf } from "@/shared/kernel";
import { Button } from "@/ui/Button";
import { Plate } from "@/ui/Plate";
import { attempt, NO_CONNECTION } from "../_sesion/attempt";
import { FormAlert } from "../_sesion/FormBits";
import { cap, hour, when } from "../_reservar/turno-text";
import { linkError, type CancelResult, type LinkTurno } from "./link-turno";

/**
 * Spec 005, T8 (RF-11, RF-12, RF-16): el turno de quien abrió el enlace, con cambiar de horario y cancelar.
 * Como la chapa de Inicio, pero sin cuenta: lo que cambia pasa por las acciones del enlace (props).
 */
export function TurnoCard({
  turno,
  flash,
  cancel,
  onCancelled,
  onChange,
  onInvalid,
}: {
  turno: LinkTurno;
  /** Lo último que hizo la persona (por ejemplo, "Cambiaste tu turno"). */
  flash: string | null;
  cancel: (confirmLate: boolean) => Promise<CancelResult>;
  onCancelled: (late: boolean) => void;
  onChange: () => void;
  /** El enlace dejó de servir mientras tanto (el turno terminó, por ejemplo). */
  onInvalid: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [lateAsked, setLateAsked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const late = lateAsked || turno.changeIsLate;
  const day = localDateOf(new Date(turno.start));
  const moved = turno.notice?.kind === "rescheduled" ? turno.notice : null;

  function confirmCancel() {
    run(async () => {
      const r = await attempt(() => cancel(late));
      if (!r) return setError(NO_CONNECTION);
      if (r.ok) return onCancelled(r.late);
      if (r.confirmLate) return setLateAsked(true);
      if (r.error === "INVALID") return onInvalid();
      setError(linkError(r.error));
    });
  }

  return (
    <article aria-labelledby="titulo-turno" className="flex flex-col gap-4">
      <h1 id="titulo-turno" className="text-[28px] font-bold leading-tight">
        Hola, {turno.firstName}
      </h1>
      {flash ? (
        <p role="status" className="font-bold">
          {flash}
        </p>
      ) : null}
      {moved ? (
        <Plate className="flex flex-col gap-1 p-4 shadow-[inset_0_0_0_2px_var(--espera)]" role="status">
          <p className="inline-flex items-center gap-2 font-bold">
            <Megaphone aria-hidden size={18} strokeWidth={2.5} /> Colo cambió tu turno
          </p>
          <p>
            Era el {when(moved.fromStart).toLowerCase()} y ahora es el {when(moved.toStart).toLowerCase()}.
          </p>
          <p>
            <span className="font-bold">Motivo:</span> {moved.reason}
          </p>
        </Plate>
      ) : null}
      <Plate tone="esmalte" className="flex flex-col gap-3 p-5">
        <p className="text-[16px] font-bold text-sobre-esmalte-suave">Tu turno con Colo</p>
        <p className="cifra text-[34px] leading-tight">
          {cap(formatDayShort(day))} · {hour(turno.start)}
        </p>
        <p className="inline-flex items-center gap-2 self-start rounded-full bg-[rgb(243_245_244/0.14)] px-3 py-1 text-[15px] font-bold">
          {turno.status === "confirmed" ? (
            <>
              <CalendarCheck2 aria-hidden size={18} strokeWidth={2.5} /> Confirmado
            </>
          ) : (
            <>
              <Clock3 aria-hidden size={18} strokeWidth={2.5} /> Reservado
            </>
          )}
        </p>
        <p className="text-sobre-esmalte-suave">
          {turno.serviceName} · {hour(turno.start)} a {hour(turno.end)} · <span className="cifra text-sobre-esmalte">{formatPesos(turno.priceCents)}</span>
        </p>
        {!confirming ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
            {turno.canReschedule ? (
              <button
                type="button"
                onClick={onChange}
                className="inline-flex min-h-[52px] items-center gap-2 rounded-[var(--radius-control)] bg-chapa px-5 font-bold text-tinta shadow-[var(--shadow-chapa-control)] focus-visible:outline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-sobre-esmalte active:scale-[0.98]"
              >
                <CalendarClock aria-hidden size={20} strokeWidth={2.5} /> Cambiar horario
              </button>
            ) : (
              <p className="text-[15px] text-sobre-esmalte-suave">Este turno ya no se puede cambiar desde acá. Si necesitás otro cambio, escribile a Colo.</p>
            )}
            <button
              type="button"
              onClick={() => (setError(null), setConfirming(true))}
              className="min-h-[52px] px-1 font-bold underline decoration-2 underline-offset-4 focus-visible:outline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-sobre-esmalte"
            >
              Cancelar turno
            </button>
          </div>
        ) : null}
      </Plate>
      {error ? <FormAlert title="No se pudo">{error}</FormAlert> : null}
      {confirming ? (
        <div role="alert" className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-alerta-fondo p-4 shadow-[inset_0_0_0_2px_var(--alerta)]">
          <p className="inline-flex items-start gap-2 font-bold">
            <TriangleAlert aria-hidden size={20} strokeWidth={2.5} className="mt-0.5 shrink-0 text-alerta" />
            {late
              ? `Faltan menos de ${APPOINTMENT_POLICY.lateThresholdMinutes / 60} horas: va a quedar registrado como cancelación tarde. ¿Cancelás igual?`
              : "¿Cancelás el turno? El horario queda libre para otra persona."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="esmalte" disabled={pending} onClick={confirmCancel}>
              {pending ? "Cancelando…" : "Sí, cancelar"}
            </Button>
            <Button variant="secundario" disabled={pending} onClick={() => setConfirming(false)}>
              No, mantenerlo
            </Button>
          </div>
        </div>
      ) : null}
    </article>
  );
}
