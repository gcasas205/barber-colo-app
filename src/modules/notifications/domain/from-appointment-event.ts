import { appointmentUrl, type NoticeKind, type NotifyInput, type Recipient } from "./notice";

/** Un evento de turno (`appointment_events`) con lo que hace falta para avisar (lo arma `src/server/`). */
export type AppointmentFact = {
  eventId: string;
  appointmentId: string;
  customerId: string;
  /** Persona del turno. */
  personName: string;
  /** Titular, si el cambio lo hizo él para una persona a cargo (RF-32); null si no. */
  holderName: string | null;
  serviceName: string;
  priceCents: number;
  /** Solo "booked", "cancelled" y "rescheduled" avisan acá; los de la 007 y la 008 dan []. */
  kind: "booked" | "cancelled" | "rescheduled" | (string & {});
  /** "system": el reloj (spec 007); sus eventos no avisan acá. */
  actor: "customer" | "barber" | "system";
  from: { start: Date } | null;
  to: { start: Date } | null;
  late: boolean;
  reason: string | null;
  /** Spec 008 (caso 25): estado del turno; una reserva Por aprobar avisa a Colo con su propio aviso. */
  status?: string;
};

type Draft = Omit<NotifyInput, "recipient" | "appointmentId" | "dedupeKey" | "kind"> & { kind: NoticeKind };

function build(f: AppointmentFact, recipient: Recipient, draft: Draft): NotifyInput[] {
  return [
    {
      recipient,
      ...draft,
      appointmentId: f.appointmentId,
      dedupeKey: `${draft.kind}:${f.appointmentId}:${f.eventId}`,
    },
  ];
}

const BARBER: Recipient = { to: "barber" };
const customerOf = (f: AppointmentFact): Recipient => ({ to: "customer", customerId: f.customerId, appointmentId: f.appointmentId });
const who = (f: AppointmentFact) => ({ personName: f.personName, holderName: f.holderName, serviceName: f.serviceName });

function booked(f: AppointmentFact): NotifyInput[] {
  const start = f.to?.start;
  if (!start || f.status === "pending_approval") return [];
  if (f.actor === "customer") {
    const data = { ...who(f), start };
    return build(f, BARBER, { kind: "appointment_booked", data, url: appointmentUrl("barber", start) });
  }
  const data = { serviceName: f.serviceName, start, priceCents: f.priceCents };
  return build(f, customerOf(f), { kind: "appointment_booked_by_barber", data, actions: ["cancel"], url: "/turnos" });
}

function cancelled(f: AppointmentFact): NotifyInput[] {
  const start = f.from?.start;
  if (!start) return [];
  if (f.actor === "customer") {
    const data = { ...who(f), start, late: f.late };
    return build(f, BARBER, { kind: "appointment_cancelled", data, url: appointmentUrl("barber", start) });
  }
  // RF-28: el cliente va a reservar otro horario.
  return build(f, customerOf(f), { kind: "appointment_cancelled", data: { start, reason: f.reason }, url: "/reservar" });
}

function rescheduled(f: AppointmentFact): NotifyInput[] {
  const fromStart = f.from?.start;
  const toStart = f.to?.start;
  if (!fromStart || !toStart) return [];
  if (f.actor === "customer") {
    const data = { ...who(f), fromStart, toStart, late: f.late };
    return build(f, BARBER, { kind: "appointment_rescheduled", data, url: appointmentUrl("barber", toStart) });
  }
  const data = { fromStart, toStart, reason: f.reason };
  return build(f, customerOf(f), { kind: "appointment_rescheduled", data, actions: ["cancel"], url: "/turnos" });
}

/**
 * Qué aviso genera un evento de turno (RF-25 a RF-30): 0 o 1. Lo del cliente va a Colo y lo de Colo al cliente,
 * así nadie recibe aviso de su propio cambio (RF-35). A quién le llega del lado del cliente (titular, invitado del
 * turno o nadie, RF-32 a RF-34) lo resuelve `notify`.
 */
export function noticesForAppointmentEvent(f: AppointmentFact): NotifyInput[] {
  if (f.kind === "booked") return booked(f);
  if (f.kind === "cancelled") return cancelled(f);
  if (f.kind === "rescheduled") return rescheduled(f);
  return [];
}
