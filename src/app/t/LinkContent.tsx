"use client";

import { CalendarClock, CircleCheck, Link2Off, Megaphone, TriangleAlert, WifiOff, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState, useTransition, type ReactNode } from "react";
import { APPOINTMENT_POLICY, isActiveStatus } from "@/modules/appointments";
import type { Service } from "@/modules/pricing";
import { computeAvailability, type ScheduleSnapshot } from "@/modules/schedule";
import { formatDayLong, formatDayShort, formatPesos, localDateOf, serverClock, type LocalDate } from "@/shared/kernel";
import { BrandLoader } from "@/ui/brand/BrandLoader";
import { Button } from "@/ui/Button";
import { Plate } from "@/ui/Plate";
import { BookingView } from "../_reservar/BookingView";
import { ConfirmBox, StatusChip } from "../_reservar/ConfirmBox";
import { hasConfirmAction } from "../_reservar/confirm-view";
import { changeActionClass, TEXT_ACTION } from "../_reservar/plate-actions";
import { ContactLink } from "../_reservar/ContactLink";
import { rescheduleInput } from "../_reservar/reschedule-input";
import { SHOW_ACCOUNT_INVITE } from "../_sesion/flags";
import { cap, hour, turnosError, when } from "../_reservar/turno-text";
import { FormAlert } from "../_sesion/FormBits";
import type { LinkResult } from "./actions";
import type { LinkOpen, LinkTurno } from "./link-view";

/** Lo que muestra la página del enlace. */
export type LinkState =
  | { kind: "loading" }
  /** RF-14: inventado, cancelado por el cliente, terminado o vinculado: siempre lo mismo. */
  | { kind: "invalid" }
  /** No se pudo hablar con el servidor. */
  | { kind: "error" }
  /** Lo acaba de cancelar desde acá (después, el enlace ya no sirve). */
  | { kind: "cancelled"; late: boolean }
  | { kind: "open"; open: LinkOpen; message: string | null };

/** Lo que la página le pide al servidor. LinkClient pasa el token y cambia de estado cuando sale bien. */
export type LinkApi = {
  retry: () => void;
  cancel: (confirmLate: boolean) => Promise<LinkResult<{ late: boolean }>>;
  reschedule: (start: number, confirmLate: boolean) => Promise<LinkResult<LinkOpen>>;
  /** Spec 007, RF-30 y RF-31: confirmar o "Voy igual". */
  confirm: () => Promise<LinkResult<LinkOpen>>;
};

const TICK_MS = 30_000;
const LATE_HOURS = APPOINTMENT_POLICY.lateThresholdMinutes / 60;

/** Los textos que cambian en el enlace: sin cuenta no hay "reservar de nuevo" ni "la app". */
const LINK_MESSAGES: Record<string, string> = {
  RESCHEDULE_LIMIT: `Ya cambiaste este turno ${APPOINTMENT_POLICY.maxCustomerReschedules} veces. Si necesitás otro horario, cancelalo y escribile a Colo.`,
  STARTED: "El turno ya empezó: no se puede cambiar desde acá. Escribile a Colo.",
};
const linkError = (code: string) => LINK_MESSAGES[code] ?? turnosError(code);

/** "jueves 17 de diciembre a las 16:00". */
const dayAndHour = (ms: number) => `${formatDayLong(localDateOf(new Date(ms)))} a las ${hour(ms)}`;

/** Spec 005, RF-11 a RF-17: la página del enlace secreto, en cada estado. Presentación; el estado lo lleva LinkClient. */
export function LinkContent({ state, whatsapp, api }: { state: LinkState; whatsapp: string; api: LinkApi }) {
  return (
    <>
      <Body state={state} whatsapp={whatsapp} api={api} />
      <Invite />
    </>
  );
}

function Body({ state, whatsapp, api }: { state: LinkState; whatsapp: string; api: LinkApi }) {
  switch (state.kind) {
    case "loading":
      return (
        <div className="flex flex-1 items-center justify-center py-10">
          <BrandLoader label="Buscando tu turno…" />
        </div>
      );
    case "invalid":
      return (
        <Message title="Este enlace ya no es válido" icon={Link2Off} iconClass="text-tinta-suave" whatsapp={whatsapp}>
          Puede que el turno ya haya pasado o que se haya cancelado. Si querés un turno, escribile a Colo.
        </Message>
      );
    case "error":
      return (
        <Plate className="flex flex-col items-start gap-3 p-5">
          <h1 className="flex items-start gap-3 text-[28px] font-bold leading-tight">
            <WifiOff aria-hidden size={30} strokeWidth={2.5} className="mt-0.5 shrink-0 text-alerta" />
            No pudimos abrir tu turno
          </h1>
          <p className="text-tinta-suave">Revisá la conexión y probá de nuevo.</p>
          <Button variant="esmalte" onClick={api.retry}>
            Probar de nuevo
          </Button>
        </Plate>
      );
    case "cancelled":
      return (
        <Message
          title={state.late ? "Cancelaste tu turno. Quedó registrado como cancelación tarde." : "Cancelaste tu turno."}
          icon={CircleCheck}
          iconClass="text-ok"
          whatsapp={whatsapp}
        >
          El horario quedó libre. Si querés otro turno, escribile a Colo.
        </Message>
      );
    case "open":
      return <OpenTurno key={state.open.turno.start} open={state.open} message={state.message} whatsapp={whatsapp} api={api} />;
  }
}

/** Una salida única: lo que pasó (con ícono) y escribirle a Colo, el botón de la pantalla. */
function Message({ title, icon: Icon, iconClass, whatsapp, children }: { title: string; icon: LucideIcon; iconClass: string; whatsapp: string; children: ReactNode }) {
  return (
    <Plate className="flex flex-col items-start gap-3 p-5">
      <h1 className="flex items-start gap-3 text-[24px] font-bold leading-tight">
        <Icon aria-hidden size={28} strokeWidth={2.5} className={`mt-0.5 shrink-0 ${iconClass}`} />
        {title}
      </h1>
      <p className="text-tinta-suave">{children}</p>
      <ContactLink number={whatsapp} />
    </Plate>
  );
}

/** RF-17 (spec 005) y RF-11 (spec 011): abajo y discreta; lleva al ingreso con Google (`SHOW_ACCOUNT_INVITE` la oculta). */
function Invite() {
  if (!SHOW_ACCOUNT_INVITE) return null;
  return (
    <p className="mt-auto border-t-2 border-linea pt-5 text-[15px] text-tinta-suave">
      ¿Querés ver y reservar tus turnos en la app?{" "}
      {/* Un enlace común, no next/link: es una ruta de servidor que redirige a Google (no se precarga). */}
      <a href="/auth/google" className="inline-flex min-h-[52px] items-center font-bold text-tinta underline decoration-2 underline-offset-4">
        Creá tu cuenta con Google
      </a>
    </p>
  );
}

function OpenTurno({ open, message, whatsapp, api }: { open: LinkOpen; message: string | null; whatsapp: string; api: LinkApi }) {
  const [changing, setChanging] = useState(false);
  const t = open.turno;
  if (changing && open.snapshot) {
    return <Reschedule turno={t} snapshot={open.snapshot} api={api} onClose={() => setChanging(false)} />;
  }
  const cancelledByColo = t.notice?.kind === "cancelled" || t.notice?.kind === "released";
  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-2">
        <h1 className="text-[28px] font-bold leading-tight">Hola, {t.firstName}</h1>
        <p className="text-tinta-suave">{cancelledByColo ? "Este era tu turno con Colo." : "Este es tu turno con Colo."}</p>
      </div>
      {message ? (
        <p role="status" className="inline-flex items-start gap-2 rounded-[var(--radius-control)] bg-ok-fondo px-4 py-3 font-bold text-ok">
          <CircleCheck aria-hidden size={20} strokeWidth={2.5} className="mt-0.5 shrink-0" /> {message}
        </p>
      ) : null}
      {t.notice ? <ColoNotice notice={t.notice} /> : null}
      <TurnoCard turno={t} onChange={() => setChanging(true)} api={api} />
      {cancelledByColo || t.started ? <ContactLink number={whatsapp} className="self-start" /> : null}
    </div>
  );
}

/** RF-16: lo que hizo Colo, con el motivo. Spec 007, RF-31: o que lo liberó porque no se confirmó. */
function ColoNotice({ notice }: { notice: NonNullable<LinkTurno["notice"]> }) {
  if (notice.kind === "released") {
    return (
      <Plate className="flex flex-col items-start gap-3 p-5 shadow-[inset_0_0_0_2px_var(--alerta)]" role="alert">
        <p className="inline-flex items-start gap-2 text-[18px] font-bold">
          <Megaphone aria-hidden size={22} strokeWidth={2.5} className="mt-0.5 shrink-0 text-alerta" />
          Colo liberó este turno porque no se confirmó.
        </p>
        <p>Si querés otro turno, escribile a Colo.</p>
      </Plate>
    );
  }
  return (
    <Plate className="flex flex-col items-start gap-3 p-5 shadow-[inset_0_0_0_2px_var(--alerta)]" role="alert">
      <p className="inline-flex items-start gap-2 text-[18px] font-bold">
        <Megaphone aria-hidden size={22} strokeWidth={2.5} className="mt-0.5 shrink-0 text-alerta" />
        {notice.kind === "cancelled"
          ? "Colo canceló tu turno."
          : `Colo pasó tu turno al ${dayAndHour(notice.toStart)}. Antes era el ${dayAndHour(notice.fromStart)}.`}
      </p>
      <p>
        <span className="font-bold">Motivo:</span> {notice.reason}
      </p>
    </Plate>
  );
}

/** RF-11 y RF-12: la chapa del turno, con cambiar de horario y cancelar (reglas de la 004). */
function TurnoCard({ turno, onChange, api }: { turno: LinkTurno; onChange: () => void; api: LinkApi }) {
  const [confirming, setConfirming] = useState(false);
  const active = isActiveStatus(turno.status);
  return (
    <article aria-label="Tu turno" className="flex flex-col gap-3">
      <Plate tone="esmalte" className="flex flex-col gap-3 p-5">
        <p className="text-[16px] font-bold text-sobre-esmalte-suave">Tu turno</p>
        <p className="cifra text-[34px] leading-tight">
          {cap(formatDayShort(localDateOf(new Date(turno.start))))} · {hour(turno.start)}
        </p>
        <StatusChip status={turno.status} />
        <p className="text-sobre-esmalte-suave">
          {turno.serviceName} · <span className="cifra">{hour(turno.start)} a {hour(turno.end)}</span> ·{" "}
          <span className="cifra text-sobre-esmalte">{formatPesos(turno.priceCents)}</span>
        </p>
        {active ? <LinkConfirm turno={turno} api={api} /> : null}
        {!active ? null : turno.started ? (
          <p className="text-sobre-esmalte-suave">{LINK_MESSAGES.STARTED}</p>
        ) : confirming ? null : (
          <TurnoActions turno={turno} onChange={onChange} onCancel={() => setConfirming(true)} />
        )}
      </Plate>
      {confirming && active && !turno.started ? <CancelBox turno={turno} api={api} onBack={() => setConfirming(false)} /> : null}
    </article>
  );
}

/** Spec 007: confirmar desde el enlace; la página se actualiza con lo que devuelve el servidor (LinkClient). */
function LinkConfirm({ turno, api }: { turno: LinkTurno; api: LinkApi }) {
  const [pending, run] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const confirm = () =>
    run(async () => {
      setError(null);
      const r = await api.confirm();
      if (!r.ok) setError(linkError(r.error));
    });
  return <ConfirmBox confirm={turno.confirm} lateSent={turno.lateConfirmed} pending={pending} onConfirm={confirm} error={error} />;
}

/** El servidor manda la foto de la agenda siempre que `canReschedule` (actions.ts). */
function TurnoActions({ turno, onChange, onCancel }: { turno: LinkTurno; onChange: () => void; onCancel: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
      {turno.canReschedule ? (
        <button type="button" onClick={onChange} className={changeActionClass(hasConfirmAction(turno.confirm, turno.lateConfirmed))}>
          <CalendarClock aria-hidden size={20} strokeWidth={2.5} /> Cambiar horario
        </button>
      ) : (
        <p className="text-[15px] text-sobre-esmalte-suave">{LINK_MESSAGES.RESCHEDULE_LIMIT}</p>
      )}
      <button type="button" onClick={onCancel} className={TEXT_ACTION}>
        Cancelar turno
      </button>
    </div>
  );
}

/** RF-12 (RF-14 y RF-15 de la 004): se pregunta antes; con menos de 4 h, avisa que queda como tarde. */
function CancelBox({ turno, api, onBack }: { turno: LinkTurno; api: LinkApi; onBack: () => void }) {
  const [lateAsked, setLateAsked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const late = lateAsked || turno.changeIsLate;

  function cancel() {
    run(async () => {
      const r = await api.cancel(late);
      if (r.ok) return;
      if (r.confirmLate) return setLateAsked(true);
      setError(linkError(r.error));
    });
  }

  return (
    <>
      {error ? <FormAlert title="No se pudo">{error}</FormAlert> : null}
      <div role="alert" className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-alerta-fondo p-4 shadow-[inset_0_0_0_2px_var(--alerta)]">
        <p className="inline-flex items-start gap-2 font-bold">
          <TriangleAlert aria-hidden size={20} strokeWidth={2.5} className="mt-0.5 shrink-0 text-alerta" />
          {late
            ? `Faltan menos de ${LATE_HOURS} horas: va a quedar registrado como cancelación tarde. ¿Cancelás igual?`
            : "¿Cancelás el turno? El horario queda libre para otra persona."}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="esmalte" disabled={pending} onClick={cancel}>
            {pending ? "Cancelando…" : "Sí, cancelar"}
          </Button>
          <Button variant="secundario" disabled={pending} onClick={onBack}>
            No, mantenerlo
          </Button>
        </div>
      </div>
    </>
  );
}

/** La hora del servidor, avanzando en el dispositivo (como Reservar). */
function useServerNow(serverNow: number): Date {
  const [nowMs, setNowMs] = useState(serverNow);
  useEffect(() => {
    const now = serverClock(serverNow);
    const id = setInterval(() => setNowMs(now().getTime()), TICK_MS);
    return () => clearInterval(id);
  }, [serverNow]);
  return useMemo(() => new Date(nowMs), [nowMs]);
}

/**
 * RF-12: cambiar el horario con el mismo selector que Reservar (calcula en el dispositivo con la foto de la
 * agenda; el lugar propio cuenta como libre, sin ofrecer el horario actual). El servidor vuelve a verificar todo al
 * guardar.
 */
function Reschedule({ turno, snapshot, api, onClose }: { turno: LinkTurno; snapshot: ScheduleSnapshot; api: LinkApi; onClose: () => void }) {
  const now = useServerNow(snapshot.serverNow);
  const [selection, setSelection] = useState<{ day: LocalDate | null; weekOf: LocalDate | null }>({ day: localDateOf(new Date(turno.start)), weekOf: null });
  const [selected, setSelected] = useState<number | null>(null);
  const service: Service = {
    id: "",
    slug: "",
    name: turno.serviceName,
    description: "",
    durationMinutes: Math.round((turno.end - turno.start) / 60_000),
    priceCents: turno.priceCents,
    countsForBenefits: false,
    position: 0,
  };
  const availability = useMemo(
    () => computeAvailability(rescheduleInput(snapshot, turno, service.durationMinutes, now), selection, snapshot.contactWhatsapp),
    [snapshot, turno, service.durationMinutes, now, selection],
  );

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-2">
        <h1 className="text-[28px] font-bold leading-tight">Elegí el horario nuevo</h1>
        <p className="text-tinta-suave">
          Hoy: {when(turno.start).toLowerCase()}.{" "}
          <button type="button" onClick={onClose} className="min-h-[52px] font-bold text-tinta underline decoration-2 underline-offset-4">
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
          onStart: (start) => setSelected(start.getTime()),
        }}
      />
      <RescheduleSummary turno={turno} start={selected} api={api} onTaken={() => setSelected(null)} />
    </div>
  );
}

/** Lo elegido, siempre a la vista, con el botón (la acción principal de esta pantalla). */
function RescheduleSummary({ turno, start, api, onTaken }: { turno: LinkTurno; start: number | null; api: LinkApi; onTaken: () => void }) {
  const [lateAsked, setLateAsked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const late = lateAsked || turno.changeIsLate;
  // Otro horario: el error del anterior ya no vale (si el horario se ocupó, se deselecciona y el aviso queda).
  const [shownFor, setShownFor] = useState(start);
  if (shownFor !== start) {
    setShownFor(start);
    if (start !== null) setError(null);
  }

  function submit() {
    if (start === null) return;
    run(async () => {
      const r = await api.reschedule(start, late);
      if (r.ok) return;
      if (r.confirmLate) return setLateAsked(true);
      setError(linkError(r.error));
      if (r.error === "SLOT_TAKEN") onTaken();
    });
  }

  return (
    <aside
      aria-label="El cambio"
      className="sticky bottom-0 z-10 -mx-4 flex flex-col gap-3 border-t-2 border-linea bg-chapa px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom))] shadow-[0_-10px_20px_-16px_rgb(14_23_41/0.5)]"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0">
          <span className="font-bold">{turno.serviceName}</span>
          {" · "}
          {start === null ? (
            <span className="font-bold">elegí un horario</span>
          ) : (
            <span className="cifra font-bold">
              {when(start)} a {hour(start + (turno.end - turno.start))}
            </span>
          )}
        </p>
        <p className="cifra shrink-0 text-[20px]">{formatPesos(turno.priceCents)}</p>
      </div>
      {late && start !== null ? (
        <p role="alert" className="inline-flex items-start gap-2 rounded-[var(--radius-control)] bg-alerta-fondo p-3 font-bold shadow-[inset_0_0_0_2px_var(--alerta)]">
          <TriangleAlert aria-hidden size={20} strokeWidth={2.5} className="mt-0.5 shrink-0 text-alerta" />
          Faltan menos de {LATE_HOURS} horas: el cambio va a quedar registrado como reprogramación tarde.
        </p>
      ) : null}
      {error ? <FormAlert title="No se pudo">{error}</FormAlert> : null}
      <Button variant="principal" disabled={start === null || pending} onClick={submit} className="w-full">
        {pending ? "Guardando…" : late ? "Cambiar igual" : "Cambiar horario"}
      </Button>
    </aside>
  );
}
