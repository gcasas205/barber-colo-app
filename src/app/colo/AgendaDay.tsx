"use client";

import { Bell, BellOff, FileUser, Megaphone, MessageCircle, PenLine, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { AgendaTab, AppointmentStatus } from "@/modules/appointments";
import { formatArPhone } from "@/modules/customers";
import { formatDayLong, formatMinute, formatPesos, localDateOf, minuteOfDayOf, type LocalDate } from "@/shared/kernel";
import { Button } from "@/ui/Button";
import { Field, TextInput } from "@/ui/Field";
import { Plate } from "@/ui/Plate";
import { StatusMark } from "@/ui/StatusMark";
import { cx } from "@/ui/cx";
import { FieldError, FormAlert } from "../_sesion/FormBits";
import { GuardedAlert } from "../_sesion/GuardedAlert";
import { useGuardedAction } from "../_sesion/useGuardedAction";
import { whatsappHref } from "../_reservar/whatsapp";
import { cancelTurnoAction, freeStartsAction, moveTurnoAction, type AgendaResult } from "./agenda-actions";
import { ApprovalActions, CorrectAction, MarkActions } from "./AttendanceActions";
import { keepTurnoAction, nudgeTurnoAction, releaseTurnoAction } from "./confirm-actions";
import { shareTurnoAction } from "./manual-actions";
import type { ShareResult } from "./manual-types";
import { SharePanel } from "./SharePanel";

export type AgendaTurno = {
  id: string;
  /** Spec 008, RF-28: para el enlace a la ficha. */
  customerId: string;
  serviceName: string;
  start: number;
  end: number;
  status: AppointmentStatus;
  /** Spec 008, RF-22. */
  tab: AgendaTab;
  priceCents: number;
  /** Spec 008, RF-23: el precio final si Asistió. */
  finalPriceCents: number | null;
  /** `holderName`: spec 004b, la persona es a cargo de ese titular (y `phone` es el del titular). */
  customer: { name: string; nickname: string | null; phone: string | null; isGuest: boolean; holderName: string | null };
  isNew: boolean;
  /** Spec 005: lo sacó el cliente o lo cargó Colo. */
  origin: "customer" | "barber";
  /** Spec 006, RF-36: el cliente recibe los avisos en el celular (sin el dato, no se marca). */
  reachable?: boolean;
  /** Spec 007: SinConfirmar que no empezó: Colo puede Mantener o Liberar (RF-17 a RF-19). */
  canDecide: boolean;
  /** Spec 007: botón de WhatsApp para un cliente sin avisos (RF-6, RF-10). */
  nudge: "reminder" | "confirm" | null;
  /** Spec 008: Asistió / No vino (RF-1) y Corregir (RF-8). */
  canMark: boolean;
  canCorrect: boolean;
};
export type AgendaBlock = { start: number; end: number; notice: string | null; allDay: boolean };

const hour = (ms: number) => formatMinute(minuteOfDayOf(new Date(ms)));

/** Spec 008, RF-22: las pestañas del día, en orden, con el texto de la pestaña vacía (caso 22). */
const TABS: { id: AgendaTab; label: string; empty: string }[] = [
  { id: "upcoming", label: "Próximos", empty: "No hay turnos próximos este día." },
  { id: "attended", label: "Atendidos", empty: "Todavía no hay turnos atendidos este día." },
  { id: "cancelled_or_no_show", label: "Cancelados y faltas", empty: "No hay cancelaciones ni faltas este día." },
];

/** RF-21 a RF-26 (004 y 008): la agenda de un día, en pestañas por estado con su número. */
export function AgendaDay({
  day,
  turnos,
  counts,
  blocks,
  onChanged,
  releaseId = null,
  rejectId = null,
  current = null,
  initialTab = "upcoming",
}: {
  day: LocalDate;
  turnos: AgendaTurno[];
  counts: Record<AgendaTab, number>;
  blocks: AgendaBlock[];
  /** Spec 007, RF-33: el turno cuya liberación se pide confirmar. */
  releaseId?: string | null;
  /** Después de cancelar o mover (con el día destino, si es otro). */
  onChanged: (otherDay?: LocalDate) => void;
  /** Spec 008, RF-32: la reserva cuyo rechazo se pide confirmar (desde la notificación). */
  rejectId?: string | null;
  /** Spec 008, RF-25: el turno en curso sin marcar (solo hoy). */
  current?: string | null;
  initialTab?: AgendaTab;
}) {
  const now = current ? turnos.find((t) => t.id === current) : undefined;
  const [tab, setTab] = useState<AgendaTab>(initialTab);
  const ids = useId();
  const tabRefs = useRef(new Map<AgendaTab, HTMLButtonElement>());
  const tabInfo = TABS.find((x) => x.id === tab)!;
  const shown = turnos.filter((t) => t.tab === tab);
  // Teclado (patrón de pestañas): flechas para pasar de una a otra, Inicio y Fin.
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = TABS.findIndex((x) => x.id === tab);
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const target = TABS[(next + TABS.length) % TABS.length]!.id;
    setTab(target);
    tabRefs.current.get(target)?.focus();
  }
  return (
    <div className="flex flex-col gap-4">
      {blocks.length > 0 ? (
        <ul aria-label="Bloqueos del día" className="flex flex-col gap-2">
          {blocks.map((b) => (
            <li key={b.start} className="inline-flex items-center gap-2 rounded-[var(--radius-control)] bg-espera-fondo px-4 py-3 font-bold shadow-[inset_0_0_0_2px_var(--espera)]">
              <Megaphone aria-hidden size={18} strokeWidth={2.5} />
              {b.allDay ? "Bloqueado todo el día" : `Bloqueado de ${hour(b.start)} a ${localDateOf(new Date(b.end)) === day ? hour(b.end) : "24:00"}`}
              {b.notice ? `: ${b.notice}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      {now ? (
        <section aria-labelledby={`${ids}-ahora`} className="flex flex-col gap-2">
          <h2 id={`${ids}-ahora`} className="inline-flex items-center gap-2 text-[20px] font-bold">
            <span aria-hidden className="h-5 w-2 rounded-full bg-poste" /> Ahora
          </h2>
          <TurnoItem t={now} day={day} onChanged={onChanged} isNow />
        </section>
      ) : null}
      <div role="tablist" aria-label="Turnos del día por estado" className="grid grid-cols-3 gap-1 rounded-[var(--radius-control)] bg-chapa p-1 shadow-[inset_0_0_0_2px_var(--linea)]" onKeyDown={onKey}>
        {TABS.map((x) => (
          <button
            key={x.id}
            ref={(el) => void (el ? tabRefs.current.set(x.id, el) : tabRefs.current.delete(x.id))}
            type="button"
            role="tab"
            id={`${ids}-${x.id}`}
            aria-selected={x.id === tab}
            aria-controls={`${ids}-panel`}
            tabIndex={x.id === tab ? 0 : -1}
            onClick={() => setTab(x.id)}
            className={cx(
              "flex min-h-[64px] min-w-0 flex-col items-center justify-center gap-1 rounded-[calc(var(--radius-control)-4px)] px-1 py-1.5 text-center text-[15px] font-bold leading-tight focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste",
              x.id === tab ? "bg-esmalte text-sobre-esmalte" : "text-tinta",
            )}
          >
            {x.label}
            <span className={cx("cifra rounded-full px-2 text-[14px]", x.id === tab ? "bg-sobre-esmalte/20" : "bg-neutro-fondo")}>{counts[x.id]}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${ids}-panel`} aria-labelledby={`${ids}-${tab}`}>
        {shown.length === 0 ? (
          <p className="text-tinta-suave">{tabInfo.empty}</p>
        ) : (
          <ul className="flex flex-col gap-3" aria-label={tabInfo.label}>
            {shown.map((t) => (
              <li key={t.id}>
                <TurnoItem t={t} day={day} onChanged={onChanged} askRelease={t.id === releaseId} askReject={t.id === rejectId} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Un turno de la agenda. También lo muestra "Cargar turno" cuando el cliente ya tiene uno (spec 005, RF-7). */
export function TurnoItem({
  t,
  day,
  onChanged,
  askRelease = false,
  askReject = false,
  isNow = false,
}: {
  t: AgendaTurno;
  day: LocalDate;
  onChanged: (otherDay?: LocalDate) => void;
  askRelease?: boolean;
  /** Spec 008: abre el rechazo (RF-32) y la chapa "Ahora" (RF-25). */
  askReject?: boolean;
  isNow?: boolean;
}) {
  const [mode, setMode] = useState<"idle" | "cancel" | "move">("idle");
  const who = t.customer.nickname ? `${t.customer.name} (${t.customer.nickname})` : t.customer.name;
  const holder = t.customer.holderName?.replace(/ \(demo\)$/, "") ?? null;
  // 004b, RF-16: con una persona a cargo, el WhatsApp es del titular y el saludo va para él.
  const greet = (holder ?? t.customer.name.replace(/ \(demo\)$/, "")).split(" ")[0];
  const about = holder ? `el turno de ${t.customer.name.replace(/ \(demo\)$/, "")}` : "tu turno";
  return (
    <Plate className={cx("flex flex-col gap-3 px-5 py-4", t.isNew && "shadow-[inset_0_0_0_3px_var(--espera)]", isNow && "shadow-[inset_0_0_0_3px_var(--poste)]")}>
      <div className="flex items-start gap-4">
        <p className="cifra shrink-0 text-[22px] leading-tight">
          {hour(t.start)}
          <span className="block text-[15px] text-tinta-suave">a {hour(t.end)}</span>
        </p>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="flex flex-wrap items-center gap-2 text-[18px] font-bold">
            {who}
            {t.isNew ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-espera-fondo px-2 py-0.5 text-[13px] text-tinta shadow-[inset_0_0_0_2px_var(--espera)]">
                <Sparkles aria-hidden size={14} strokeWidth={2.5} /> Nuevo
              </span>
            ) : null}
            {t.customer.isGuest ? <span className="rounded-full bg-chapa px-2 py-0.5 text-[13px] shadow-[inset_0_0_0_2px_var(--linea)]">Sin cuenta</span> : null}
          </p>
          {t.origin === "barber" ? (
            <p className="inline-flex items-center gap-1.5 text-[15px] text-tinta-suave">
              <PenLine aria-hidden size={16} strokeWidth={2.5} /> Cargado por Colo
            </p>
          ) : null}
          {holder ? <p className="text-[15px] font-bold text-tinta-suave">A cargo de {holder}</p> : null}
          <p className="text-[15px] text-tinta-suave">
            {t.serviceName} · <span className="cifra">{formatPesos(t.finalPriceCents ?? t.priceCents)}</span>
          </p>
          <StatusMark status={t.status === "reserved" ? "booked" : t.status} className="self-start" />
          {t.reachable === undefined ? null : (
            <p className="inline-flex items-center gap-1.5 text-[15px] font-bold text-tinta-suave">
              {t.reachable ? (
                <>
                  <Bell aria-hidden size={16} strokeWidth={2.5} /> Recibe avisos
                </>
              ) : (
                <>
                  <BellOff aria-hidden size={16} strokeWidth={2.5} /> Sin avisos
                </>
              )}
            </p>
          )}
          {t.customer.phone ? (
            <a
              href={whatsappHref(t.customer.phone, `Hola ${greet}, te escribo por ${about} del ${formatDayLong(localDateOf(new Date(t.start)))} a las ${hour(t.start)}.`)}
              aria-label={`Escribirle por WhatsApp a ${holder ?? t.customer.name} (${formatArPhone(t.customer.phone)})`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-1.5 self-start font-bold underline decoration-2 underline-offset-4"
            >
              <MessageCircle aria-hidden size={18} strokeWidth={2.5} /> {formatArPhone(t.customer.phone)}
            </a>
          ) : null}
          <Link
            href={`/colo/clientes/${t.customerId}`}
            className="inline-flex min-h-[44px] items-center gap-1.5 self-start font-bold underline decoration-2 underline-offset-4"
          >
            <FileUser aria-hidden size={18} strokeWidth={2.5} /> Ver ficha
          </Link>
        </div>
      </div>
      {t.canDecide ? <Decide t={t} askRelease={askRelease} onChanged={onChanged} /> : null}
      {t.status === "pending_approval" ? <ApprovalActions t={t} askReject={askReject} onChanged={onChanged} /> : null}
      {t.canMark ? <MarkActions t={t} isNow={isNow} onChanged={onChanged} /> : null}
      {t.canCorrect ? <CorrectAction t={t} onChanged={onChanged} /> : null}
      {t.tab !== "upcoming" || isNow ? null : mode === "idle" ? (
        <>
          {t.nudge ? <ShareAgain id={t.id} label={t.nudge === "confirm" ? "Pedir confirmación por WhatsApp" : "Recordar por WhatsApp"} load={nudgeTurnoAction} /> : null}
          <div className="flex flex-wrap gap-2">
            <Button variant="secundario" onClick={() => setMode("move")}>
              Mover
            </Button>
            <Button variant="texto" onClick={() => setMode("cancel")}>
              Cancelar
            </Button>
          </div>
          {t.origin === "barber" ? <ShareAgain id={t.id} label="Enviar por WhatsApp" load={shareTurnoAction} /> : null}
        </>
      ) : (
        <ChangeForm t={t} day={day} mode={mode} onClose={() => setMode("idle")} onChanged={onChanged} />
      )}
    </Plate>
  );
}

/**
 * Spec 005, RF-9 y RF-10: volver a mandar el mensaje de un turno que cargó Colo (con el mismo enlace). El
 * mensaje se pide al tocar y se muestra antes de abrir WhatsApp: abrirlo después de esperar al servidor lo
 * frenan los navegadores (Safari) como ventana emergente.
 */
function ShareAgain({ id, label, load }: { id: string; label: string; load: (id: string) => Promise<ShareResult> }) {
  const [result, setResult] = useState<ShareResult | null>(null);
  const { pending, error, run } = useGuardedAction();
  if (result?.ok) {
    return (
      <div className="flex flex-col gap-2 border-t-2 border-linea pt-3">
        <SharePanel share={result.share} label="Abrir WhatsApp" />
        <Button variant="texto" className="self-start" onClick={() => setResult(null)}>
          Listo
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {result ? <FormAlert title="No se pudo armar el mensaje">{result.error}</FormAlert> : null}
      <GuardedAlert error={error} />
      <Button variant="secundario" className="self-start" disabled={pending} onClick={() => run(async (call) => setResult(await call(() => load(id), "read")))}>
        <MessageCircle aria-hidden size={20} strokeWidth={2.5} /> {pending ? "Armando el mensaje…" : label}
      </Button>
    </div>
  );
}

/**
 * Spec 007, RF-17 a RF-19 y RF-33: Mantener (un toque) o Liberar (pide confirmación en pantalla). Desde la
 * notificación, `askRelease` abre esa confirmación: nunca libera sola.
 */
function Decide({ t, askRelease, onChanged }: { t: AgendaTurno; askRelease: boolean; onChanged: () => void }) {
  const [confirming, setConfirming] = useState(askRelease);
  // Next reusa la pantalla: otro pedido de liberar desde una notificación la vuelve a abrir.
  const [asked, setAsked] = useState(askRelease);
  if (askRelease !== asked) {
    setAsked(askRelease);
    if (askRelease) setConfirming(true);
  }
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (askRelease) ref.current?.scrollIntoView({ block: "center" });
  }, [askRelease]);
  const [error, setError] = useState<string | null>(null);
  const { pending, error: netError, run } = useGuardedAction();
  const act = (action: (id: string) => Promise<AgendaResult>) =>
    run(async (call) => {
      setError(null);
      const r = await call(() => action(t.id));
      if (r.ok) onChanged();
      else setError(r.error);
    });

  return (
    <div ref={ref} className="flex flex-col gap-3 border-t-2 border-linea pt-3">
      {error ? <FormAlert title="No se pudo">{error}</FormAlert> : null}
      <GuardedAlert error={netError} />
      {confirming ? (
        <div role="alert" className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-alerta-fondo p-4 shadow-[inset_0_0_0_2px_var(--alerta)]">
          <p className="font-bold">
            ¿Liberás el horario de las {hour(t.start)}? Le avisamos a {t.customer.name.replace(/ \(demo\)$/, "").split(" ")[0]} que no se confirmó.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="principal" disabled={pending} onClick={() => act(releaseTurnoAction)}>
              {pending ? "Liberando…" : "Sí, liberar"}
            </Button>
            <Button variant="secundario" disabled={pending} onClick={() => setConfirming(false)}>
              Volver
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className="font-bold">No confirmó. ¿Lo mantenés o liberás el horario?</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="esmalte" disabled={pending} onClick={() => act(keepTurnoAction)}>
              {pending ? "Guardando…" : "Mantener"}
            </Button>
            <Button variant="secundario" disabled={pending} onClick={() => setConfirming(true)}>
              Liberar
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/** RF-24 y RF-25: el motivo es obligatorio y le llega al cliente. */
function ChangeForm({
  t,
  day,
  mode,
  onClose,
  onChanged,
}: {
  t: AgendaTurno;
  day: LocalDate;
  mode: "cancel" | "move";
  onClose: () => void;
  onChanged: (otherDay?: LocalDate) => void;
}) {
  const [reason, setReason] = useState("");
  const [moveDay, setMoveDay] = useState<string>(day);
  const [starts, setStarts] = useState<{ start: number; label: string }[] | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [result, setResult] = useState<AgendaResult | null>(null);
  const { pending, error, run } = useGuardedAction();
  const reasonId = useId();

  const loadStarts = (d: string) =>
    run(async (call) => {
      setTarget(null);
      setStarts(await call(() => freeStartsAction(t.id, d), "read"));
    });

  return (
    <div className="flex flex-col gap-3 border-t-2 border-linea pt-3">
      {mode === "move" ? (
        <>
          <div className="flex items-end gap-2">
            <Field label="Día nuevo">
              <TextInput type="date" value={moveDay} onChange={(e) => setMoveDay(e.target.value)} />
            </Field>
            <Button variant="secundario" disabled={pending || !moveDay} onClick={() => loadStarts(moveDay)}>
              Ver horarios
            </Button>
          </div>
          {starts ? (
            starts.length === 0 ? (
              <p className="text-tinta-suave">Ese día no hay horarios libres para {t.serviceName.toLowerCase()}.</p>
            ) : (
              <ul className="grid grid-cols-4 gap-2" aria-label="Horarios libres">
                {starts.map((s) => (
                  <li key={s.start} className="flex">
                    <button
                      type="button"
                      aria-pressed={target === s.start}
                      onClick={() => setTarget(s.start)}
                      className={cx(
                        "cifra min-h-[48px] w-full rounded-[var(--radius-control)] text-[18px] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste",
                        target === s.start ? "bg-esmalte text-sobre-esmalte" : "bg-chapa shadow-[inset_0_0_0_2px_var(--linea)]",
                      )}
                    >
                      {s.label}
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : null}
        </>
      ) : null}
      <Field label={mode === "cancel" ? "Motivo de la cancelación" : "Motivo del cambio"} hint="Le llega al cliente.">
        <TextInput value={reason} maxLength={220} onChange={(e) => setReason(e.target.value)} aria-describedby={reasonId} />
      </Field>
      <FieldError id={reasonId}>{null}</FieldError>
      {result && !result.ok ? <FormAlert title="No se guardó">{result.error}</FormAlert> : null}
      <GuardedAlert error={error} onRetry={() => loadStarts(moveDay)} />
      <div className="flex flex-wrap gap-2">
        <Button
          variant={mode === "cancel" ? "principal" : "esmalte"}
          disabled={pending || (mode === "move" && !target)}
          onClick={() =>
            run(async (call) => {
              setResult(null);
              const r = await call(() => (mode === "cancel" ? cancelTurnoAction(t.id, reason) : moveTurnoAction(t.id, target, reason)));
              setResult(r);
              if (r.ok) {
                onClose();
                onChanged(mode === "move" && target ? localDateOf(new Date(target)) : undefined);
              }
            })
          }
        >
          {pending ? "Guardando…" : mode === "cancel" ? "Cancelar el turno" : "Mover el turno"}
        </Button>
        <Button variant="texto" disabled={pending} onClick={onClose}>
          Volver
        </Button>
      </div>
    </div>
  );
}
