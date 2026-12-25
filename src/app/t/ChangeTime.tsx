"use client";

import { TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState, useTransition } from "react";
import { APPOINTMENT_POLICY } from "@/modules/appointments";
import type { Service } from "@/modules/pricing";
import { computeAvailability, snapshotInput, type ScheduleSnapshot } from "@/modules/schedule";
import { localDateOf, serverClock, type LocalDate } from "@/shared/kernel";
import { Button } from "@/ui/Button";
import { BookingView } from "../_reservar/BookingView";
import { hour, when } from "../_reservar/turno-text";
import { attempt, NO_CONNECTION } from "../_sesion/attempt";
import { FormAlert } from "../_sesion/FormBits";
import { linkError, type LinkTurno, type RescheduleResult } from "./link-turno";

const TICK_MS = 30_000;

/**
 * Spec 005, T8 (RF-12): cambiar el horario desde el enlace, con el mismo selector de días y horarios que Reservar.
 * Se calcula en el dispositivo con la foto de la agenda (reloj del servidor); el servidor vuelve a decidir al
 * guardar. El turno propio cuenta como libre.
 */
export function ChangeTime({
  turno,
  snapshot,
  reschedule,
  onDone,
  onBack,
  onInvalid,
}: {
  turno: LinkTurno;
  snapshot: ScheduleSnapshot;
  reschedule: (start: number, confirmLate: boolean) => Promise<RescheduleResult>;
  onDone: (turno: LinkTurno) => void;
  onBack: () => void;
  onInvalid: () => void;
}) {
  const [nowMs, setNowMs] = useState(snapshot.serverNow);
  useEffect(() => {
    const now = serverClock(snapshot.serverNow);
    const id = setInterval(() => setNowMs(now().getTime()), TICK_MS);
    return () => clearInterval(id);
  }, [snapshot.serverNow]);
  const now = useMemo(() => new Date(nowMs), [nowMs]);

  const minutes = Math.round((turno.end - turno.start) / 60_000);
  const service: Service = useMemo(
    () => ({ id: "enlace", slug: "", name: turno.serviceName, description: "Tu servicio", durationMinutes: minutes, priceCents: turno.priceCents, countsForBenefits: false, position: 0 }),
    [turno.serviceName, minutes, turno.priceCents],
  );
  const [selection, setSelection] = useState<{ day: LocalDate | null; weekOf: LocalDate | null }>({ day: localDateOf(new Date(turno.start)), weekOf: null });
  const [selected, setSelected] = useState<number | null>(null);
  /** Horarios que el servidor dijo que se ocuparon mientras tanto. */
  const [taken, setTaken] = useState<[number, number][]>([]);
  const [lateAsked, setLateAsked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const late = lateAsked || turno.changeIsLate;

  const own = useMemo(
    () => ({ ...snapshot, occupations: [...snapshot.occupations.filter(([s, e]) => !(s === turno.start && e === turno.end)), ...taken] }),
    [snapshot, turno.start, turno.end, taken],
  );
  const availability = useMemo(
    () => computeAvailability(snapshotInput(own, minutes, now), selection, snapshot.contactWhatsapp),
    [own, minutes, now, selection, snapshot.contactWhatsapp],
  );

  function submit() {
    if (selected === null) return;
    const start = selected;
    run(async () => {
      const r = await attempt(() => reschedule(start, late));
      if (!r) return setError(NO_CONNECTION);
      if (r.ok) return onDone(r.turno);
      if (r.error === "INVALID") return onInvalid();
      if (r.confirmLate) return setLateAsked(true);
      setError(linkError(r.error));
      setSelected(null);
      if (r.error === "SLOT_TAKEN") setTaken((t) => [...t, [start, start + minutes * 60_000]]);
    });
  }

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-2">
        <h1 className="text-[28px] font-bold leading-tight">Elegí el horario nuevo</h1>
        <p className="text-tinta-suave">
          Tu turno ahora: {when(turno.start).toLowerCase()}.{" "}
          <button type="button" onClick={onBack} className="min-h-[52px] font-bold text-tinta underline decoration-2 underline-offset-4">
            Dejarlo como está
          </button>
        </p>
      </div>
      <BookingView
        services={[service]}
        service={service}
        availability={availability}
        today={localDateOf(now)}
        notices={snapshot.notices}
        selectedStart={selected}
        serviceLocked
        actions={{
          onService: () => {},
          onDay: (day) => (setSelection({ day, weekOf: null }), setSelected(null)),
          onWeek: (weekOf) => (setSelection({ day: null, weekOf }), setSelected(null)),
          onStart: (start) => (setSelected(start.getTime()), setError(null)),
        }}
      />
      <div className="sticky bottom-0 z-10 -mx-4 flex flex-col gap-3 border-t-2 border-linea bg-chapa px-4 py-3 shadow-[0_-10px_20px_-16px_rgb(14_23_41/0.5)]">
        <p>
          <span className="font-bold">{turno.serviceName}</span>
          {" · "}
          {selected === null ? (
            <span className="font-bold">elegí un horario</span>
          ) : (
            <span className="cifra font-bold">
              {when(selected)} a {hour(selected + minutes * 60_000)}
            </span>
          )}
        </p>
        {late && selected !== null ? (
          <p role="alert" className="inline-flex items-start gap-2 rounded-[var(--radius-control)] bg-alerta-fondo p-3 font-bold shadow-[inset_0_0_0_2px_var(--alerta)]">
            <TriangleAlert aria-hidden size={20} strokeWidth={2.5} className="mt-0.5 shrink-0 text-alerta" />
            Faltan menos de {APPOINTMENT_POLICY.lateThresholdMinutes / 60} horas: el cambio va a quedar registrado como reprogramación tarde.
          </p>
        ) : null}
        {error ? <FormAlert title="No se pudo">{error}</FormAlert> : null}
        <Button variant="principal" disabled={selected === null || pending} onClick={submit} className="w-full">
          {pending ? "Guardando…" : late ? "Cambiar igual" : "Cambiar horario"}
        </Button>
      </div>
    </div>
  );
}
