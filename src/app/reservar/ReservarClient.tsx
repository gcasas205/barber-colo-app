"use client";

import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { APPOINTMENT_POLICY, changeTiming } from "@/modules/appointments";
import type { BenefitsSnapshot, Service } from "@/modules/pricing";
import { computeAvailability, snapshotInput, type ScheduleSnapshot } from "@/modules/schedule";
import { formatPesos, localDateOf, serverClock, type LocalDate } from "@/shared/kernel";
import { Button } from "@/ui/Button";
import { cx } from "@/ui/cx";
import { Field, TextInput } from "@/ui/Field";
import { PHONE_EXAMPLE } from "@/ui/phone-example";
import { PriceBreakdown } from "@/ui/PriceBreakdown";
import { Segmented } from "@/ui/Segmented";
import { confirmNote, reservarEstimate, type ReservarEstimate } from "../_beneficios/estimate";
import { BookingView } from "../_reservar/BookingView";
import { ApprovalNotice, BlockedNotice, type BookingEligibilityView } from "../_reservar/ConductNotice";
import { rescheduleInput } from "../_reservar/reschedule-input";
import { hour, turnosError, when } from "../_reservar/turno-text";
import { FieldError, FormAlert } from "../_sesion/FormBits";
import { GuardedAlert } from "../_sesion/GuardedAlert";
import { errorText } from "../_sesion/messages";
import { useGuardedAction } from "../_sesion/useGuardedAction";
import { bookAction, rescheduleAction, type TurnoResult } from "../turnos/actions";
import type { TurnoView } from "../turnos/turno-view";

const TICK_MS = 30_000;

/** Una persona de la cuenta para la que se puede reservar (spec 004b): el cliente y sus personas a cargo. */
export type Member = { customerId: string; name: string; isSelf: boolean; eligibility?: BookingEligibilityView | null };
export type ContactNeeds = { needed: boolean; name: string; phone: string };

/**
 * Spec 004c, RF-9 a RF-13: Reservar (o cambiar el horario de un turno). Como la página de horarios de la 001,
 * calcula en el dispositivo con la foto de la agenda; reservar y reprogramar van al servidor, que decide con su
 * propia hora. El resumen queda fijo abajo (celular) o en una columna (computadora). Al terminar, vuelve a Inicio.
 */
export function ReservarClient({
  services,
  snapshot,
  members,
  turnos,
  turno,
  contact,
  benefits = null,
}: {
  services: Service[];
  snapshot: ScheduleSnapshot;
  members: Member[];
  /** Los turnos futuros de la cuenta (quién ya tiene uno). */
  turnos: TurnoView[];
  /** Con un turno: cambiar su horario (RF-13). */
  turno: TurnoView | null;
  contact: ContactNeeds;
  /** Spec 009, RF-24: la foto de beneficios de la cuenta (null: sin estimado, solo el precio). */
  benefits?: BenefitsSnapshot | null;
}) {
  const [nowMs, setNowMs] = useState(snapshot.serverNow);
  useEffect(() => {
    const now = serverClock(snapshot.serverNow);
    const id = setInterval(() => setNowMs(now().getTime()), TICK_MS);
    return () => clearInterval(id);
  }, [snapshot.serverNow]);
  const now = useMemo(() => new Date(nowMs), [nowMs]);

  const rescheduling = !!turno;
  const busy = useMemo(() => new Map(turnos.map((t) => [t.customerId, t])), [turnos]);
  const [forId, setForId] = useState(() => members.find((m) => !busy.has(m.customerId))?.customerId ?? null);
  const forMember = members.find((m) => m.customerId === forId) ?? null;
  const [serviceId, setServiceId] = useState(turno?.serviceId ?? services[0]?.id ?? "");
  const [selection, setSelection] = useState<{ day: LocalDate | null; weekOf: LocalDate | null }>({
    day: turno ? localDateOf(new Date(turno.start)) : null,
    weekOf: null,
  });
  const [selected, setSelected] = useState<number | null>(null);

  // Al reprogramar, el lugar propio cuenta como libre (caso 6 de la 004), sin ofrecer el horario actual, y el
  // servicio no cambia.
  const service: Service = turno
    ? (services.find((s) => s.id === turno.serviceId) ?? {
        id: turno.serviceId,
        slug: "",
        name: turno.serviceName,
        description: "",
        durationMinutes: Math.round((turno.end - turno.start) / 60_000),
        priceCents: turno.priceCents,
        countsForBenefits: false,
        position: 0,
      })
    : (services.find((s) => s.id === serviceId) ?? services[0]!);
  // Spec 008 (RF-11, RF-16): quien requiere aprobación (o mueve una reserva Por aprobar) ve horarios desde ahora +
  // la anticipación de aprobación; el servidor lo vuelve a validar.
  const conduct = members.find((m) => m.customerId === (turno ? turno.customerId : forId))?.eligibility ?? null;
  const approval = conduct?.eligibility === "requires_approval" || turno?.status === "pending_approval";
  const minNotice = approval && conduct ? conduct.minNoticeMinutes : null;
  const availability = useMemo(() => {
    const input = turno
      ? rescheduleInput(snapshot, turno, service.durationMinutes, now)
      : snapshotInput(snapshot, service.durationMinutes, now);
    const withNotice =
      minNotice === null
        ? input
        : { ...input, config: { ...input.config, minNoticeMinutes: Math.max(input.config.minNoticeMinutes, minNotice) } };
    return computeAvailability(withNotice, selection, snapshot.contactWhatsapp);
  }, [snapshot, turno, service.durationMinutes, now, selection, minNotice]);

  // RF-14: nadie de la cuenta puede reservar.
  if (!rescheduling && !forMember) {
    return (
      <section aria-labelledby="titulo-reservar" className="flex flex-col items-start gap-4">
        <h1 id="titulo-reservar" className="text-[28px] font-bold leading-tight">
          Reservá tu turno
        </h1>
        <p className="text-[17px]">
          {members.length > 1
            ? "Todos en tu cuenta ya tienen un turno. Para sacar otro, primero cancelá uno."
            : "Ya tenés un turno reservado. Para sacar otro, primero cancelá el que tenés."}
        </p>
        <Link href="/turnos" className="font-bold underline decoration-2 underline-offset-4">
          Ver mis turnos
        </Link>
      </section>
    );
  }

  const who = turno ? (turno.isSelf ? null : turno.customerName) : forMember && !forMember.isSelf ? forMember.name : null;
  // Spec 009, RF-24, caso 40: apenas hay persona, servicio y día (sin horario); al reprogramar, con el precio congelado del turno.
  const estimate = reservarEstimate(benefits, {
    customerId: turno ? turno.customerId : (forMember?.customerId ?? ""),
    countsForBenefits: turno ? turno.countsForBenefits : service.countsForBenefits,
    basePriceCents: turno ? turno.priceCents : service.priceCents,
    day: selection.day,
  });
  return (
    <div className="grid gap-7 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-10">
      <section aria-labelledby="titulo-reservar" className="flex min-w-0 flex-col gap-7">
        <div className="flex flex-col gap-2">
          <h1 id="titulo-reservar" className="text-[28px] font-bold leading-tight">
            {rescheduling ? (who ? `Elegí el horario nuevo de ${who}` : "Elegí el horario nuevo") : "Reservá tu turno"}
          </h1>
          {rescheduling ? (
            <p className="text-tinta-suave">
              Hoy: {when(turno.start).toLowerCase()}.{" "}
              <Link href="/turnos" className="font-bold text-tinta underline decoration-2 underline-offset-4">
                Dejarlo como está
              </Link>
            </p>
          ) : null}
        </div>
        {!rescheduling && members.length > 1 ? (
          <section aria-labelledby="titulo-para-quien" className="flex flex-col gap-3">
            <h2 id="titulo-para-quien" className="text-[20px] font-bold">
              ¿Para quién es?
            </h2>
            <Segmented
              label="¿Para quién es?"
              value={forId}
              onChange={(id) => (setForId(id), setSelected(null))}
              options={members.map((m) => {
                const t = busy.get(m.customerId);
                return {
                  value: m.customerId,
                  label: m.isSelf ? "Para mí" : `Para ${m.name}`,
                  disabled: !!t,
                  hint: t ? `Ya tiene turno: ${when(t.start).toLowerCase()}` : undefined,
                };
              })}
            />
          </section>
        ) : null}
        {conduct?.eligibility === "blocked" && !rescheduling ? (
          <BlockedNotice name={who} whatsapp={snapshot.contactWhatsapp || null} />
        ) : (
          <>
            {approval && conduct ? <ApprovalNotice name={who} e={conduct} /> : null}
            <BookingView
              services={services}
              service={service}
              availability={availability}
              today={localDateOf(now)}
              notices={snapshot.notices}
              selectedStart={selected}
              serviceLocked={rescheduling}
              actions={{
                onService: (id) => (setServiceId(id), setSelected(null)),
                onDay: (day) => (setSelection({ day, weekOf: null }), setSelected(null)),
                onWeek: (weekOf) => (setSelection({ day: null, weekOf }), setSelected(null)),
                onStart: (start) => setSelected(start.getTime()),
              }}
            />
          </>
        )}
      </section>
      {conduct?.eligibility === "blocked" && !rescheduling ? null : (
        <Summary
          key={`${forId}-${service.id}`}
          service={service}
          start={selected}
          turno={turno}
          forMember={forMember && !forMember.isSelf ? forMember : null}
          forName={who}
          estimate={estimate}
          now={now}
          contact={rescheduling ? { needed: false, name: "", phone: "" } : contact}
          onTaken={() => setSelected(null)}
        />
      )}
    </div>
  );
}

/** RF-10, RF-11: lo que se está por reservar, siempre a la vista, con el botón. */
export function Summary({
  service,
  start,
  turno,
  forMember,
  forName,
  estimate,
  now,
  contact,
  onTaken,
}: {
  service: Service;
  start: number | null;
  turno: TurnoView | null;
  forMember: Member | null;
  /** De quién es el turno si no es del propio cliente (el estimado y su aviso hablan de esa persona). */
  forName: string | null;
  /** Spec 009, RF-24: el descuento estimado del día elegido, o el aviso de que el servicio no suma. */
  estimate: ReservarEstimate;
  now: Date;
  contact: ContactNeeds;
  onTaken: () => void;
}) {
  const [name, setName] = useState(contact.name);
  const [phone, setPhone] = useState(contact.phone);
  const [askContact, setAskContact] = useState(false);
  const [result, setResult] = useState<TurnoResult | null>(null);
  const [lateAsked, setLateAsked] = useState(false);
  const { pending, error, run, clearError } = useGuardedAction();
  const nameRef = useRef<HTMLInputElement>(null);
  // Otro horario: lo que dijo el servidor del anterior ya no vale (los datos cargados se conservan).
  const [shownFor, setShownFor] = useState(start);
  if (shownFor !== start) {
    setShownFor(start);
    setResult(null);
    setLateAsked(false);
    clearError();
  }
  const late = !!turno && (lateAsked || changeTiming({ start: new Date(turno.start), bookedAt: new Date(turno.bookedAt) }, now) === "late");
  const fields = result && !result.ok ? (result.fields ?? {}) : {};
  const formError =
    result && !result.ok && result.error !== "CONTACT" && result.error !== "CONFIRM_LATE"
      ? result.error === "HAS_UPCOMING" && forMember
        ? `${forMember.name} ya tiene un turno reservado. Para sacarle otro, primero cancelá el que tiene.`
        : turnosError(result.error)
      : null;
  const showContact = contact.needed && (askContact || !!result);
  const price = turno ? turno.priceCents : service.priceCents;
  const forWho = turno ? (turno.isSelf ? "para vos" : `para ${turno.customerName}`) : forMember ? `para ${forMember.name}` : "para vos";

  useEffect(() => {
    if (askContact) nameRef.current?.focus();
  }, [askContact]);

  function submit() {
    if (start === null) return;
    if (contact.needed && !askContact && !turno) return setAskContact(true); // RF-11: primero, los datos
    run(async (call) => {
      // Si se corta la red, se queda acá con todo lo escrito y se avisa que se mire si quedó reservado antes de repetir.
      const r = await call(() =>
        turno ? rescheduleAction(turno.id, start, late) : bookAction({ serviceId: service.id, start, name, phone, forCustomerId: forMember?.customerId }),
      );
      // RF-12, RF-13: si sale bien, la acción lleva a Inicio (que arma el mensaje con sus propios datos).
      setResult(r);
      if (r.ok) return;
      if (r.confirmLate) setLateAsked(true);
      if (r.error === "SLOT_TAKEN") onTaken();
    });
  }

  return (
    <aside
      aria-labelledby="titulo-tu-reserva"
      className={cx(
        // Arriba de la barra inferior: su alto real es `--alto-barra` (64 px + área segura con piso de 20 px), no 64 px.
        "sticky bottom-[var(--alto-barra)] z-10 -mx-4 flex flex-col gap-3 border-t-2 border-linea bg-chapa px-4 py-3 shadow-[0_-10px_20px_-16px_rgb(14_23_41/0.5)]",
        "lg:top-32 lg:bottom-auto lg:mx-0 lg:rounded-[var(--radius-chapa)] lg:border-0 lg:p-5 lg:shadow-[var(--shadow-chapa-clara)]",
      )}
    >
      <h2 id="titulo-tu-reserva" className="sr-only lg:not-sr-only lg:text-[20px] lg:font-bold">
        {turno ? "El cambio" : "Tu reserva"}
      </h2>
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0">
          <span className="font-bold">{service.name}</span>
          {" · "}
          {start === null ? (
            <span className="font-bold">elegí un horario</span>
          ) : (
            <span className="cifra font-bold">
              {when(start)} a {hour(start + service.durationMinutes * 60_000)}
            </span>
          )}
          <span className="whitespace-nowrap text-tinta-suave"> · {forWho}</span>
        </p>
        <p className="cifra shrink-0 text-[20px]">{formatPesos(price)}</p>
      </div>
      <EstimateNote estimate={estimate} serviceName={service.name} forName={forName} />
      {showContact ? (
        <div className="flex flex-col gap-2 border-t-2 border-linea pt-3">
          <p>Para reservar necesitamos tu nombre y tu celular. Es una sola vez.</p>
          <Field label="Tu nombre">
            <TextInput
              ref={nameRef}
              autoComplete="given-name"
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={!!fields.name}
              aria-describedby="error-nombre"
            />
          </Field>
          <FieldError id="error-nombre">{errorText(fields.name)}</FieldError>
          <Field label="Tu celular" hint={`Con código de área, por ejemplo ${PHONE_EXAMPLE}`}>
            <TextInput
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              maxLength={30}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              aria-invalid={!!fields.phone}
              aria-describedby="error-celular"
            />
          </Field>
          <FieldError id="error-celular">{errorText(fields.phone)}</FieldError>
        </div>
      ) : null}
      {late && start !== null ? (
        <p
          role="alert"
          className="inline-flex items-start gap-2 rounded-[var(--radius-control)] bg-alerta-fondo p-3 font-bold shadow-[inset_0_0_0_2px_var(--alerta)]"
        >
          <TriangleAlert aria-hidden size={20} strokeWidth={2.5} className="mt-0.5 shrink-0 text-alerta" />
          Faltan menos de {APPOINTMENT_POLICY.lateThresholdMinutes / 60} horas: el cambio va a quedar registrado como reprogramación tarde.
        </p>
      ) : null}
      {formError ? <FormAlert title="No se pudo">{formError}</FormAlert> : null}
      <GuardedAlert error={error} />
      <Button variant="principal" disabled={start === null || pending} onClick={submit} className="w-full">
        {pending ? "Guardando…" : turno ? (late ? "Cambiar igual" : "Cambiar horario") : "Reservar"}
      </Button>
      <p className="hidden text-[14px] text-tinta-suave lg:block">
        Podés cancelar o cambiar el horario sin problema hasta {APPOINTMENT_POLICY.lateThresholdMinutes / 60} horas antes.
      </p>
    </aside>
  );
}

/**
 * Spec 009, RF-24: el descuento estimado debajo del precio, con `PriceBreakdown` (plegado: total, porcentaje y «Estimado»; el
 * detalle, a un toque). Es lo que **se estima**, no lo que se cobra: lo definitivo se calcula cuando Colo marca el turno (S-20).
 * Se anuncia al aparecer (`aria-live`) y sin contenido no ocupa lugar en la barra fija.
 */
function EstimateNote({ estimate, serviceName, forName }: { estimate: ReservarEstimate; serviceName: string; forName: string | null }) {
  return (
    <div aria-live="polite" className="flex flex-col gap-2 empty:hidden">
      {estimate?.kind === "discount" ? (
        <>
          <PriceBreakdown
            title="Total"
            estimated
            baseCents={estimate.estimate.baseCents}
            discounts={estimate.estimate.lines}
            finalCents={estimate.estimate.finalCents}
            totalPercent={estimate.estimate.totalPercent}
          />
          <p className="text-[15px] text-tinta-suave">El descuento se confirma cuando {confirmNote(forName)}.</p>
        </>
      ) : null}
      {estimate?.kind === "not_counted" ? (
        <p className="text-[15px] text-tinta-suave">
          {serviceName} no suma para {forName ? `los beneficios de ${forName}` : "tus beneficios"} ni tiene descuento.
        </p>
      ) : null}
    </div>
  );
}
