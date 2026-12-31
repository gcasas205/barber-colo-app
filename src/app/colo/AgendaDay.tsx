"use client";

import { ArrowUp, Bell, BellOff, FileUser, Megaphone, MessageCircle, PenLine, Sparkles, UserRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useReducer, useRef, useState, type KeyboardEvent } from "react";
import type { AgendaTab, AppointmentStatus } from "@/modules/appointments";
import { formatArPhone } from "@/modules/customers";
import { formatDayLong, formatMinute, formatPesos, localDateOf, minuteOfDayOf, type LocalDate } from "@/shared/kernel";
import { Button } from "@/ui/Button";
import { Field, TextInput } from "@/ui/Field";
import { Plate } from "@/ui/Plate";
import { PoleBand } from "@/ui/PoleBand";
import { PriceBreakdown } from "@/ui/PriceBreakdown";
import { SELECTED } from "@/ui/selected";
import { StatusMark } from "@/ui/StatusMark";
import { cx } from "@/ui/cx";
import { FieldError, FormAlert } from "../_sesion/FormBits";
import { GuardedAlert } from "../_sesion/GuardedAlert";
import { useGuardedAction } from "../_sesion/useGuardedAction";
import { whatsappHref } from "../_reservar/whatsapp";
import { cancelTurnoAction, freeStartsAction, moveTurnoAction, type AgendaResult } from "./agenda-actions";
import { ApprovalActions, CorrectAction, MarkActions } from "./AttendanceActions";
import type { SettlementView } from "./attendance-actions";
import { chargeReducer, type Charge } from "./charge-state";
import { ChargePanel } from "./ChargePanel";
import { keepTurnoAction, nudgeTurnoAction, releaseTurnoAction } from "./confirm-actions";
import { shareTurnoAction } from "./manual-actions";
import type { ShareResult } from "./manual-types";
import { SharePanel } from "./SharePanel";
import type { TurnoPrice } from "./turno-price";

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
  /**
   * Spec 009, RF-23 y RF-26: el precio con sus descuentos (estimado si el turno está activo, cobrado si Asistió). Sin él
   * (sin descuento, o si falló la lectura del estimado) la tarjeta muestra solo el precio base.
   */
  price?: TurnoPrice | null;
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
  initialCharge = null,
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
  /** Spec 009: el aviso "Cobrar" con el que arranca (solo para las pruebas de marcado: lo normal es que nazca al marcar). */
  initialCharge?: Charge | null;
}) {
  // Spec 009, RF-25 (plan §6.1, DT-18): el aviso "Cobrar $ X" vive acá y no en `MarkActions`, que se desmonta cuando la agenda se
  // actualiza y el turno cambia de pestaña. `AgendaScreen` monta esto con `key={day}`: cambiar de día lo reinicia solo.
  const [charge, dispatchCharge] = useReducer(chargeReducer, initialCharge);
  const now = current ? turnos.find((t) => t.id === current) : undefined;
  const [tab, setTab] = useState<AgendaTab>(initialTab);
  const ids = useId();
  const tabRefs = useRef(new Map<AgendaTab, HTMLButtonElement>());
  const tabInfo = TABS.find((x) => x.id === tab)!;
  const inTab = turnos.filter((t) => t.tab === tab);
  // Pulido D1: el turno en curso se ve una sola vez, en la chapa "Ahora" (RF-25 pide destacarlo arriba, no repetirlo). Los
  // números de las pestañas lo siguen contando (RF-22): la lista avisa dónde está para que la cuenta y la lista cierren.
  const shown = inTab.filter((t) => t.id !== now?.id);
  const nowHere = now && now.tab === tab ? now : null;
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
            // Informativo, no un estado de turno: esmalte (el ámbar es de "Sin confirmar" y "Por aprobar").
            <li key={b.start} className="flex items-start gap-2 rounded-[var(--radius-control)] bg-esmalte-100 px-4 py-3 font-bold text-tinta shadow-[inset_0_0_0_2px_var(--esmalte-200)]">
              <Megaphone aria-hidden size={18} strokeWidth={2.5} className="mt-1 shrink-0" />
              <span>
                {b.allDay ? "Bloqueado todo el día" : `Bloqueado de ${hour(b.start)} a ${localDateOf(new Date(b.end)) === day ? hour(b.end) : "24:00"}`}
                {b.notice ? `: ${b.notice}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {charge ? <ChargePanel charge={charge} onClose={() => dispatchCharge({ type: "closed" })} /> : null}
      {now ? (
        <section aria-labelledby={`${ids}-ahora`} className="flex flex-col gap-2">
          {/* DESIGN.md: el poste gira en "Ahora" (con movimiento reducido queda quieto). */}
          <div className="flex items-center gap-3">
            <h2 id={`${ids}-ahora`} className="text-[20px] font-bold">
              Ahora
            </h2>
            <PoleBand className="min-w-0 flex-1 rounded-full" />
          </div>
          <TurnoItem t={now} day={day} onChanged={onChanged} isNow onCharge={(c) => dispatchCharge({ type: "settled", charge: c })} onVoided={(id) => dispatchCharge({ type: "voided", turnoId: id })} />
        </section>
      ) : null}
      <div role="tablist" aria-label="Turnos del día por estado" className="grid grid-cols-3 gap-1 rounded-[var(--radius-control)] bg-chapa p-1 shadow-[inset_0_0_0_2px_var(--borde-control)]" onKeyDown={onKey}>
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
              x.id === tab ? SELECTED : "text-tinta",
            )}
          >
            {x.label}
            <span className={cx("cifra rounded-full px-2 text-[14px]", x.id === tab ? "bg-sobre-esmalte/20" : "bg-neutro-fondo")}>{counts[x.id]}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${ids}-panel`} aria-labelledby={`${ids}-${tab}`}>
        {inTab.length === 0 ? (
          <p className="text-tinta-suave">{tabInfo.empty}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {nowHere ? (
              <p className="inline-flex items-center gap-2 text-[15px] font-bold text-tinta-suave">
                <ArrowUp aria-hidden size={16} strokeWidth={2.5} /> El turno de las {hour(nowHere.start)} está arriba, en Ahora.
              </p>
            ) : null}
            {shown.length > 0 ? (
              <ul className="flex flex-col gap-3" aria-label={tabInfo.label}>
                {shown.map((t) => (
                  <li key={t.id}>
                    <TurnoItem
                      t={t}
                      day={day}
                      onChanged={onChanged}
                      askRelease={t.id === releaseId}
                      askReject={t.id === rejectId}
                      onCharge={(c) => dispatchCharge({ type: "settled", charge: c })}
                      onVoided={(id) => dispatchCharge({ type: "voided", turnoId: id })}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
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
  onCharge,
  onVoided,
}: {
  t: AgendaTurno;
  day: LocalDate;
  onChanged: (otherDay?: LocalDate) => void;
  askRelease?: boolean;
  /** Spec 008: abre el rechazo (RF-32) y la chapa "Ahora" (RF-25). */
  askReject?: boolean;
  isNow?: boolean;
  /**
   * Spec 009, RF-25: marcó (o corrigió a Asistió) este turno y trae el cobro; y corrigió a Faltó uno cuyo cobro se borró. Los pasa
   * `AgendaDay` (que guarda el aviso). Fuera de la agenda ("Cargar turno": un turno futuro que no se puede marcar) no se pasan.
   */
  onCharge?: (charge: Charge) => void;
  onVoided?: (turnoId: string) => void;
}) {
  const [mode, setMode] = useState<"idle" | "cancel" | "move">("idle");
  const who = t.customer.nickname ? `${t.customer.name} (${t.customer.nickname})` : t.customer.name;
  const holder = t.customer.holderName?.replace(/ \(demo\)$/, "") ?? null;
  // 004b, RF-16: con una persona a cargo, el WhatsApp es del titular y el saludo va para él.
  const greet = (holder ?? t.customer.name.replace(/ \(demo\)$/, "")).split(" ")[0];
  // Spec 009: el aviso "Cobrar" nombra a la persona del turno (la que se atiende, no el titular).
  const personName = t.customer.name.replace(/ \(demo\)$/, "").split(" ")[0] ?? t.customer.name;
  const onSettled = onCharge ? (s: SettlementView) => onCharge({ ...s, personName }) : undefined;
  const about = holder ? `el turno de ${t.customer.name.replace(/ \(demo\)$/, "")}` : "tu turno";
  // Pulido D2: una sola chapa con (1) hora y estado, (2) cliente, (3) servicio, precio y marcas, (4) contacto y (5) las
  // acciones del turno. Cada pieza es una fila: lo que no corresponde (marcas, "A cargo de", celular) no deja hueco.
  return (
    // El aro de "Ahora" va con `ring`: un `shadow-[…]` aparte lo pisa la sombra de la chapa y nunca se dibujaba.
    <Plate className={cx("flex flex-col gap-3 px-4 py-3", isNow && "ring-3 ring-inset ring-poste")}>
      <div className="flex flex-col gap-1">
        <div data-slot="encabezado" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p className="cifra text-[22px] leading-tight">
            {hour(t.start)}
            <span className="ml-2 text-[15px] text-tinta-suave">a {hour(t.end)}</span>
          </p>
          <StatusMark status={t.status === "reserved" ? "booked" : t.status} />
        </div>
        <p className="flex flex-wrap items-center gap-2 text-[18px] font-bold">
          {who}
          {t.isNew ? (
            // Informativo ("lo vio recién"), no un estado: esmalte con ícono y palabra, no ámbar.
            <span className="inline-flex items-center gap-1.5 rounded-full bg-esmalte-100 px-2.5 py-1 text-[14px] leading-none text-tinta shadow-[inset_0_0_0_1px_var(--esmalte-200)]">
              <Sparkles aria-hidden size={15} strokeWidth={2.75} /> Nuevo
            </span>
          ) : null}
          {t.customer.isGuest ? (
            <span className="inline-flex items-center gap-1.5 text-[15px] font-bold text-tinta-suave">
              <UserRound aria-hidden size={16} strokeWidth={2.5} /> Sin cuenta
            </span>
          ) : null}
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[15px] text-tinta-suave">
          {/* Spec 009, RF-23 y RF-26: con descuento, el desglose plegado en una línea (y "Estimado" mientras no se marcó). */}
          {t.price ? (
            <div data-slot="precio" className="w-full max-w-[520px]">
              <PriceBreakdown title={t.serviceName} baseCents={t.price.baseCents} discounts={t.price.discounts} finalCents={t.price.finalCents} totalPercent={t.price.totalPercent} estimated={t.price.estimated} className="text-tinta" />
            </div>
          ) : (
            <p data-slot="precio">
              {t.serviceName} · <span className="cifra">{formatPesos(t.finalPriceCents ?? t.priceCents)}</span>
            </p>
          )}
          {t.origin === "barber" ? (
            <p className="inline-flex items-center gap-1.5">
              <PenLine aria-hidden size={16} strokeWidth={2.5} /> Cargado por Colo
            </p>
          ) : null}
          {holder ? <p className="font-bold">A cargo de {holder}</p> : null}
          {t.reachable === undefined ? null : t.reachable ? (
            <p data-slot="avisos" className="inline-flex items-center gap-1.5">
              <Bell aria-hidden size={16} strokeWidth={2.5} /> Recibe avisos
            </p>
          ) : (
            // La excepción (RF-36): sin avisos, Colo usa el WhatsApp. Es la que tiene que notarse.
            <p data-slot="avisos" className="inline-flex items-center gap-1.5 font-bold text-tinta">
              <BellOff aria-hidden size={16} strokeWidth={2.5} /> Sin avisos
            </p>
          )}
        </div>
      </div>
      <div data-slot="contacto" className="flex flex-wrap items-center gap-x-5">
        {t.customer.phone ? (
          <a
            href={whatsappHref(t.customer.phone, `Hola ${greet}, te escribo por ${about} del ${formatDayLong(localDateOf(new Date(t.start)))} a las ${hour(t.start)}.`)}
            aria-label={`Escribirle por WhatsApp a ${holder ?? t.customer.name} (${formatArPhone(t.customer.phone)})`}
            target="_blank"
            rel="noopener noreferrer"
            className={CONTACT_LINK}
          >
            <MessageCircle aria-hidden size={18} strokeWidth={2.5} /> {formatArPhone(t.customer.phone)}
          </a>
        ) : null}
        <Link href={`/colo/clientes/${t.customerId}`} className={CONTACT_LINK}>
          <FileUser aria-hidden size={18} strokeWidth={2.5} /> Ver ficha
        </Link>
      </div>
      {t.canDecide ? <Decide t={t} askRelease={askRelease} onChanged={onChanged} /> : null}
      {t.status === "pending_approval" ? <ApprovalActions t={t} askReject={askReject} onChanged={onChanged} /> : null}
      {t.canMark ? <MarkActions t={t} isNow={isNow} onChanged={onChanged} onSettled={onSettled} /> : null}
      {t.canCorrect ? <CorrectAction t={t} onChanged={onChanged} onSettled={onSettled} onVoided={onVoided} /> : null}
      {t.tab !== "upcoming" ? null : mode === "idle" ? (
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

/** Teléfono y ficha: enlaces de texto de 52 px (DESIGN.md), en una sola fila. */
const CONTACT_LINK = "inline-flex min-h-[52px] items-center gap-1.5 font-bold underline decoration-2 underline-offset-4";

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
                        "cifra min-h-[52px] w-full rounded-[var(--radius-control)] text-[18px] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste",
                        target === s.start ? SELECTED : "bg-chapa shadow-[inset_0_0_0_2px_var(--borde-control)]",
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
