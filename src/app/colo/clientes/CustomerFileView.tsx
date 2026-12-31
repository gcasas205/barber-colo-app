"use client";

import { ArrowLeft, Ban, CalendarClock, Check, Hourglass, MessageCircle } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { formatArPhone } from "@/modules/customers";
import { formatDayLong, formatDayShort, formatMinute, formatPesos, localDateOf, minuteOfDayOf } from "@/shared/kernel";
import { Button } from "@/ui/Button";
import { Field, TextInput } from "@/ui/Field";
import { Chip, type ChipTone } from "@/ui/Chip";
import { Plate } from "@/ui/Plate";
import { PriceBreakdown } from "@/ui/PriceBreakdown";
import { StatusMark } from "@/ui/StatusMark";
import { BenefitsCard } from "../../_beneficios/BenefitsCard";
import { whatsappHref } from "../../_reservar/whatsapp";
import { attempt, NO_CONNECTION } from "../../_sesion/attempt";
import { FormAlert } from "../../_sesion/FormBits";
import { blockAction, unblockAction, type FileResult } from "./file-actions";
import type { FileView } from "./file-view";

// Spec 008, T8: la ficha del cliente para Colo (RF-18, RF-20, RF-27). La nota del bloqueo solo se ve acá (RF-31).

const hour = (ms: number) => formatMinute(minuteOfDayOf(new Date(ms)));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const day = (ms: number) => cap(formatDayShort(localDateOf(new Date(ms))));

const ELIGIBILITY = {
  normal: { icon: Check, label: "Normal", tone: "ok" },
  requires_approval: { icon: Hourglass, label: "Requiere aprobación", tone: "espera" },
  blocked: { icon: Ban, label: "Bloqueado", tone: "alerta" },
} as const satisfies Record<string, { icon: typeof Check; label: string; tone: ChipTone }>;

const WHO: Record<string, string> = { customer: "el cliente", barber: "Colo", system: "el sistema" };
const WHAT: Record<string, string> = {
  booked: "Reservó",
  cancelled: "Canceló",
  rescheduled: "Cambió el horario",
  confirmed: "Confirmó",
  reminder_sent: "Recordatorio",
  confirmation_requested: "Pedido de confirmación",
  expired: "Sin confirmar",
  late_confirmation: "Confirmó tarde",
  kept: "Mantuvo",
  released: "Liberó",
  approved: "Aprobó",
  rejected: "Rechazó",
  attended: "Asistió",
  no_show: "No vino",
  attendance_corrected: "Corrigió la marca",
};

export function CustomerFileView({ file: initial }: { file: FileView }) {
  const [file, setFile] = useState(initial);
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const act = (fn: () => Promise<FileResult>) =>
    run(async () => {
      setError(null);
      const r = await attempt(fn);
      if (!r) return setError(NO_CONNECTION);
      if (!r.ok) return setError(r.error);
      if (r.file) setFile(r.file);
      setAsking(false);
      setNote("");
    });
  const e = ELIGIBILITY[file.eligibility];
  const rows: [string, number][] = [
    ["Asistencias", file.counts.attended],
    ["Faltas", file.counts.noShows],
    ["Faltas seguidas", file.consecutiveNoShows],
    ["Cancelaciones tarde", file.counts.lateCancels],
    ["Cambios de horario tarde", file.counts.lateReschedules],
  ];

  return (
    <div className="flex flex-col gap-6">
      <Link href="/colo/clientes" className="inline-flex min-h-[52px] items-center gap-1.5 self-start font-bold underline decoration-2 underline-offset-4">
        <ArrowLeft aria-hidden size={18} strokeWidth={2.5} /> Clientes
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-[28px] font-bold leading-tight">
          {file.nickname ? (
            <>
              {file.nickname} <span className="font-normal text-tinta-suave">· {file.name}</span>
            </>
          ) : (
            file.name
          )}
        </h1>
        {file.holderName ? <p className="font-bold text-tinta-suave">A cargo de {file.holderName}</p> : null}
        {file.phone ? (
          <a
            href={whatsappHref(file.phone)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[52px] items-center gap-1.5 self-start font-bold underline decoration-2 underline-offset-4"
          >
            <MessageCircle aria-hidden size={18} strokeWidth={2.5} /> {formatArPhone(file.phone)}
          </a>
        ) : null}
      </div>

      <section aria-labelledby="titulo-conducta" className="flex flex-col gap-3">
        <h2 id="titulo-conducta" className="text-[20px] font-bold">
          Conducta
        </h2>
        <Chip tone={e.tone} icon={e.icon} className="self-start">
          {e.label}
        </Chip>
        {file.block?.note ? <p className="text-tinta-suave">Nota: {file.block.note}</p> : null}
        <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 rounded-[var(--radius-chapa)] bg-chapa p-4 shadow-[var(--shadow-chapa-clara)]">
          {rows.map(([label, n]) => (
            <div key={label} className="contents">
              <dt>{label}</dt>
              <dd className="cifra text-right font-bold">{n}</dd>
            </div>
          ))}
        </dl>
        {error ? <FormAlert title="No se guardó">{error}</FormAlert> : null}
        {file.block ? (
          <>
            {file.upcoming ? (
              // Informativo (el turno no se toca): esmalte, no ámbar. El enlace va aparte para que mida 52 px.
              <div className="flex flex-col rounded-[var(--radius-control)] bg-esmalte-100 px-4 py-3 text-tinta shadow-[inset_0_0_0_2px_var(--esmalte-200)]">
                <p className="flex items-start gap-2 font-bold">
                  <CalendarClock aria-hidden size={20} strokeWidth={2.5} className="mt-0.5 shrink-0" />
                  <span>
                    Tiene un turno el {formatDayLong(localDateOf(new Date(file.upcoming.start)))} a las {hour(file.upcoming.start)} ({file.upcoming.serviceName}). Sigue
                    reservado.
                  </span>
                </p>
                <Link href={`/colo?dia=${localDateOf(new Date(file.upcoming.start))}`} className="inline-flex min-h-[52px] items-center self-start font-bold underline decoration-2 underline-offset-4">
                  Verlo en la agenda
                </Link>
              </div>
            ) : null}
            <Button variant="secundario" className="self-start" disabled={pending} onClick={() => act(() => unblockAction(file.id))}>
              {pending ? "Guardando…" : "Desbloquear"}
            </Button>
          </>
        ) : asking ? (
          <div className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-chapa p-4 shadow-[inset_0_0_0_2px_var(--linea)]">
            <p className="font-bold">No va a poder reservar desde la app (ni sus personas a cargo). Sus turnos ya reservados siguen.</p>
            <Field label="Nota (opcional)" hint="Solo la ves vos.">
              <TextInput value={note} maxLength={200} onChange={(ev) => setNote(ev.target.value)} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button variant="esmalte" disabled={pending} onClick={() => act(() => blockAction(file.id, note))}>
                {pending ? "Guardando…" : "Bloquear"}
              </Button>
              <Button variant="texto" disabled={pending} onClick={() => setAsking(false)}>
                Volver
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="secundario" className="self-start" onClick={() => setAsking(true)}>
            <Ban aria-hidden size={20} strokeWidth={2.5} /> Bloquear
          </Button>
        )}
      </section>

      {/* Spec 009, RF-32: las barras de la persona (las mismas de su Inicio, en tercera persona) y lo que ya recibió en descuentos. */}
      {file.benefits ? (
        <div className="flex flex-col gap-3">
          <BenefitsCard
            snapshot={file.benefits.snapshot}
            people={[{ customerId: file.id, name: file.name.replace(/ \(demo\)$/, "").split(" ")[0] ?? file.name, isSelf: false }]}
            now={new Date(file.benefits.snapshot.asOf)}
            audience="colo"
            title="Beneficios"
          />
          <p className="font-bold">
            {file.benefits.discounts.count > 0
              ? `Descuentos otorgados: ${file.benefits.discounts.count} · ${formatPesos(file.benefits.discounts.cents)}`
              : "Todavía no recibió descuentos."}
          </p>
        </div>
      ) : null}
      <section aria-labelledby="titulo-historial" className="flex flex-col gap-3">
        <h2 id="titulo-historial" className="text-[20px] font-bold">
          Turnos
        </h2>
        {file.items.length === 0 ? (
          <p className="text-tinta-suave">Todavía no tiene turnos.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {file.items.map((i) => (
              <li key={i.id}>
                <Plate className="flex flex-col gap-2 px-5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="cifra text-[18px] font-bold">
                      {day(i.start)} · {hour(i.start)}
                    </p>
                    <StatusMark status={i.status === "reserved" ? "booked" : i.status} />
                  </div>
                  {/* Spec 009, RF-26: un turno Asistió con descuento muestra base, descuento y final, y el detalle por beneficio. */}
                  {i.price ? (
                    <div data-slot="precio" className="max-w-[520px]">
                      <PriceBreakdown title={i.serviceName} baseCents={i.price.baseCents} discounts={i.price.discounts} finalCents={i.price.finalCents} totalPercent={i.price.totalPercent} className="text-tinta" />
                    </div>
                  ) : (
                    <p data-slot="precio" className="text-tinta-suave">
                      {i.serviceName} · <span className="cifra">{formatPesos(i.finalPriceCents ?? i.priceCents)}</span>
                    </p>
                  )}
                  {i.events.length > 0 ? (
                    <ul className="flex flex-col gap-0.5 text-[15px] text-tinta-suave">
                      {i.events.map((ev, n) => (
                        <li key={n}>
                          {day(ev.at)} {hour(ev.at)} · {WHAT[ev.kind] ?? ev.kind}
                          {ev.late ? " (tarde)" : ""} · {WHO[ev.actor] ?? ev.actor}
                          {ev.change ? ` · ${ev.change}` : ""}
                          {ev.reason ? ` · "${ev.reason}"` : ""}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </Plate>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
