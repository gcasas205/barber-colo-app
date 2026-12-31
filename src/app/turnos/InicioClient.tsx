"use client";

import { CalendarClock, CalendarPlus, CircleCheck, Megaphone, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useEffect, useMemo, useRef, useState } from "react";
import { APPOINTMENT_POLICY, changeTiming } from "@/modules/appointments";
import type { BenefitsSnapshot } from "@/modules/pricing";
import { formatDayLong, formatDayShort, formatPesos, localDateOf, serverClock } from "@/shared/kernel";
import { Button } from "@/ui/Button";
import { Plate } from "@/ui/Plate";
import { BenefitsCard, benefitsVisible } from "../_beneficios/BenefitsCard";
import { confirmNote, discountSentence, turnoEstimate, type DiscountEstimate } from "../_beneficios/estimate";
import { cap, hour, of, TURNO_MESSAGES, turnosError, when } from "../_reservar/turno-text";
import { FormAlert } from "../_sesion/FormBits";
import { GuardedAlert } from "../_sesion/GuardedAlert";
import { useGuardedAction } from "../_sesion/useGuardedAction";
import { BlockedNotice } from "../_reservar/ConductNotice";
import { ConfirmBox, StatusChip } from "../_reservar/ConfirmBox";
import { hasConfirmAction } from "../_reservar/confirm-view";
import { changeActionClass, TEXT_ACTION } from "../_reservar/plate-actions";
import { cancelAction, confirmAction, dismissNoticeAction, type TurnoResult } from "./actions";
import { turnoConfirm, type TurnoView } from "./turno-view";

const TICK_MS = 30_000;

export type NoticeView = {
  eventId: string;
  /** Spec 007: "released", Colo liberó el turno porque no se confirmó (RF-18). */
  kind: "cancelled" | "rescheduled" | "released";
  serviceName: string;
  fromStart: number;
  toStart: number | null;
  reason: string;
  /** Spec 004b, RF-14: de quién era el turno. */
  customerName: string;
  isSelf: boolean;
};
/** Las personas de la cuenta, para mostrar a quien no tiene turno (spec 004c, RF-7). */
/** `blocked` (spec 008, RF-19): Colo la bloqueó (o a su titular): no se le ofrece "Reservar turno". */
export type Person = { customerId: string; name: string; isSelf: boolean; blocked?: boolean };
/** Lo que se acaba de hacer en Reservar (RF-12, RF-13): Inicio arma el mensaje con sus propios datos. */
export type Done = { kind: "reserva" | "cambio"; turnoId: string } | null;

const RESERVAR =
  "inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[var(--radius-control)] bg-poste px-5 text-[18px] font-bold text-white shadow-[0_8px_16px_-10px_rgb(184_38_47/0.8)] transition-transform hover:bg-poste-oscuro active:scale-[0.98] focus-visible:outline focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-poste lg:max-w-md";

/**
 * Spec 004c, RF-5 a RF-8: Inicio del cliente, como el prototipo. Saludo, aviso de Colo, una chapa por turno de la
 * cuenta (con cambiar y cancelar, reglas de la 004), las personas sin turno y "Reservar turno".
 */
export function InicioClient({
  name,
  turnos,
  people,
  notice,
  done,
  cancelId = null,
  serverNow,
  whatsapp = null,
  benefits = null,
  guest = false,
}: {
  name: string | null;
  turnos: TurnoView[];
  people: Person[];
  notice: NoticeView | null;
  done: Done;
  /** Spec 006, RF-38: el turno cuya cancelación se abre (desde "Cancelar turno" en la notificación). */
  cancelId?: string | null;
  serverNow: number;
  /** Spec 008, RF-19: WhatsApp del local para quien está bloqueado. */
  whatsapp?: string | null;
  /** Spec 009: la foto de beneficios de la cuenta (null si no hay o si falló la lectura: Inicio sigue sin la tarjeta). */
  benefits?: BenefitsSnapshot | null;
  /** Spec 009, RF-31: un invitado con beneficios activos ve solo la nota. */
  guest?: boolean;
}) {
  const [nowMs, setNowMs] = useState(serverNow);
  useEffect(() => {
    const now = serverClock(serverNow);
    const id = setInterval(() => setNowMs(now().getTime()), TICK_MS);
    return () => clearInterval(id);
  }, [serverNow]);
  const now = useMemo(() => new Date(nowMs), [nowMs]);

  // RNF-1 de la 004: al cancelar, se ve enseguida; la pantalla se actualiza de fondo y, cuando llegan los turnos
  // nuevos del servidor (otro arreglo), mandan esos.
  const router = useRouter();
  const [override, setOverride] = useState<{ base: TurnoView[]; turnos: TurnoView[] } | null>(null);
  const current = override && override.base === turnos ? override.turnos : turnos;
  const [message, setMessage] = useState<string | null>(null);
  // Next reusa la pantalla de Inicio ya abierta: el mensaje se arma cada vez que llega uno nuevo de Reservar.
  const doneKey = done ? `${done.kind}:${done.turnoId}` : null;
  const [shownDone, setShownDone] = useState<string | null>(null);
  if (doneKey && doneKey !== shownDone) {
    setShownDone(doneKey);
    setMessage(doneText(done, turnos));
  }
  // El mensaje de Reservar vive en la dirección: se limpia para que no vuelva a salir al recargar.
  useEffect(() => {
    if (done || cancelId) window.history.replaceState(null, "", "/turnos");
  }, [done, cancelId]);

  const busy = new Set(current.map((t) => t.customerId));
  const free = people.filter((p) => !busy.has(p.customerId));
  const several = people.length > 1;
  // Spec 009 (RF-27 a RF-31): con tarjeta de beneficios, dos columnas (turnos | beneficios); sin ella, como antes.
  const withBenefits = benefitsVisible(benefits, people, guest);
  const cards = (
    <>
      {current.length === 0 && !several ? (
        <Plate className="flex flex-col gap-1 p-5">
          <p className="text-[17px] font-bold">No tenés turnos reservados.</p>
          <p className="text-tinta-suave">Elegí el día y el horario, sin escribirle a Colo.</p>
        </Plate>
      ) : null}
      {current.map((t) => (
        <TurnoCard
          key={t.id + t.start}
          turno={t}
          now={now}
          title={t.isSelf ? "Tu próximo turno" : `Turno de ${t.customerName}`}
          askCancel={t.id === cancelId}
          estimate={turnoEstimate(benefits, t)}
          onChanged={(next) => setOverride({ base: turnos, turnos: current.map((x) => (x.id === next.id ? next : x)) })}
          onCancelled={(text) => {
            setOverride({ base: turnos, turnos: current.filter((x) => x.id !== t.id) });
            setMessage(text);
            startTransition(() => router.refresh());
          }}
        />
      ))}
      {several
        ? free.map((p) => (
            <section key={p.customerId} aria-label={p.isSelf ? "Vos" : p.name} className="flex flex-col gap-3">
              <h2 className="text-[20px] font-bold">{p.isSelf ? "Vos" : p.name}</h2>
              <Plate className="p-5">
                <p className="text-tinta-suave">Sin turno reservado.</p>
              </Plate>
            </section>
          ))
        : null}
    </>
  );

  return (
    <div className="flex flex-col gap-7">
      <h1 className="text-[28px] font-bold leading-tight">{name ? `Hola, ${name}` : "Hola"}</h1>
      {message ? (
        <p role="status" className="inline-flex items-center gap-2 rounded-[var(--radius-control)] bg-ok-fondo px-4 py-3 font-bold text-ok">
          <CircleCheck aria-hidden size={20} strokeWidth={2.5} /> {message}
        </p>
      ) : null}
      {notice ? <BarberNotice notice={notice} /> : null}

      {withBenefits ? (
        // DESIGN.md, inicio del cliente: turno | beneficios. Las chapas de turno, apiladas a la izquierda; los beneficios, a la derecha.
        <div className="grid gap-7 lg:grid-cols-2 lg:items-start">
          <div className="flex flex-col gap-7">{cards}</div>
          <BenefitsCard snapshot={benefits} people={people} now={now} guest={guest} />
        </div>
      ) : (
        <div className="grid gap-7 lg:grid-cols-2 lg:items-start">{cards}</div>
      )}

      {free
        .filter((p) => p.blocked)
        .map((p) => (
          <BlockedNotice key={p.customerId} name={p.isSelf ? null : p.name} whatsapp={whatsapp} />
        ))}
      {free.some((p) => !p.blocked) ? (
        <Link href="/reservar" className={RESERVAR}>
          <CalendarPlus aria-hidden size={22} strokeWidth={2.5} /> Reservar turno
        </Link>
      ) : null}
    </div>
  );
}

function doneText(done: Done, turnos: TurnoView[]): string | null {
  if (!done) return null;
  const t = turnos.find((x) => x.id === done.turnoId);
  if (done.kind === "cambio") return t ? `Listo: ${of(t)} pasó al ${when(t.start).toLowerCase()}.` : "Listo: cambiaste el horario.";
  return t && !t.isSelf ? `¡Listo! Reservaste el turno de ${t.customerName}.` : "¡Listo! Reservaste tu turno.";
}

const dayOf = (ms: number) => formatDayLong(localDateOf(new Date(ms)));

function barberNoticeText(n: NoticeView): string {
  if (n.kind === "cancelled") return `Colo canceló ${of(n)} de ${n.serviceName} del ${dayOf(n.fromStart)} a las ${hour(n.fromStart)}.`;
  if (n.kind === "released") return `Colo liberó ${of(n)} de ${n.serviceName} del ${dayOf(n.fromStart)} a las ${hour(n.fromStart)}.`;
  return `Colo pasó ${of(n)} de ${n.serviceName} al ${dayOf(n.toStart!)} a las ${hour(n.toStart!)}.`;
}

/** RF-20 de la 004 (y RF-18 de la 007): lo que hizo Colo, hasta que el cliente lo cierra. */
function BarberNotice({ notice }: { notice: NoticeView }) {
  const { pending, error, run } = useGuardedAction();
  return (
    <Plate className="flex flex-col items-start gap-3 p-5 shadow-[inset_0_0_0_2px_var(--alerta)]" role="alert">
      <p className="inline-flex items-start gap-2 text-[18px] font-bold">
        <Megaphone aria-hidden size={22} strokeWidth={2.5} className="mt-0.5 shrink-0 text-alerta" />
        {barberNoticeText(notice)}
      </p>
      {notice.kind === "released" ? (
        <p>No se confirmó a tiempo. Si querés, elegí otro horario.</p>
      ) : (
        <p>
          <span className="font-bold">Motivo:</span> {notice.reason}
        </p>
      )}
      <Button variant="secundario" disabled={pending} onClick={() => run(async (call) => void (await call(() => dismissNoticeAction(notice.eventId), "read")))}>
        Entendido
      </Button>
      <GuardedAlert error={error} />
    </Plate>
  );
}

/** RF-6 (y RF-13 a RF-19 de la 004): la chapa del turno, con cambiar de horario y cancelar. */
function TurnoCard({
  turno,
  now,
  title,
  estimate,
  askCancel,
  onCancelled,
  onChanged,
}: {
  turno: TurnoView;
  now: Date;
  title: string;
  /** Spec 009, RF-23: el descuento estimado (null: solo el precio). */
  estimate: DiscountEstimate | null;
  /** Spec 006, RF-38: abre la confirmación de cancelar al mostrarse (nunca cancela sola). */
  askCancel: boolean;
  onCancelled: (text: string) => void;
  /** Spec 007: el turno como quedó después de confirmar. */
  onChanged: (t: TurnoView) => void;
}) {
  const [confirming, setConfirming] = useState(askCancel);
  // Next reusa la pantalla: si llega otro pedido de cancelar desde una notificación, se vuelve a abrir.
  const [asked, setAsked] = useState(askCancel);
  if (askCancel !== asked) {
    setAsked(askCancel);
    if (askCancel) setConfirming(true);
  }
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (askCancel) ref.current?.scrollIntoView({ block: "center" });
  }, [askCancel]);
  const [lateAsked, setLateAsked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { pending, error: cancelNetError, run } = useGuardedAction();
  const timing = changeTiming({ start: new Date(turno.start), bookedAt: new Date(turno.bookedAt) }, now);
  const late = lateAsked || timing === "late";
  const started = timing === "started";
  const limit = turno.customerReschedules >= APPOINTMENT_POLICY.maxCustomerReschedules;
  const day = localDateOf(new Date(turno.start));
  const confirmView = turnoConfirm(turno, now);

  // Spec 007, RF-11 y RF-13: confirmar o "Voy igual". La tarjeta cambia con la respuesta; Inicio se revalida.
  const { pending: confirmPending, error: confirmNetError, run: runConfirm } = useGuardedAction();
  const [confirmError, setConfirmError] = useState<string | null>(null);
  function confirm() {
    setConfirmError(null);
    runConfirm(async (call) => {
      const r: TurnoResult = await call(() => confirmAction(turno.id));
      if (r.ok && r.turno) onChanged(r.turno);
      else if (!r.ok) setConfirmError(turnosError(r.error));
    });
  }

  function cancel() {
    setError(null);
    run(async (call) => {
      const r: TurnoResult = await call(() => cancelAction(turno.id, late));
      const what = of(turno);
      if (r.ok) return onCancelled(r.late ? `Cancelaste ${what}. Quedó registrado como cancelación tarde.` : `Cancelaste ${what}.`);
      if (r.confirmLate) return setLateAsked(true);
      setError(turnosError(r.error));
    });
  }

  return (
    <article ref={ref} aria-label={title} className="flex flex-col gap-3">
      <Plate tone="esmalte" className="flex flex-col gap-3 p-5">
        <p className="text-[16px] font-bold text-sobre-esmalte-suave">{title}</p>
        <p className="cifra text-[34px] leading-tight">
          {cap(formatDayShort(day))} · {hour(turno.start)}
        </p>
        <StatusChip status={turno.status} />
        {turno.status === "pending_approval" ? (
          <p className="font-bold">Colo tiene que aprobarlo. Si no lo aprueba hasta 1 h antes, se cancela solo.</p>
        ) : null}
        <p className="text-sobre-esmalte-suave">
          {turno.serviceName} · <span className="cifra">{hour(turno.start)} a {hour(turno.end)}</span>
          {estimate ? null : (
            <>
              {" "}
              · <span className="cifra whitespace-nowrap text-sobre-esmalte">{formatPesos(turno.priceCents)}</span>
            </>
          )}
        </p>
        {estimate ? (
          <div className="flex flex-col gap-1">
            <p className="flex flex-wrap items-baseline gap-x-2 text-sobre-esmalte-suave">
              <s className="cifra whitespace-nowrap">
                <span className="sr-only">antes </span>
                {formatPesos(estimate.baseCents)}
              </s>
              <span className="cifra whitespace-nowrap text-[21px] font-bold text-sobre-esmalte">{formatPesos(estimate.finalCents)}</span>
              <span className="font-bold text-sobre-esmalte">estimado</span>
            </p>
            <p className="text-[15px] text-sobre-esmalte-suave">
              {discountSentence(estimate)} Se confirma cuando {confirmNote(turno.isSelf ? null : turno.customerName)}.
            </p>
          </div>
        ) : null}
        <ConfirmBox confirm={confirmView} lateSent={turno.lateConfirmed} pending={confirmPending} onConfirm={confirm} error={confirmError} />
        {started ? (
          <p className="text-sobre-esmalte-suave">{TURNO_MESSAGES.STARTED}</p>
        ) : !confirming ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
            {limit ? (
              <p className="text-[15px] text-sobre-esmalte-suave">{TURNO_MESSAGES.RESCHEDULE_LIMIT}</p>
            ) : (
              <Link href={`/reservar?cambiar=${encodeURIComponent(turno.id)}`} className={changeActionClass(hasConfirmAction(confirmView, turno.lateConfirmed))}>
                <CalendarClock aria-hidden size={20} strokeWidth={2.5} /> Cambiar horario
              </Link>
            )}
            <button
              type="button"
              onClick={() => (setError(null), setConfirming(true))}
              className={TEXT_ACTION}
            >
              Cancelar turno
            </button>
          </div>
        ) : null}
      </Plate>

      {error ? <FormAlert title="No se pudo">{error}</FormAlert> : null}
      <GuardedAlert error={confirmNetError} />
      <GuardedAlert error={cancelNetError} />
      {confirming && !started ? (
        <div role="alert" className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-alerta-fondo p-4 shadow-[inset_0_0_0_2px_var(--alerta)]">
          <p className="inline-flex items-start gap-2 font-bold">
            <TriangleAlert aria-hidden size={20} strokeWidth={2.5} className="mt-0.5 shrink-0 text-alerta" />
            {late
              ? `Faltan menos de ${APPOINTMENT_POLICY.lateThresholdMinutes / 60} horas: va a quedar registrado como cancelación tarde. ¿Cancelás igual?`
              : "¿Cancelás el turno? El horario queda libre para otra persona."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="esmalte" disabled={pending} onClick={cancel}>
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
