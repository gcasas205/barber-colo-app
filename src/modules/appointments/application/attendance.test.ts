import { describe, expect, it } from "vitest";
import { settleAttendance, type LoyaltyProfile } from "@/modules/pricing";
import { memoryLoyalty, SEED_RULE_IDS } from "@/modules/pricing/application/memory-loyalty";
import type { AppointmentStatus } from "../domain/policy";
import { correctAttendance, markAttended, markNoShow } from "./attendance";
import { ana, at, colo, lucas, memory } from "./memory-deps";
import { FRESH_MARKS, type Appointment, type Settlement } from "./ports";

// Spec 008, T3: marcar Asistió / No vino y corregir. Turnos del miércoles 25/11.
type M = ReturnType<typeof memory>;
function seed(m: M, id: string, o: { start?: string; end?: string; day?: string; customerId?: string; status?: AppointmentStatus; markedAt?: Date; serviceId?: string } = {}) {
  const day = o.day ?? "2026-11-25";
  const customerId = o.customerId ?? "c1";
  const status = o.status ?? "reserved";
  const service =
    o.serviceId === "3"
      ? { serviceId: "3", serviceName: "Claritos", priceCents: 7_000_000 }
      : o.serviceId === "9"
        ? { serviceId: "9", serviceName: "Viejo", priceCents: 1_800_000 }
        : { serviceId: "1", serviceName: "Corte", priceCents: 1_800_000 };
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
    expect(await markAttended(m.deps, colo, "a1", {}, at("16:00"))).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 1_800_000, serviceName: "Corte", discountCents: 0, discounts: [] } });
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
    expect(await markAttended(m.deps, colo, "a1", { serviceId: "2" }, at("16:40"))).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 2_000_000, serviceName: "Completo", discountCents: 0, discounts: [] } });
    expect(appt(m)).toMatchObject({ serviceId: "2", serviceName: "Completo", priceCents: 2_000_000, finalPriceCents: 2_000_000, end: at("16:30") });
    expect(m.state.events[0]!.serviceChange).toEqual({ fromServiceId: "1", toServiceId: "2", fromPriceCents: 1_800_000, toPriceCents: 2_000_000 });
  });

  it("el mismo servicio conserva el precio congelado aunque hoy valga otro (RN-06b)", async () => {
    const m = memory();
    seed(m, "a1");
    appt(m).priceCents = 1_500_000;
    expect(await markAttended(m.deps, colo, "a1", { serviceId: "1" }, at("16:40"))).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 1_500_000, serviceName: "Corte", discountCents: 0, discounts: [] } });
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
    expect(forced).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 7_000_000, serviceName: "Claritos", discountCents: 0, discounts: [] } });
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
      value: { status: "attended", finalPriceCents: 2_000_000, serviceName: "Completo", discountCents: 0, discounts: [] },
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

// Spec 009, T4a: la liquidación al marcar y corregir (plan §4.2). El doble de `settle` es el caso de uso real de Precios
// (`settleAttendance`) sobre el doble en memoria de sus lecturas, con las visitas sacadas de los turnos de este mismo doble.
const PROFILES: LoyaltyProfile[] = [
  { customerId: "c1", earns: true, birthday: null },
  { customerId: "c2", earns: false, birthday: null }, // Ana: invitada que se registró sola (S-7)
  { customerId: "c3", earns: true, birthday: null },
];
const BASE = 1_800_000;
const rule = (kind: "nth_in_month" | "every_nth" | "birthday", n: number | null, percent: number, amountCents: number) => ({
  ruleId: kind === "nth_in_month" ? SEED_RULE_IDS.month : kind === "every_nth" ? SEED_RULE_IDS.tenth : SEED_RULE_IDS.birthday,
  kind,
  n,
  percent,
  amountCents,
});

function loyal(profiles: LoyaltyProfile[] = PROFILES) {
  const loy = memoryLoyalty({ profiles });
  const box: { m?: M } = {};
  const m = memory({
    settle: async (q) => {
      const visits = [...box.m!.state.settlements]
        .filter(([, s]) => s.countsForBenefits)
        .map(([id, s]) => ({ customerId: appt(box.m!, id).customerId, start: appt(box.m!, id).start, discountCents: s.discountCents, birthdayYear: s.birthdayYear }));
      loy.state.visits.splice(0, loy.state.visits.length, ...visits);
      // Precios devuelve `baseCents` y `finalCents`; Turnos los llama `basePriceCents` y `finalPriceCents` (lo mapea el servidor, T4b).
      const { baseCents, finalCents, ...rest } = await settleAttendance(loy.data, q);
      return { ...rest, basePriceCents: baseCents, finalPriceCents: finalCents };
    },
  });
  box.m = m;
  return m;
}

/** Un turno Asistió que cuenta como visita (ya liquidado). */
function visit(m: M, id: string, day: string, o: { customerId?: string; discountCents?: number; birthdayYear?: number | null; markedAt?: Date } = {}) {
  const a = seed(m, id, { day, start: "10:00", end: "10:30", status: "attended", customerId: o.customerId, markedAt: o.markedAt ?? at("12:00", day) });
  const settlement: Settlement = {
    basePriceCents: a.priceCents,
    discountCents: o.discountCents ?? 0,
    finalPriceCents: a.priceCents - (o.discountCents ?? 0),
    discounts: [],
    countsForBenefits: true,
    birthdayYear: o.birthdayYear ?? null,
    nextCut: [],
  };
  m.state.settlements.set(id, settlement);
  return a;
}
const kinds = (m: M) => m.state.notices.map((n) => n.kind);
const nextCutNotices = (m: M) => m.state.notices.filter((n) => n.kind === "benefit_next_cut");

describe("liquidación al marcar: orden y lectura del servicio (RF-4, RF-10, RF-17)", () => {
  it("RF-4: toma el bloqueo compartido de ajustes ANTES de leer el turno, al marcar y al corregir", async () => {
    const m = memory();
    seed(m, "a1");
    seed(m, "a2", { start: "10:00", end: "10:30", status: "attended", markedAt: at("10:30") });
    seed(m, "a3", { start: "11:00", end: "11:30" });
    await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    await correctAttendance(m.deps, colo, "a2", "no_show", {}, at("16:05"));
    await markNoShow(m.deps, colo, "a3", at("16:05"));
    const order = m.state.log.filter((e) => e === "lockScheduleShared" || e.startsWith("get:"));
    expect(order).toEqual(["lockScheduleShared", "get:a1", "lockScheduleShared", "get:a2", "lockScheduleShared", "get:a3"]);
  });

  it("marcar Asistió lee el servicio del turno aunque no cambie, liquida y recién entonces guarda la marca", async () => {
    const m = memory();
    seed(m, "a1");
    await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    expect(m.state.log).toEqual(["lockScheduleShared", "get:a1", "service:1", "settle", "setMark:a1"]);
    expect(m.state.settleCalls).toEqual([{ customerId: "c1", countsForBenefits: true, basePriceCents: BASE, start: at("16:00"), now: at("16:05") }]);
  });

  it("pedir el mismo servicio que ya tiene el turno no lo lee dos veces", async () => {
    const m = memory();
    seed(m, "a1");
    await markAttended(m.deps, colo, "a1", { serviceId: "1" }, at("16:05"));
    expect(m.state.log.filter((e) => e.startsWith("service:"))).toEqual(["service:1"]);
  });

  it("caso 9: Corte pasa a Claritos en el sillón: se liquida como Claritos (no suma, sin descuento, precio de hoy)", async () => {
    const m = loyal();
    visit(m, "v1", "2026-11-03");
    visit(m, "v2", "2026-11-10");
    visit(m, "v3", "2026-11-17");
    seed(m, "a1");
    const r = await markAttended(m.deps, colo, "a1", { serviceId: "3" }, at("16:05"));
    expect(r).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 7_000_000, serviceName: "Claritos", discountCents: 0, discounts: [] } });
    expect(m.state.settleCalls[0]).toMatchObject({ countsForBenefits: false, basePriceCents: 7_000_000 });
    expect(m.state.settlements.get("a1")).toMatchObject({ countsForBenefits: false, discountCents: 0 });
    expect(m.state.log).not.toContain("service:1"); // el servicio elegido reemplaza al del turno: se lee una sola vez
    expect(nextCutNotices(m)).toEqual([]);
  });

  it("caso 9: Claritos pasa a Corte: precio de hoy del Corte, sí suma y es la 4.ª del mes (10 %)", async () => {
    const m = loyal();
    visit(m, "v1", "2026-11-03");
    visit(m, "v2", "2026-11-10");
    visit(m, "v3", "2026-11-17");
    seed(m, "a1", { serviceId: "3" });
    const r = await markAttended(m.deps, colo, "a1", { serviceId: "1" }, at("16:05"));
    expect(r).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 1_620_000, serviceName: "Corte", discountCents: 180_000, discounts: [rule("nth_in_month", 4, 10, 180_000)] } });
    expect(m.state.settleCalls[0]).toMatchObject({ countsForBenefits: true, basePriceCents: BASE });
  });

  it("Claritos que sigue siendo Claritos: no suma, no descuenta y no cuenta como visita", async () => {
    const m = loyal();
    visit(m, "v1", "2026-11-03");
    visit(m, "v2", "2026-11-10");
    visit(m, "v3", "2026-11-17");
    seed(m, "a1", { serviceId: "3" });
    const r = await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    expect(r).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 7_000_000, serviceName: "Claritos", discountCents: 0, discounts: [] } });
    expect(m.state.settleCalls[0]).toMatchObject({ countsForBenefits: false });
  });

  it("caso 34: servicio desactivado después de reservar: se liquida con ese servicio y su opción de ahora", async () => {
    const m = loyal();
    visit(m, "v1", "2026-11-03");
    visit(m, "v2", "2026-11-10");
    visit(m, "v3", "2026-11-17");
    seed(m, "a1", { serviceId: "9" });
    const r = await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    expect(r).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 1_620_000, serviceName: "Viejo", discountCents: 180_000, discounts: [rule("nth_in_month", 4, 10, 180_000)] } });
    expect(m.state.settleCalls[0]).toMatchObject({ countsForBenefits: true });
  });

  it("pedir el mismo servicio del turno, aunque esté desactivado, no es un cambio y no lo rechaza (caso 34)", async () => {
    const m = loyal();
    seed(m, "a1", { serviceId: "9" });
    const r = await markAttended(m.deps, colo, "a1", { serviceId: "9" }, at("16:05"));
    expect(r).toMatchObject({ ok: true, value: { serviceName: "Viejo" } });
    expect(m.state.settleCalls[0]).toMatchObject({ countsForBenefits: true, basePriceCents: BASE });
    expect(m.state.events[0]!.serviceChange).toBeNull();
  });

  it("un servicio que ya no existe no suma (se lee como no suma, no rompe)", async () => {
    const m = loyal();
    seed(m, "a1");
    appt(m).serviceId = "77";
    const r = await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    expect(r.ok).toBe(true);
    expect(m.state.settleCalls[0]).toMatchObject({ countsForBenefits: false, basePriceCents: BASE });
  });

  it("si el servicio elegido no se puede o hay choque que confirmar, no se liquida ni se guarda nada", async () => {
    const m = loyal();
    seed(m, "a1", { start: "10:00", end: "10:30" });
    seed(m, "a2", { start: "10:30", end: "11:00", customerId: "c2" });
    await markAttended(m.deps, colo, "a1", { serviceId: "9" }, at("10:10"));
    await markAttended(m.deps, colo, "a1", { serviceId: "3" }, at("10:10"));
    expect(m.state.settleCalls).toEqual([]);
    expect(m.state.log.filter((e) => e.startsWith("setMark"))).toEqual([]);
    expect(m.state.settlements.size).toBe(0);
  });

  it("marcar Faltó no lee el servicio ni liquida", async () => {
    const m = loyal();
    seed(m, "a1");
    await markNoShow(m.deps, colo, "a1", at("16:05"));
    expect(m.state.log).toEqual(["lockScheduleShared", "get:a1", "setMark:a1"]);
    expect(m.state.settlements.size).toBe(0);
    expect(appt(m)).toMatchObject({ status: "no_show", finalPriceCents: null, discountCents: null, discounts: [] });
  });
});

describe("liquidación al marcar: descuentos (RF-11 a RF-18, casos 1 a 5)", () => {
  it("caso 1: la 4.ª visita del mes (3 previas del mes) tiene 10 %: $ 18.000 - $ 1.800 = $ 16.200", async () => {
    const m = loyal();
    visit(m, "v1", "2026-11-03");
    visit(m, "v2", "2026-11-10");
    visit(m, "v3", "2026-11-17");
    seed(m, "a1");
    const r = await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    expect(r).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 1_620_000, serviceName: "Corte", discountCents: 180_000, discounts: [rule("nth_in_month", 4, 10, 180_000)] } });
    expect(appt(m)).toMatchObject({ status: "attended", priceCents: BASE, finalPriceCents: 1_620_000, discountCents: 180_000, discounts: [rule("nth_in_month", 4, 10, 180_000)] });
    expect(m.state.settlements.get("a1")).toMatchObject({ basePriceCents: BASE, discountCents: 180_000, finalPriceCents: 1_620_000, countsForBenefits: true, birthdayYear: null });
    expect(nextCutNotices(m)).toEqual([]);
  });

  it("caso 2: la 5.ª visita del mes no tiene descuento del mes", async () => {
    const m = loyal();
    for (const [i, day] of ["2026-11-03", "2026-11-10", "2026-11-17", "2026-11-20"].entries()) visit(m, `v${i}`, day);
    seed(m, "a1");
    const r = await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    expect(r).toEqual({ ok: true, value: { status: "attended", finalPriceCents: BASE, serviceName: "Corte", discountCents: 0, discounts: [] } });
  });

  it("caso 4: la 4.ª del mes que además es la n.º 10: 10 % + 15 % = 25 % sobre el base ($ 13.500)", async () => {
    const m = loyal();
    for (const day of ["2026-09-01", "2026-09-08", "2026-09-15", "2026-09-22", "2026-10-01", "2026-10-08"]) visit(m, `o${day}`, day);
    for (const day of ["2026-11-03", "2026-11-10", "2026-11-17"]) visit(m, `v${day}`, day);
    seed(m, "a1");
    const r = await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    expect(r).toEqual({
      ok: true,
      value: {
        status: "attended",
        finalPriceCents: 1_350_000,
        serviceName: "Corte",
        discountCents: 450_000,
        discounts: [rule("nth_in_month", 4, 10, 180_000), rule("every_nth", 10, 15, 270_000)],
      },
    });
  });

  it("RF-8: un invitado que se registró solo no cuenta ni descuenta, y su visita no queda como visita", async () => {
    const m = loyal();
    visit(m, "v1", "2026-11-03", { customerId: "c2" });
    visit(m, "v2", "2026-11-10", { customerId: "c2" });
    visit(m, "v3", "2026-11-17", { customerId: "c2" });
    seed(m, "a1", { customerId: "c2" });
    const r = await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    expect(r).toEqual({ ok: true, value: { status: "attended", finalPriceCents: BASE, serviceName: "Corte", discountCents: 0, discounts: [] } });
    expect(m.state.settlements.get("a1")).toMatchObject({ countsForBenefits: false });
    expect(m.state.notices).toEqual([]);
  });

  it("RF-9: una persona a cargo lleva su propio conteo (las del titular no le suman)", async () => {
    const m = loyal();
    visit(m, "v1", "2026-11-03");
    visit(m, "v2", "2026-11-10");
    visit(m, "v3", "2026-11-17");
    seed(m, "a1", { customerId: "c3" });
    const r = await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    expect(r).toMatchObject({ ok: true, value: { discountCents: 0, finalPriceCents: BASE } });
  });

  it("caso 25: el precio congelado al reservar es la base, aunque hoy valga otro (con el mismo servicio)", async () => {
    const m = loyal();
    visit(m, "v1", "2026-11-03");
    visit(m, "v2", "2026-11-10");
    visit(m, "v3", "2026-11-17");
    seed(m, "a1");
    appt(m).priceCents = 1_500_000;
    const r = await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    expect(r).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 1_350_000, serviceName: "Corte", discountCents: 150_000, discounts: [rule("nth_in_month", 4, 10, 150_000)] } });
  });

  it("caso 17 (cumpleaños): el descuento del cumpleaños se guarda con su año y cuenta como usado", async () => {
    const m = loyal([{ customerId: "c1", earns: true, birthday: { day: 25, month: 11 } }, ...PROFILES.slice(1)]);
    seed(m, "a1");
    const r = await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    expect(r).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 1_530_000, serviceName: "Corte", discountCents: 270_000, discounts: [rule("birthday", null, 15, 270_000)] } });
    expect(m.state.settlements.get("a1")).toMatchObject({ birthdayYear: 2026 });
  });
});

describe("corregir con liquidación (RF-20 a RF-22, casos 10, 11, 16 y 38)", () => {
  it("caso 10: Asistió a Faltó borra la liquidación y la visita deja de contar; de vuelta a Asistió tiene otra vez el 10 %", async () => {
    const m = loyal();
    visit(m, "v1", "2026-11-03");
    visit(m, "v2", "2026-11-10");
    visit(m, "v3", "2026-11-17");
    seed(m, "a1");
    await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    expect(appt(m)).toMatchObject({ discountCents: 180_000, finalPriceCents: 1_620_000 });

    expect(await correctAttendance(m.deps, colo, "a1", "no_show", {}, at("17:00"))).toEqual({ ok: true, value: { status: "no_show", consecutiveNoShows: 1 } });
    expect(appt(m)).toMatchObject({ status: "no_show", finalPriceCents: null, discountCents: null, discounts: [] });
    expect(m.state.settlements.has("a1")).toBe(false);

    const again = await correctAttendance(m.deps, colo, "a1", "attended", {}, at("17:30"));
    expect(again).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 1_620_000, serviceName: "Corte", discountCents: 180_000, discounts: [rule("nth_in_month", 4, 10, 180_000)] } });
    expect(appt(m)).toMatchObject({ status: "attended", markedAt: at("16:05") }); // conserva la primera marca (DA-4)
  });

  it("caso 11: corregir a Faltó una visita anterior no recalcula la 4.ª, que conserva su 10 % (RF-22)", async () => {
    const m = loyal();
    visit(m, "v1", "2026-11-03");
    visit(m, "v2", "2026-11-10");
    visit(m, "v3", "2026-11-17", { markedAt: at("12:00", "2026-11-24") });
    seed(m, "a1");
    await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    const before = { ...appt(m, "a1") };
    expect(await correctAttendance(m.deps, colo, "v3", "no_show", {}, at("17:00"))).toMatchObject({ ok: true });
    expect(appt(m, "a1")).toEqual(before);
    expect(m.state.settlements.get("a1")).toMatchObject({ discountCents: 180_000 });
    expect(m.state.settleCalls).toHaveLength(1); // solo se liquidó el a1; la corrección a Faltó no liquida nada
    expect(m.state.settlements.has("v3")).toBe(false); // y la v3 ya no cuenta como visita
  });

  it("caso 38 y RF-21: Faltó a Asistió de un turno con visitas posteriores se liquida con las previas a ese turno y no avisa", async () => {
    const m = loyal();
    visit(m, "v1", "2026-11-03");
    visit(m, "v2", "2026-11-05");
    visit(m, "v3", "2026-11-10");
    visit(m, "later", "2026-11-22"); // posterior al turno que se corrige
    seed(m, "a1", { day: "2026-11-17", status: "no_show", markedAt: at("10:30", "2026-11-24") });
    const r = await correctAttendance(m.deps, colo, "a1", "attended", {}, at("10:00", "2026-11-25"));
    // Previas a ese turno: 3 del mes -> es la 4.ª (10 %), aunque hoy ya haya 4 visitas del mes.
    expect(r).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 1_620_000, serviceName: "Corte", discountCents: 180_000, discounts: [rule("nth_in_month", 4, 10, 180_000)] } });
    expect(nextCutNotices(m)).toEqual([]); // el "próximo corte" ya pasó
    expect(m.state.settlements.get("later")).toMatchObject({ discountCents: 0 }); // la visita posterior no se toca
  });

  it("caso 16: dos turnos en la ventana de cumpleaños: el descuento es del primero marcado; si se corrige a Faltó, queda libre", async () => {
    const m = loyal([{ customerId: "c1", earns: true, birthday: { day: 25, month: 11 } }, ...PROFILES.slice(1)]);
    seed(m, "a1");
    seed(m, "a2", { day: "2026-11-26", start: "10:00", end: "10:30" });
    expect(await markAttended(m.deps, colo, "a1", {}, at("16:05"))).toMatchObject({ value: { discountCents: 270_000 } });
    expect(m.state.settlements.get("a1")).toMatchObject({ birthdayYear: 2026 });
    expect(await correctAttendance(m.deps, colo, "a1", "no_show", {}, at("17:00"))).toMatchObject({ ok: true });
    // El año quedó libre: el otro turno lo recibe.
    expect(await markAttended(m.deps, colo, "a2", {}, at("11:00", "2026-11-26"))).toMatchObject({ value: { discountCents: 270_000, discounts: [rule("birthday", null, 15, 270_000)] } });
    // Y a1, corregido otra vez a Asistió, ya no lo tiene (RF-22: nada de lo ya marcado cambia).
    expect(await correctAttendance(m.deps, colo, "a1", "attended", {}, at("12:00", "2026-11-26"))).toMatchObject({ ok: true, value: { discountCents: 0, finalPriceCents: BASE } });
    expect(m.state.settlements.get("a2")).toMatchObject({ birthdayYear: 2026 });
  });
});

describe("aviso del próximo corte (RF-33, RF-34, RF-37, casos 26 y 38)", () => {
  it("la 3.ª visita del mes avisa: 'tu próximo corte tiene 10 %', en la misma transacción, con una clave por turno", async () => {
    const m = loyal();
    visit(m, "v1", "2026-11-03");
    visit(m, "v2", "2026-11-10");
    seed(m, "a1");
    await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    expect(nextCutNotices(m)).toEqual([
      expect.objectContaining({
        recipient: { to: "customer", customerId: "c1", appointmentId: "a1" },
        kind: "benefit_next_cut",
        data: { personName: "Lucas", start: at("16:00"), percent: 10, benefits: [{ kind: "nth_in_month", n: 4, percent: 10 }] },
        appointmentId: "a1",
        url: "/reservar",
        dedupeKey: "benefit_next_cut:a1",
      }),
    ]);
    expect(m.state.events.map((e) => e.kind)).toEqual(["attended"]); // Asistió sigue sin el aviso de la 008 (DA-6)
  });

  it("caso 26: con las dos condiciones a la vez el aviso lleva el total (25 %) y cada motivo", async () => {
    const m = loyal();
    for (const day of ["2026-09-01", "2026-09-08", "2026-09-15", "2026-09-22", "2026-10-01", "2026-10-08"]) visit(m, `o${day}`, day);
    visit(m, "v1", "2026-11-03");
    visit(m, "v2", "2026-11-10"); // 8 visitas: la que se marca es la 9.ª y la 3.ª del mes
    seed(m, "a1");
    await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    expect(nextCutNotices(m)[0]!.data).toMatchObject({
      percent: 25,
      benefits: [
        { kind: "nth_in_month", n: 4, percent: 10 },
        { kind: "every_nth", n: 10, percent: 15 },
      ],
    });
  });

  it("caso 26: un turno de octubre marcado en noviembre no anuncia el beneficio del mes, pero sí el n.º 10", async () => {
    const m = loyal();
    for (const day of ["2026-09-01", "2026-09-08", "2026-09-15", "2026-09-22", "2026-09-29", "2026-10-01"]) visit(m, `o${day}`, day);
    visit(m, "v1", "2026-10-03");
    visit(m, "v2", "2026-10-10");
    seed(m, "a1", { day: "2026-10-28" });
    await markAttended(m.deps, colo, "a1", {}, at("10:00", "2026-11-02"));
    expect(nextCutNotices(m)[0]!.data).toMatchObject({ percent: 15, benefits: [{ kind: "every_nth", n: 10, percent: 15 }] });

    const solo = loyal();
    visit(solo, "v1", "2026-10-03");
    visit(solo, "v2", "2026-10-10");
    seed(solo, "a1", { day: "2026-10-28" });
    await markAttended(solo.deps, colo, "a1", {}, at("10:00", "2026-11-02"));
    expect(nextCutNotices(solo)).toEqual([]); // la 3.ª visita de octubre: "del mes" ya no aplica en noviembre
  });

  it("al corregir, el mes en curso es el de la corrección y no el de la primera marca (caso 26)", async () => {
    const m = loyal();
    visit(m, "v1", "2026-10-03");
    visit(m, "v2", "2026-10-10");
    seed(m, "a1", { day: "2026-10-31", status: "no_show", markedAt: new Date("2026-10-31T23:00:00-03:00") });
    const fixed = new Date("2026-11-01T00:30:00-03:00");
    expect(await correctAttendance(m.deps, colo, "a1", "attended", {}, fixed)).toMatchObject({ ok: true });
    expect(m.state.settleCalls[0]!.now).toEqual(fixed);
    expect(nextCutNotices(m)).toEqual([]); // la 3.ª de octubre, corregida en noviembre: "del mes" ya no aplica
  });

  it("no avisa si el servicio no suma, si es un invitado ni si ya hay una visita posterior (caso 38)", async () => {
    const claritos = loyal();
    visit(claritos, "v1", "2026-11-03");
    visit(claritos, "v2", "2026-11-10");
    seed(claritos, "a1", { serviceId: "3" });
    await markAttended(claritos.deps, colo, "a1", {}, at("16:05"));
    expect(nextCutNotices(claritos)).toEqual([]);

    const guest = loyal();
    visit(guest, "v1", "2026-11-03", { customerId: "c2" });
    visit(guest, "v2", "2026-11-10", { customerId: "c2" });
    seed(guest, "a1", { customerId: "c2" });
    await markAttended(guest.deps, colo, "a1", {}, at("16:05"));
    expect(guest.state.notices).toEqual([]);

    const later = loyal();
    visit(later, "v1", "2026-11-03");
    visit(later, "v2", "2026-11-10");
    visit(later, "v9", "2026-11-26");
    seed(later, "a1");
    await markAttended(later.deps, colo, "a1", {}, at("16:05"));
    expect(nextCutNotices(later)).toEqual([]);
  });

  it("al titular nombrando a la persona a cargo: el aviso va al cliente del turno (el titular lo resuelve la 006)", async () => {
    const m = loyal();
    visit(m, "v1", "2026-11-03", { customerId: "c3" });
    visit(m, "v2", "2026-11-10", { customerId: "c3" });
    seed(m, "a1", { customerId: "c3" });
    await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    expect(nextCutNotices(m)[0]).toMatchObject({ recipient: { to: "customer", customerId: "c3", appointmentId: "a1" }, data: { personName: "Tomi" } });
  });

  it("un solo aviso por turno aunque se corrija; y si se corrige a Faltó, el aviso ya enviado no se retira (caso 38)", async () => {
    const m = loyal();
    visit(m, "v1", "2026-11-03");
    visit(m, "v2", "2026-11-10");
    seed(m, "a1");
    await markAttended(m.deps, colo, "a1", {}, at("16:05"));
    await correctAttendance(m.deps, colo, "a1", "no_show", {}, at("17:00"));
    expect(kinds(m)).toEqual(["benefit_next_cut", "no_show_recorded"]);
    await correctAttendance(m.deps, colo, "a1", "attended", {}, at("17:30"));
    expect(nextCutNotices(m)).toHaveLength(1);
    expect(kinds(m)).toEqual(["benefit_next_cut", "no_show_recorded"]);
  });
});
