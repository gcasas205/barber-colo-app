import { describe, expect, it } from "vitest";
import type { AppointmentStatus } from "../domain/policy";
import { correctAttendance, markAttended, markNoShow } from "./attendance";
import { ana, at, colo, lucas, memory } from "./memory-deps";
import { FRESH_MARKS, type Appointment } from "./ports";

// Spec 008, T3: marcar Asistió / No vino y corregir. Turnos del miércoles 25/11.
type M = ReturnType<typeof memory>;
function seed(m: M, id: string, o: { start?: string; end?: string; day?: string; customerId?: string; status?: AppointmentStatus; markedAt?: Date; serviceId?: string } = {}) {
  const day = o.day ?? "2026-11-25";
  const customerId = o.customerId ?? "c1";
  const status = o.status ?? "reserved";
  const service = o.serviceId === "3" ? { serviceId: "3", serviceName: "Claritos", priceCents: 7_000_000 } : { serviceId: "1", serviceName: "Corte", priceCents: 1_800_000 };
  const a: Appointment = {
    id,
    customerId,
    customerName: m.state.customers.get(customerId)!.name,
    ...service,
    start: at(o.start ?? "16:00", day),
    end: at(o.end ?? "16:30", day),
    status,
    customerReschedules: 0,
    bookedAt: at("09:00", "2026-11-20"),
    ...FRESH_MARKS(at("09:00", "2026-11-20")),
    ...(status === "attended" || status === "no_show" ? { markedAt: o.markedAt ?? at(o.start ?? "16:00", day) } : {}),
    ...(status === "attended" ? { finalPriceCents: service.priceCents } : {}),
  };
  m.state.appts.push(a);
  return a;
}
const appt = (m: M, id = "a1") => m.state.appts.find((a) => a.id === id)!;
const evs = (m: M) => m.state.events.map((e) => `${e.actor}:${e.kind}`);

describe("marcar Asistió (RF-1, RF-2, RF-3, RF-4, RF-9)", () => {
  it("caso 1: antes del inicio no se marca; desde el inicio sí, con la liquidación y la hora", async () => {
    const m = memory();
    seed(m, "a1");
    expect(await markAttended(m.deps, colo, "a1", {}, at("15:59"))).toEqual({ ok: false, error: "NOT_STARTED" });
    expect(await markAttended(m.deps, colo, "a1", {}, at("16:00"))).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 1_800_000 } });
    expect(appt(m)).toMatchObject({ status: "attended", markedAt: at("16:00"), finalPriceCents: 1_800_000, priceCents: 1_800_000 });
    expect(m.state.events).toEqual([expect.objectContaining({ actor: "barber", actorUserId: "colo", kind: "attended", serviceChange: null })]);
    expect(m.state.notices).toEqual([]); // Asistió no avisa (DA-6)
  });

  it("caso 18 y 17: un Reservado que el reloj no tocó y un Sin confirmar se marcan igual", async () => {
    const m = memory();
    seed(m, "a1", { start: "10:00", end: "10:30" });
    seed(m, "a2", { status: "unconfirmed" });
    expect((await markAttended(m.deps, colo, "a1", {}, at("19:00"))).ok).toBe(true);
    expect((await markAttended(m.deps, colo, "a2", {}, at("19:00"))).ok).toBe(true);
  });

  it("RF-9 y caso 16: un turno ya marcado, cancelado, liberado, rechazado o por aprobar no se marca", async () => {
    const m = memory();
    const statuses: AppointmentStatus[] = ["attended", "no_show", "cancelled", "cancelled_late", "released", "rejected", "pending_approval"];
    statuses.forEach((status, i) => seed(m, `a${i}`, { status, start: `1${i}:00`, end: `1${i}:30` }));
    for (let i = 0; i < statuses.length; i++) {
      expect(await markAttended(m.deps, colo, `a${i}`, {}, at("19:00"))).toEqual({ ok: false, error: "NOT_MARKABLE" });
      expect(await markNoShow(m.deps, colo, `a${i}`, at("19:00"))).toEqual({ ok: false, error: "NOT_MARKABLE" });
    }
    expect(m.state.events).toEqual([]);
  });

  it("caso 16: Asistió y después No vino: queda la primera marca", async () => {
    const m = memory();
    seed(m, "a1");
    expect((await markAttended(m.deps, colo, "a1", {}, at("16:05"))).ok).toBe(true);
    expect(await markNoShow(m.deps, colo, "a1", at("16:05"))).toEqual({ ok: false, error: "NOT_MARKABLE" });
    expect(appt(m).status).toBe("attended");
  });

  it("caso 9: pidió Completo en el sillón: se cobra el precio de hoy del servicio nuevo y queda en el historial", async () => {
    const m = memory();
    seed(m, "a1");
    expect(await markAttended(m.deps, colo, "a1", { serviceId: "2" }, at("16:40"))).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 2_000_000 } });
    expect(appt(m)).toMatchObject({ serviceId: "2", serviceName: "Completo", priceCents: 2_000_000, finalPriceCents: 2_000_000, end: at("16:30") });
    expect(m.state.events[0]!.serviceChange).toEqual({ fromServiceId: "1", toServiceId: "2", fromPriceCents: 1_800_000, toPriceCents: 2_000_000 });
  });

  it("el mismo servicio conserva el precio congelado aunque hoy valga otro (RN-06b)", async () => {
    const m = memory();
    seed(m, "a1");
    appt(m).priceCents = 1_500_000;
    expect(await markAttended(m.deps, colo, "a1", { serviceId: "1" }, at("16:40"))).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 1_500_000 } });
    expect(m.state.events[0]!.serviceChange).toBeNull();
  });

  it("un servicio inactivo o que no existe no se elige", async () => {
    const m = memory();
    seed(m, "a1");
    expect(await markAttended(m.deps, colo, "a1", { serviceId: "9" }, at("16:40"))).toEqual({ ok: false, error: "SERVICE_UNAVAILABLE" });
    expect(await markAttended(m.deps, colo, "a1", { serviceId: "77" }, at("16:40"))).toEqual({ ok: false, error: "SERVICE_UNAVAILABLE" });
    expect(appt(m).status).toBe("reserved");
  });

  it("caso 10: Corte de las 10:00 a Claritos choca con el de las 10:30: avisa con hora y cliente; con confirmación, marca", async () => {
    const m = memory();
    seed(m, "a1", { start: "10:00", end: "10:30" });
    seed(m, "a2", { start: "10:30", end: "11:00", customerId: "c2" });
    seed(m, "a3", { start: "11:00", end: "11:30", customerId: "c3", status: "cancelled" });
    const first = await markAttended(m.deps, colo, "a1", { serviceId: "3" }, at("10:10"));
    expect(first).toEqual({ ok: false, error: { overlaps: [{ id: "a2", start: at("10:30"), end: at("11:00"), customerName: "Ana" }] } });
    expect(appt(m).status).toBe("reserved");
    const forced = await markAttended(m.deps, colo, "a1", { serviceId: "3", confirmOverlap: true }, at("10:10"));
    expect(forced).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 7_000_000 } });
    expect(appt(m)).toMatchObject({ serviceId: "3", start: at("10:00"), end: at("12:00") }); // DA-13
  });

  it("RF-31: solo Colo marca", async () => {
    const m = memory();
    seed(m, "a1");
    expect(await markAttended(m.deps, lucas, "a1", {}, at("16:10"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await markNoShow(m.deps, ana, "a1", at("16:10"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await correctAttendance(m.deps, lucas, "a1", "attended", {}, at("16:10"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await markNoShow(m.deps, colo, "no-existe", at("16:10"))).toEqual({ ok: false, error: "NOT_FOUND" });
  });
});

describe("marcar No vino y avisar (RF-5, RF-6, RF-7)", () => {
  it("primera falta: sin liquidación y aviso al cliente con 1 falta seguida", async () => {
    const m = memory();
    seed(m, "a1");
    expect(await markNoShow(m.deps, colo, "a1", at("16:20"))).toEqual({ ok: true, value: { status: "no_show", consecutiveNoShows: 1 } });
    expect(appt(m)).toMatchObject({ status: "no_show", markedAt: at("16:20"), finalPriceCents: null });
    expect(evs(m)).toEqual(["barber:no_show"]);
    expect(m.state.notices).toEqual([
      expect.objectContaining({
        recipient: { to: "customer", customerId: "c1", appointmentId: "a1" },
        kind: "no_show_recorded",
        data: { personName: "Lucas", start: at("16:00"), count: 1 },
        appointmentId: "a1",
        url: "/turnos",
        dedupeKey: `no_show_recorded:a1:${at("16:20").getTime()}`,
      }),
    ]);
  });

  it("caso 2 y 4: las faltas seguidas se cuentan por la hora del turno, no por la de la marca", async () => {
    const m = memory();
    seed(m, "p1", { day: "2026-11-20", status: "no_show" });
    seed(m, "p2", { day: "2026-11-21", status: "no_show" });
    seed(m, "p3", { day: "2026-11-24", start: "10:00", end: "10:30" });
    seed(m, "a1");
    expect((await markAttended(m.deps, colo, "a1", {}, at("16:10"))).ok).toBe(true);
    expect(await markNoShow(m.deps, colo, "p3", at("16:40"))).toEqual({ ok: true, value: { status: "no_show", consecutiveNoShows: 0 } });
    expect(m.state.notices[0]!.data.count).toBe(0);
  });

  it("tercera falta seguida: el aviso lleva 3 (desde ahora aprueba Colo)", async () => {
    const m = memory();
    seed(m, "p1", { day: "2026-11-20", status: "no_show" });
    seed(m, "p2", { day: "2026-11-21", status: "no_show" });
    seed(m, "a1");
    expect(await markNoShow(m.deps, colo, "a1", at("16:20"))).toEqual({ ok: true, value: { status: "no_show", consecutiveNoShows: 3 } });
  });

  it("persona a cargo: se cuentan las de la persona y el aviso va a su turno (el titular lo resuelve la 006)", async () => {
    const m = memory();
    seed(m, "p1", { day: "2026-11-20", status: "no_show" }); // de Lucas, no cuenta para Tomi
    seed(m, "a1", { customerId: "c3" });
    expect(await markNoShow(m.deps, colo, "a1", at("16:20"))).toEqual({ ok: true, value: { status: "no_show", consecutiveNoShows: 1 } });
    expect(m.state.notices[0]).toMatchObject({ recipient: { to: "customer", customerId: "c3", appointmentId: "a1" }, data: { personName: "Tomi" } });
  });
});

describe("corregir dentro de las 48 h (RF-8, P-06)", () => {
  it("caso 5: marca el lunes a las 10:00; se corrige hasta el miércoles 10:00 inclusive y conserva la hora de la marca", async () => {
    const m = memory();
    seed(m, "a1", { day: "2026-11-23", start: "09:30", end: "10:00", status: "attended", markedAt: at("10:00", "2026-11-23") });
    expect(await correctAttendance(m.deps, colo, "a1", "no_show", {}, at("10:01", "2026-11-25"))).toEqual({ ok: false, error: "CORRECTION_EXPIRED" });
    expect(await correctAttendance(m.deps, colo, "a1", "no_show", {}, at("10:00", "2026-11-25"))).toEqual({
      ok: true,
      value: { status: "no_show", consecutiveNoShows: 1 },
    });
    expect(appt(m)).toMatchObject({ status: "no_show", finalPriceCents: null, markedAt: at("10:00", "2026-11-23") });
    expect(evs(m)).toEqual(["barber:attendance_corrected"]);
    expect(m.state.notices.map((n) => n.kind)).toEqual(["no_show_recorded"]); // DA-6: corregir a Faltó avisa
  });

  it("caso 20: corregir Faltó a Asistió recalcula la liquidación, no avisa y baja las faltas a cero", async () => {
    const m = memory();
    seed(m, "p1", { day: "2026-11-20", status: "no_show" });
    seed(m, "p2", { day: "2026-11-21", status: "no_show" });
    seed(m, "a1", { status: "no_show", markedAt: at("16:30") });
    expect(await correctAttendance(m.deps, colo, "a1", "attended", { serviceId: "2" }, at("17:00"))).toEqual({
      ok: true,
      value: { status: "attended", finalPriceCents: 2_000_000 },
    });
    expect(appt(m)).toMatchObject({ status: "attended", markedAt: at("16:30"), serviceId: "2" });
    expect(m.state.notices).toEqual([]);
  });

  it("un turno sin marcar no se corrige; a la misma marca no cambia nada", async () => {
    const m = memory();
    seed(m, "a1");
    seed(m, "a2", { start: "10:00", end: "10:30", status: "no_show", markedAt: at("10:30") });
    expect(await correctAttendance(m.deps, colo, "a1", "no_show", {}, at("16:40"))).toEqual({ ok: false, error: "NOT_MARKED" });
    expect(await correctAttendance(m.deps, colo, "a2", "no_show", {}, at("16:40"))).toEqual({ ok: false, error: "SAME_MARK" });
    expect(m.state.events).toEqual([]);
  });
});
