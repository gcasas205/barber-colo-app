import { describe, expect, it } from "vitest";
import { noticesForAppointmentEvent, type AppointmentFact } from "./from-appointment-event";

const at = (hhmm: string, day = "2026-12-17") => new Date(`${day}T${hhmm}:00-03:00`);
const APPT = "a0000000-0000-4000-8000-000000000001";
const CUST = "c0000000-0000-4000-8000-000000000001";
const EV = "42";

const fact = (over: Partial<AppointmentFact>): AppointmentFact => ({
  eventId: EV,
  appointmentId: APPT,
  customerId: CUST,
  personName: "Juan Pérez",
  holderName: null,
  serviceName: "Corte",
  priceCents: 1_800_000,
  kind: "booked",
  actor: "customer",
  from: null,
  to: { start: at("23:30") },
  late: false,
  reason: null,
  ...over,
});

const toCustomer = { to: "customer", customerId: CUST, appointmentId: APPT } as const;

describe("noticesForAppointmentEvent (RF-25 a RF-30, RF-35)", () => {
  it("un cliente reserva: aviso a Colo con la agenda del día local (RF-25)", () => {
    expect(noticesForAppointmentEvent(fact({}))).toEqual([
      {
        recipient: { to: "barber" },
        kind: "appointment_booked",
        data: { personName: "Juan Pérez", holderName: null, serviceName: "Corte", start: at("23:30") },
        appointmentId: APPT,
        url: "/colo?dia=2026-12-17",
        dedupeKey: `appointment_booked:${APPT}:${EV}`,
      },
    ]);
  });

  it("el titular reserva para una persona a cargo: Colo ve a los dos (RF-32)", () => {
    const [n] = noticesForAppointmentEvent(fact({ personName: "Tomi", holderName: "Juan" }));
    expect(n?.data).toEqual({ personName: "Tomi", holderName: "Juan", serviceName: "Corte", start: at("23:30") });
  });

  it("Colo carga un turno: aviso al cliente con precio y la acción Cancelar turno (RF-30)", () => {
    expect(noticesForAppointmentEvent(fact({ actor: "barber", to: { start: at("00:00", "2026-12-18") } }))).toEqual([
      {
        recipient: toCustomer,
        kind: "appointment_booked_by_barber",
        data: { serviceName: "Corte", start: at("00:00", "2026-12-18"), priceCents: 1_800_000 },
        appointmentId: APPT,
        actions: ["cancel"],
        url: "/turnos",
        dedupeKey: `appointment_booked_by_barber:${APPT}:${EV}`,
      },
    ]);
  });

  it("un cliente cancela: aviso a Colo con el horario y si fue tarde (RF-26)", () => {
    const f = fact({ kind: "cancelled", from: { start: at("16:00", "2026-12-18") }, to: null, late: true, reason: "no puedo" });
    expect(noticesForAppointmentEvent(f)).toEqual([
      {
        recipient: { to: "barber" },
        kind: "appointment_cancelled",
        data: { personName: "Juan Pérez", holderName: null, serviceName: "Corte", start: at("16:00", "2026-12-18"), late: true },
        appointmentId: APPT,
        url: "/colo?dia=2026-12-18",
        dedupeKey: `appointment_cancelled:${APPT}:${EV}`,
      },
    ]);
  });

  it("Colo cancela: aviso al cliente con el motivo y el enlace para reservar otro horario (RF-28, caso 20)", () => {
    const f = fact({ kind: "cancelled", actor: "barber", from: { start: at("16:00") }, to: null, reason: "me surgió algo" });
    expect(noticesForAppointmentEvent(f)).toEqual([
      {
        recipient: toCustomer,
        kind: "appointment_cancelled",
        data: { start: at("16:00"), reason: "me surgió algo" },
        appointmentId: APPT,
        url: "/reservar",
        dedupeKey: `appointment_cancelled:${APPT}:${EV}`,
      },
    ]);
  });

  it("un cliente cambia el horario: aviso a Colo con el anterior, el nuevo y si fue tarde (RF-27)", () => {
    const f = fact({ kind: "rescheduled", from: { start: at("16:00") }, to: { start: at("11:00", "2026-12-19") }, late: true });
    expect(noticesForAppointmentEvent(f)).toEqual([
      {
        recipient: { to: "barber" },
        kind: "appointment_rescheduled",
        data: {
          personName: "Juan Pérez",
          holderName: null,
          serviceName: "Corte",
          fromStart: at("16:00"),
          toStart: at("11:00", "2026-12-19"),
          late: true,
        },
        appointmentId: APPT,
        url: "/colo?dia=2026-12-19",
        dedupeKey: `appointment_rescheduled:${APPT}:${EV}`,
      },
    ]);
  });

  it("Colo cambia el horario: aviso al cliente con el nuevo, el motivo y Cancelar turno (RF-29)", () => {
    const f = fact({ kind: "rescheduled", actor: "barber", from: { start: at("16:00") }, to: { start: at("11:00", "2026-12-18") }, reason: "x" });
    expect(noticesForAppointmentEvent(f)).toEqual([
      {
        recipient: toCustomer,
        kind: "appointment_rescheduled",
        data: { fromStart: at("16:00"), toStart: at("11:00", "2026-12-18"), reason: "x" },
        appointmentId: APPT,
        actions: ["cancel"],
        url: "/turnos",
        dedupeKey: `appointment_rescheduled:${APPT}:${EV}`,
      },
    ]);
  });

  it("nadie recibe su propio cambio (RF-35): lo del cliente va a Colo y lo de Colo al cliente", () => {
    const cases: Partial<AppointmentFact>[] = [
      {},
      { kind: "cancelled", from: { start: at("16:00") }, to: null },
      { kind: "rescheduled", from: { start: at("16:00") }, to: { start: at("17:00") } },
    ];
    for (const c of cases) {
      expect(noticesForAppointmentEvent(fact({ ...c, actor: "customer" })).map((n) => n.recipient.to)).toEqual(["barber"]);
      expect(noticesForAppointmentEvent(fact({ ...c, actor: "barber" })).map((n) => n.recipient.to)).toEqual(["customer"]);
    }
  });

  it("la clave de cada aviso sale del hecho: el mismo evento da la misma clave y otro evento otra (RF-23)", () => {
    expect(noticesForAppointmentEvent(fact({}))[0]?.dedupeKey).toBe(noticesForAppointmentEvent(fact({}))[0]?.dedupeKey);
    expect(noticesForAppointmentEvent(fact({ eventId: "43" }))[0]?.dedupeKey).toBe(`appointment_booked:${APPT}:43`);
  });

  it("cualquier otro evento no avisa acá (lo hacen la 007 y la 008 con notify)", () => {
    for (const kind of ["confirmed", "expired", "released", "attended", "no_show", "approved", "rejected", ""]) {
      expect(noticesForAppointmentEvent(fact({ kind }))).toEqual([]);
    }
  });

  it("un evento sin el horario que necesita no avisa", () => {
    expect(noticesForAppointmentEvent(fact({ to: null }))).toEqual([]);
    expect(noticesForAppointmentEvent(fact({ actor: "barber", to: null }))).toEqual([]);
    expect(noticesForAppointmentEvent(fact({ kind: "cancelled", from: null }))).toEqual([]);
    expect(noticesForAppointmentEvent(fact({ kind: "rescheduled", from: null, to: { start: at("16:00") } }))).toEqual([]);
    expect(noticesForAppointmentEvent(fact({ kind: "rescheduled", from: { start: at("16:00") }, to: null }))).toEqual([]);
  });
});

describe("reserva Por aprobar (spec 008, caso 25)", () => {
  it("no genera el aviso común de nueva reserva: el de aprobación lo manda la 008", () => {
    expect(noticesForAppointmentEvent(fact({ status: "pending_approval" }))).toEqual([]);
    expect(noticesForAppointmentEvent(fact({ status: "reserved" }))).toHaveLength(1);
  });

  it("los eventos de la 008 no avisan acá", () => {
    for (const kind of ["approved", "rejected", "attended", "no_show", "attendance_corrected"]) {
      expect(noticesForAppointmentEvent(fact({ kind, actor: "barber" }))).toEqual([]);
    }
  });
});
