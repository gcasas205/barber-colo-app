import { describe, expect, it } from "vitest";
import type { AppointmentStatus } from "../domain/policy";
import { approveBooking, customerEligibility, expirePendingApprovals, getBookingEligibility, rejectBooking } from "./approval";
import { correctAttendance } from "./attendance";
import { bookByBarber } from "./manual";
import { ana, at, colo, fakeLinks, lucas, memory } from "./memory-deps";
import { FRESH_MARKS, type Appointment } from "./ports";
import { book, cancelByCustomer, rescheduleByCustomer } from "./use-cases";

// Spec 008, T4: reservas con habilitación, aprobar, rechazar y vencimiento. Miércoles 25/11.
type M = ReturnType<typeof memory>;
function seed(m: M, id: string, o: { start?: string; day?: string; customerId?: string; status?: AppointmentStatus } = {}) {
  const day = o.day ?? "2026-11-25";
  const customerId = o.customerId ?? "c1";
  const start = at(o.start ?? "18:00", day);
  const status = o.status ?? "pending_approval";
  const a: Appointment = {
    id,
    customerId,
    customerName: m.state.customers.get(customerId)!.name,
    serviceId: "1",
    serviceName: "Corte",
    start,
    end: new Date(start.getTime() + 30 * 60_000),
    status,
    priceCents: 1_800_000,
    customerReschedules: 0,
    bookedAt: at("10:00"),
    ...FRESH_MARKS(at("10:00")),
    ...(status === "no_show" ? { markedAt: start } : {}),
  };
  m.state.appts.push(a);
  m.state.events.push({ id: String(m.state.events.length + 1), appointmentId: id, at: at("10:00"), actor: "customer", actorUserId: customerId === "c2" ? "g1" : "u1", kind: "booked", from: null, to: null, late: false, reason: null });
  return a;
}
/** Tres faltas seguidas de `customerId` (días anteriores). */
function threeNoShows(m: M, customerId = "c1") {
  ["2026-11-18", "2026-11-19", "2026-11-20"].forEach((day, i) => seed(m, `f${customerId}${i}`, { day, customerId, status: "no_show", start: "10:00" }));
}
const appt = (m: M, id = "a1") => m.state.appts.find((a) => a.id === id)!;

describe("reservar con habilitación (RF-11, RF-12, RF-19)", () => {
  it("caso 6: con 3 faltas seguidas, a las 14:00 se ofrece desde las 16:00 y nace Por aprobar con un solo aviso a Colo (caso 25)", async () => {
    const m = memory();
    threeNoShows(m);
    expect(await book(m.deps, lucas, { serviceId: "1", start: at("15:45") }, at("14:00"))).toEqual({ ok: false, error: "SLOT_TAKEN" });
    const r = await book(m.deps, lucas, { serviceId: "1", start: at("16:00") }, at("14:00"));
    expect(r).toMatchObject({ ok: true, value: { status: "pending_approval" } });
    expect(m.state.notices).toEqual([
      expect.objectContaining({
        recipient: { to: "barber" },
        kind: "approval_requested",
        data: { personName: "Lucas", holderName: null, serviceName: "Corte", start: at("16:00"), count: 3 },
        actions: ["approve", "reject"],
        expiresAt: at("15:00"),
        urgent: true,
        url: "/colo?dia=2026-11-25",
      }),
    ]);
  });

  it("caso 11: un hijo con 3 faltas: el padre reserva normal para sí y para el hijo queda Por aprobar", async () => {
    const m = memory();
    threeNoShows(m, "c3");
    expect(await book(m.deps, lucas, { serviceId: "1", start: at("16:00") }, at("14:00"))).toMatchObject({ ok: true, value: { status: "reserved" } });
    const forTomi = await book(m.deps, lucas, { serviceId: "1", start: at("17:00"), forCustomerId: "c3" }, at("14:00"));
    expect(forTomi).toMatchObject({ ok: true, value: { status: "pending_approval" } });
    expect(m.state.notices.at(-1)).toMatchObject({ kind: "approval_requested", data: { personName: "Tomi", holderName: "Lucas" } });
  });

  it("caso 12: titular bloqueado: no reserva ni para él ni para su persona a cargo", async () => {
    const m = memory();
    m.state.blockedCustomers.add("c1");
    expect(await book(m.deps, lucas, { serviceId: "1", start: at("16:00") }, at("14:00"))).toEqual({ ok: false, error: "BLOCKED" });
    expect(await book(m.deps, lucas, { serviceId: "1", start: at("16:00"), forCustomerId: "c3" }, at("14:00"))).toEqual({ ok: false, error: "BLOCKED" });
    expect(await getBookingEligibility(m.deps, lucas, "c3")).toEqual({ ok: true, value: { eligibility: "blocked", consecutiveNoShows: 0, minNoticeMinutes: 30 } });
  });

  it("habilitación para la pantalla: anticipación según el caso; de otra cuenta, no", async () => {
    const m = memory();
    threeNoShows(m);
    expect(await getBookingEligibility(m.deps, lucas)).toEqual({ ok: true, value: { eligibility: "requires_approval", consecutiveNoShows: 3, minNoticeMinutes: 120 } });
    expect(await getBookingEligibility(m.deps, ana)).toEqual({ ok: true, value: { eligibility: "normal", consecutiveNoShows: 0, minNoticeMinutes: 30 } });
    expect(await getBookingEligibility(m.deps, lucas, "c4")).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await getBookingEligibility(m.deps, colo)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    // Sin los datos de contacto todavía (se piden al reservar): el aviso se ve igual antes de elegir.
    expect(await getBookingEligibility(m.deps, { ...lucas, profileComplete: false })).toMatchObject({ ok: true, value: { eligibility: "requires_approval" } });
  });

  it("RF-17: una corrección que baja de 3 faltas no toca la reserva Por aprobar; la próxima ya es normal", async () => {
    const m = memory();
    ["2026-11-22", "2026-11-23", "2026-11-24"].forEach((day, i) => seed(m, `f${i}`, { day, status: "no_show", start: "10:00" }));
    seed(m, "a1", { start: "18:00" });
    expect(await correctAttendance(m.deps, colo, "f2", "attended", {}, at("14:00"))).toMatchObject({ ok: true });
    expect(appt(m).status).toBe("pending_approval");
    expect(await getBookingEligibility(m.deps, lucas)).toMatchObject({ ok: true, value: { eligibility: "normal" } });
  });

  it("RF-16: Por aprobar se cancela sin quedar tarde y se reprograma solo a 2 h o más, sin dejar de estar Por aprobar", async () => {
    const m = memory();
    threeNoShows(m);
    seed(m, "a1", { start: "17:00" });
    expect(await rescheduleByCustomer(m.deps, lucas, "a1", at("16:45"), false, at("15:00"))).toEqual({ ok: false, error: "SLOT_TAKEN" });
    expect(await rescheduleByCustomer(m.deps, lucas, "a1", at("17:30"), false, at("15:00"))).toMatchObject({ ok: true, value: { status: "pending_approval" } });
    expect(await cancelByCustomer(m.deps, lucas, "a1", false, at("16:00"))).toEqual({ ok: true, value: { late: false } });
    expect(appt(m).status).toBe("cancelled");
  });

  it("RF-21 y caso 19: Colo carga igual para un bloqueado o con 3 faltas, con la advertencia; nunca nace Por aprobar", async () => {
    const m = memory();
    threeNoShows(m, "c2");
    m.state.blockedCustomers.add("c1");
    const forAna = await bookByBarber(m.deps, colo, { customerId: "c2", serviceId: "1", start: at("16:00") }, at("14:00"), fakeLinks);
    expect(forAna).toMatchObject({ ok: true, value: { warning: "requires_approval", appointment: { status: "reserved" } } });
    const forLucas = await bookByBarber(m.deps, colo, { customerId: "c1", serviceId: "1", start: at("17:00") }, at("14:00"), fakeLinks);
    expect(forLucas).toMatchObject({ ok: true, value: { warning: "blocked", appointment: { status: "reserved" } } });
  });
});

describe("aprobar y rechazar (RF-13, RF-14, RF-31)", () => {
  it("caso 8: aprobada a las 16:58 una reserva de las 18:00: queda Reservado y avisa al cliente", async () => {
    const m = memory();
    seed(m, "a1");
    expect(await approveBooking(m.deps, colo, "a1", at("16:58"))).toEqual({ ok: true, value: { personName: "Lucas", start: at("18:00") } });
    expect(appt(m).status).toBe("reserved");
    expect(m.state.events.at(-1)).toMatchObject({ actor: "barber", actorUserId: "colo", kind: "approved" });
    expect(m.state.notices).toEqual([
      expect.objectContaining({ recipient: { to: "customer", customerId: "c1", appointmentId: "a1" }, kind: "booking_approved", dedupeKey: "booking_approved:a1" }),
    ]);
    expect(await approveBooking(m.deps, colo, "a1", at("16:59"))).toEqual({ ok: false, error: "NOT_PENDING" });
  });

  it("caso 24: aprobar a las 17:01 (el reloj atrasado) no aprueba: la rechaza y Colo sabe que llegó tarde", async () => {
    const m = memory();
    seed(m, "a1");
    expect(await approveBooking(m.deps, colo, "a1", at("17:01"))).toEqual({ ok: false, error: "APPROVAL_EXPIRED" });
    expect(appt(m).status).toBe("rejected");
    expect(m.state.events.at(-1)).toMatchObject({ actor: "system", actorUserId: null, kind: "rejected" });
    expect(m.state.notices.map((n) => n.kind)).toEqual(["booking_expired"]);
  });

  it("caso 21: rechazar sin motivo o con motivo de 3 a 200; con 2 caracteres no", async () => {
    const m = memory();
    seed(m, "a1");
    seed(m, "a2", { start: "19:00" });
    expect(await rejectBooking(m.deps, colo, "a1", "ok", at("15:00"))).toEqual({ ok: false, error: "REASON_LENGTH" });
    expect(await rejectBooking(m.deps, colo, "a1", "  ", at("15:00"))).toEqual({ ok: true, value: undefined });
    expect(await rejectBooking(m.deps, colo, "a2", "Ese día cierro antes", at("15:00"))).toEqual({ ok: true, value: undefined });
    expect([appt(m).status, appt(m, "a2").status]).toEqual(["rejected", "rejected"]);
    expect(m.state.notices.map((n) => [n.kind, n.data.reason, n.url])).toEqual([
      ["booking_rejected", null, "/reservar"],
      ["booking_rejected", "Ese día cierro antes", "/reservar"],
    ]);
    expect(await rejectBooking(m.deps, colo, "a1", "", at("15:01"))).toEqual({ ok: false, error: "NOT_PENDING" });
  });

  it("RF-31: solo Colo aprueba y rechaza", async () => {
    const m = memory();
    seed(m, "a1");
    expect(await approveBooking(m.deps, lucas, "a1", at("15:00"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await rejectBooking(m.deps, ana, "a1", "", at("15:00"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await approveBooking(m.deps, colo, "nada", at("15:00"))).toEqual({ ok: false, error: "NOT_FOUND" });
  });
});

describe("vencimiento automático (RF-15, DA-21)", () => {
  it("caso 7: a las 17:00 exactas la de las 18:00 pasa a Rechazado y libera el horario; una segunda corrida no hace nada", async () => {
    const m = memory();
    seed(m, "a1");
    seed(m, "a2", { start: "18:30" });
    expect(await expirePendingApprovals(m.deps, at("16:59"))).toEqual({ expired: 0, failed: 0 });
    expect(await expirePendingApprovals(m.deps, at("17:00"))).toEqual({ expired: 1, failed: 0 });
    expect([appt(m).status, appt(m, "a2").status]).toEqual(["rejected", "pending_approval"]);
    expect(m.state.notices).toEqual([
      expect.objectContaining({ kind: "booking_expired", url: "/reservar", data: { personName: "Lucas", start: at("18:00") }, dedupeKey: "booking_expired:a1" }),
    ]);
    expect(await expirePendingApprovals(m.deps, at("17:01"))).toEqual({ expired: 0, failed: 0 });
    expect(await book(m.deps, ana, { serviceId: "1", start: at("18:00") }, at("17:01"))).toMatchObject({ ok: true });
  });

  it("un error en una reserva no frena a las demás", async () => {
    const m = memory();
    seed(m, "a1");
    seed(m, "a2", { start: "18:30" });
    m.state.failing.add("a1");
    const errors: string[] = [];
    expect(await expirePendingApprovals(m.deps, at("17:45"), { onError: (id) => errors.push(id) })).toEqual({ expired: 1, failed: 1 });
    expect(errors).toEqual(["a1"]);
    expect(appt(m, "a2").status).toBe("rejected");
  });
});

describe("advertencia de Cargar turno (RF-21)", () => {
  it("Colo ve la habilitación de un cliente; un cliente no", async () => {
    const m = memory();
    threeNoShows(m, "c2");
    m.state.blockedCustomers.add("c1");
    expect(await customerEligibility(m.deps, colo, "c2")).toEqual({ ok: true, value: "requires_approval" });
    expect(await customerEligibility(m.deps, colo, "c3")).toEqual({ ok: true, value: "blocked" });
    expect(await customerEligibility(m.deps, colo, "c4")).toEqual({ ok: true, value: "normal" });
    expect(await customerEligibility(m.deps, lucas, "c2")).toEqual({ ok: false, error: "NOT_ALLOWED" });
  });
});
