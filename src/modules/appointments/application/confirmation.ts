import type { Actor } from "@/modules/identity";
import { err, localDateOf, ok, type Result } from "@/shared/kernel";
import { barberNudge, canDecideUnconfirmed, confirmCheck, dueAction, type Nudge } from "../domain/deadlines";
import { firstName } from "../domain/link";
import { whatsappNudgeText } from "../domain/whatsapp-nudge";
import { ownActive, viewerOf } from "./access";
import type { Appointment, AppointmentsDeps, AppointmentsTx, LinkIssuer } from "./ports";

// Spec 007 (plan §4): confirmar, mantener, liberar y el WhatsApp de Colo. Los textos de los avisos los arma la
// 006 (`renderNotice`): acá solo se pasan datos.

const NOT_ALLOWED = err("NOT_ALLOWED" as const);
const NOT_FOUND = err("NOT_FOUND" as const);
const started = (a: Appointment, now: Date) => now.getTime() >= a.start.getTime();
const agendaUrl = (start: Date) => `/colo?dia=${localDateOf(start)}`;

/** Lo que Colo lee de un turno: quién es, de quién depende (persona a cargo), servicio y hora (RF-32). */
async function barberData(tx: AppointmentsTx, a: Appointment) {
  const contact = await tx.contactFor(a.customerId);
  return { personName: a.customerName, holderName: contact?.holderName ?? null, serviceName: a.serviceName, start: a.start };
}

/** Avisos a Colo con Mantener y Liberar mientras el turno no empezó; después, sin acciones (RF-19). */
const decisionActions = (a: Appointment, now: Date) => (started(a, now) ? [] : (["keep", "release"] as const).slice());

/** RF-16: vence la ventana sin respuesta. Lo usan el reloj y la confirmación que llega tarde (caso 6). */
export async function expireCore(tx: AppointmentsTx, a: Appointment, now: Date): Promise<boolean> {
  if (!(await tx.setStatusIf(a.id, "reserved", "unconfirmed"))) return false;
  await tx.addEvent({ appointmentId: a.id, at: now, actor: "system", actorUserId: null, kind: "expired", from: null, to: null, late: false, reason: null });
  await tx.notify(
    {
      recipient: { to: "barber" },
      kind: "appointment_unconfirmed",
      data: await barberData(tx, a),
      appointmentId: a.id,
      actions: decisionActions(a, now),
      url: agendaUrl(a.start),
      expiresAt: a.start,
      urgent: true,
      dedupeKey: `appointment_unconfirmed:${a.id}:${a.confirmationRequestedAt?.getTime() ?? a.slotSetAt.getTime()}`,
    },
    now,
  );
  return true;
}

/** `changed`: si este pedido cambió algo (false: ya estaba confirmado, o "Voy igual" repetido). */
export type ConfirmResult = { status: "confirmed" | "unconfirmed"; start: Date; forName: string | null; changed: boolean };
export type ConfirmError = "TOO_EARLY" | "STARTED" | "NOT_FOUND" | "CHANGED" | "LATE";
/** `acceptLate: false`: desde la notificación, tarde no se registra (se abre la app, donde está "Voy igual"). */
export type ConfirmOptions = { acceptLate: boolean };

/**
 * RF-11 a RF-15 (plan §4): confirmar con la fila bloqueada. Si la ventana ya venció y el reloj no lo procesó, la
 * vence primero (caso 6). Tarde: queda SinConfirmar y Colo recibe un solo aviso de "Voy igual" (caso 15).
 */
export async function confirmCore(
  tx: AppointmentsTx,
  a: Appointment,
  actorUserId: string | null,
  forName: string | null,
  now: Date,
  opts: ConfirmOptions = { acceptLate: true },
): Promise<Result<ConfirmResult, ConfirmError>> {
  const expired = dueAction(a, await tx.noticeSettings(), now) === "expire";
  if (!opts.acceptLate && (expired || confirmCheck(a, now) === "LATE")) return err("LATE");
  let current = a;
  if (expired && (await expireCore(tx, a, now))) current = { ...a, status: "unconfirmed" };
  const done = (status: ConfirmResult["status"], changed: boolean) => ok({ status, start: a.start, forName, changed });
  switch (confirmCheck(current, now)) {
    case "OK":
      if (!(await tx.setStatusIf(a.id, "reserved", "confirmed"))) return err("CHANGED");
      await tx.addEvent({ appointmentId: a.id, at: now, actor: "customer", actorUserId, kind: "confirmed", from: null, to: null, late: false, reason: null });
      await tx.notify(
        {
          recipient: { to: "barber" },
          kind: "appointment_confirmed",
          data: await barberData(tx, a),
          appointmentId: a.id,
          url: agendaUrl(a.start),
          dedupeKey: `appointment_confirmed:${a.id}:${a.slotSetAt.getTime()}`,
        },
        now,
      );
      return done("confirmed", true);
    case "ALREADY_CONFIRMED":
      return done("confirmed", false);
    case "LATE":
      return done("unconfirmed", await lateConfirmation(tx, current, actorUserId, now));
    case "TOO_EARLY":
      return err("TOO_EARLY");
    case "STARTED":
      return err("STARTED");
    default:
      return NOT_FOUND;
  }
}

/** RF-13: "Voy igual". No cambia el estado; Colo decide (D7-05). Una sola vez por horario (caso 15). */
async function lateConfirmation(tx: AppointmentsTx, a: Appointment, actorUserId: string | null, now: Date): Promise<boolean> {
  if (!(await tx.markLateConfirmed(a.id, now))) return false;
  await tx.addEvent({ appointmentId: a.id, at: now, actor: "customer", actorUserId, kind: "late_confirmation", from: null, to: null, late: false, reason: null });
  await tx.notify(
    {
      recipient: { to: "barber" },
      kind: "late_confirmation",
      data: await barberData(tx, a),
      appointmentId: a.id,
      actions: decisionActions(a, now),
      url: agendaUrl(a.start),
      expiresAt: a.start,
      urgent: true,
      dedupeKey: `late_confirmation:${a.id}:${now.getTime()}`,
    },
    now,
  );
  return true;
}

/**
 * RF-11 (app y notificación): el titular (o el invitado desde su dispositivo) confirma un turno de su cuenta. No
 * exige el perfil completo: solo mira sus turnos.
 */
export async function confirmAppointment(
  deps: AppointmentsDeps,
  actor: Actor,
  id: string,
  now: Date,
  opts: ConfirmOptions = { acceptLate: true },
): Promise<Result<ConfirmResult, ConfirmError | "NOT_ALLOWED">> {
  const who = viewerOf(actor);
  if (!who) return NOT_ALLOWED;
  return deps.transaction(async (tx) => {
    const a = await ownActive(tx, who, id);
    if (!a) return NOT_FOUND;
    return confirmCore(tx, a, who.userId, a.customerId === who.customerId ? null : firstName(a.customerName), now, opts);
  });
}

type DecideError = "NOT_ALLOWED" | "NOT_FOUND" | "NOT_UNCONFIRMED" | "STARTED";

/** Colo decide sobre un SinConfirmar que no empezó (RF-17 a RF-19). */
async function decide(
  deps: AppointmentsDeps,
  actor: Actor,
  id: string,
  now: Date,
  apply: (tx: AppointmentsTx, a: Appointment, userId: string) => Promise<boolean>,
): Promise<Result<Appointment, DecideError>> {
  if (actor.kind !== "barber") return NOT_ALLOWED;
  return deps.transaction(async (tx) => {
    const a = await tx.get(id);
    if (!a) return NOT_FOUND;
    const can = canDecideUnconfirmed(a, now);
    if (!can.ok) return can;
    if (!(await apply(tx, a, actor.userId))) return err("NOT_UNCONFIRMED" as const);
    return ok(a);
  });
}

/** RF-17: Mantener. Pasa a Confirmado; al cliente no le cambia nada y no se le avisa (D7-15). */
export async function keepAppointment(deps: AppointmentsDeps, actor: Actor, id: string, now: Date): Promise<Result<{ personName: string; start: Date }, DecideError>> {
  const r = await decide(deps, actor, id, now, async (tx, a, userId) => {
    if (!(await tx.setStatusIf(a.id, "unconfirmed", "confirmed"))) return false;
    await tx.addEvent({ appointmentId: a.id, at: now, actor: "barber", actorUserId: userId, kind: "kept", from: null, to: null, late: false, reason: null });
    return true;
  });
  return r.ok ? ok({ personName: r.value.customerName, start: r.value.start }) : r;
}

/**
 * RF-18: Liberar (solo desde la agenda, RF-33). El horario queda libre y el cliente se entera (push y su pantalla,
 * o el enlace hasta la hora de fin: no se borra, RF-31).
 */
export async function releaseAppointment(deps: AppointmentsDeps, actor: Actor, id: string, now: Date): Promise<Result<void, DecideError>> {
  const r = await decide(deps, actor, id, now, async (tx, a, userId) => {
    if (!(await tx.setStatusIf(a.id, "unconfirmed", "released"))) return false;
    await tx.addEvent({ appointmentId: a.id, at: now, actor: "barber", actorUserId: userId, kind: "released", from: a, to: null, late: false, reason: null });
    await tx.notify(
      {
        recipient: { to: "customer", customerId: a.customerId, appointmentId: a.id },
        kind: "appointment_released",
        data: { serviceName: a.serviceName, start: a.start, priceCents: a.priceCents },
        appointmentId: a.id,
        url: "/reservar",
        dedupeKey: `appointment_released:${a.id}:${a.slotSetAt.getTime()}`,
      },
      now,
    );
    return true;
  });
  return r.ok ? ok(undefined) : r;
}

export type NudgeShare = { purpose: Exclude<Nudge, null>; phone: string; text: string };

/**
 * RF-6, RF-10 (I-13): el WhatsApp que manda Colo a un cliente sin avisos. El propósito sale del estado del turno
 * en este momento (`barberNudge`): con la ventana abierta, pedir confirmación; si no, recordar. A un cliente sin
 * cuenta le va el enlace del turno.
 */
export async function whatsappNudge(
  deps: AppointmentsDeps,
  links: LinkIssuer,
  actor: Actor,
  id: string,
  now: Date,
): Promise<Result<NudgeShare, "NOT_ALLOWED" | "NOT_FOUND" | "ENDED" | "NO_PHONE">> {
  if (actor.kind !== "barber") return NOT_ALLOWED;
  return deps.transaction(async (tx) => {
    const a = await tx.get(id);
    const contact = a ? await tx.contactFor(a.customerId) : null;
    if (!a || !contact) return NOT_FOUND;
    if (!contact.phone) return err("NO_PHONE" as const);
    const purpose = barberNudge({ ...a, reachable: false, hasPhone: true }, now);
    if (!purpose) return err("ENDED" as const);
    const nonce = contact.hasAccount ? null : await tx.linkNonce(a.id);
    const forDependent = contact.holderName !== null;
    const text = whatsappNudgeText(
      purpose,
      {
        customerName: forDependent ? contact.holderName! : contact.name,
        forName: forDependent ? contact.name : null,
        serviceName: a.serviceName,
        start: a.start,
        priceCents: a.priceCents,
        link: nonce ? links.url(a.id, nonce) : null,
      },
      now,
    );
    return ok({ purpose, phone: contact.phone, text });
  });
}
