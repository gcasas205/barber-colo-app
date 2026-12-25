import { describe, expect, it } from "vitest";
import type { AppointmentStatus } from "../domain/policy";
import { processDueActions, runDailyJobs, tickHealth, touchTick } from "./clock";
import { at, colo, lucas, memory } from "./memory-deps";
import { FRESH_MARKS } from "./ports";
import { rescheduleByCustomer } from "./use-cases";

// Spec 007, T4: pasos del reloj. Turno de Corte el jueves 26/11 a las 16:00 de Lucas, reservado el lunes.
const DAY = "2026-11-26";
const START = at("16:00", DAY);

type Seed = { id?: string; status?: AppointmentStatus; start?: Date; slotSetAt?: Date; requested?: Date | null; reminded?: Date | null };
function add(m: ReturnType<typeof memory>, s: Seed = {}) {
  const id = s.id ?? `a${m.state.appts.length + 1}`;
  const start = s.start ?? START;
  const slotSetAt = s.slotSetAt ?? at("09:00", "2026-11-23");
  m.state.appts.push({
    id,
    customerId: "c1",
    customerName: "Lucas",
    serviceId: "1",
    serviceName: "Corte",
    start,
    end: new Date(start.getTime() + 30 * 60_000),
    status: s.status ?? "reserved",
    priceCents: 1_800_000,
    customerReschedules: 0,
    bookedAt: slotSetAt,
    ...FRESH_MARKS(slotSetAt),
    reminderSentAt: s.reminded ?? null,
    confirmationRequestedAt: s.requested ?? null,
  });
  m.state.events.push({ id: `e-${id}`, appointmentId: id, at: slotSetAt, actor: "customer", actorUserId: "u1", kind: "booked", from: null, to: null, late: false, reason: null });
  return id;
}
const one = (s: Seed = {}) => {
  const m = memory();
  add(m, s);
  return m;
};
const tick = (m: ReturnType<typeof memory>, hhmm: string, day = DAY) => processDueActions(m.deps, at(hhmm, day));
const a1 = (m: ReturnType<typeof memory>) => m.state.appts[0]!;
const sysEvents = (m: ReturnType<typeof memory>) => m.state.events.filter((e) => e.actor === "system").map((e) => e.kind);

describe("processDueActions: recordatorio (RF-2 a RF-4)", () => {
  it("a las 20:00 del día anterior: recordatorio con Cancelar turno; una sola vez (caso 11)", async () => {
    const m = one();
    expect(await tick(m, "19:59", "2026-11-25")).toMatchObject({ reminded: 0 });
    expect(await tick(m, "20:00", "2026-11-25")).toMatchObject({ reminded: 1 });
    expect(await tick(m, "20:01", "2026-11-25")).toMatchObject({ reminded: 0 });
    expect(a1(m).reminderSentAt).toEqual(at("20:00", "2026-11-25"));
    expect(sysEvents(m)).toEqual(["reminder_sent"]);
    expect(m.state.notices).toEqual([
      expect.objectContaining({
        recipient: { to: "customer", customerId: "c1", appointmentId: "a1" },
        kind: "appointment_reminder",
        actions: ["cancel"],
        data: { serviceName: "Corte", start: START, priceCents: 1_800_000 },
        url: "/turnos",
      }),
    ]);
  });

  it("caso 20: Colo adelanta la hora a las 18:00 a las 19:00; sale en el minuto siguiente", async () => {
    const m = one();
    m.state.noticeSettings = { ...m.state.noticeSettings, reminderMinute: 1080 };
    expect(await tick(m, "19:01", "2026-11-25")).toMatchObject({ reminded: 1 });
  });

  it("caso 21: reloj detenido hasta las 00:10 del día del turno: no sale", async () => {
    const m = one();
    expect(await tick(m, "00:10")).toMatchObject({ reminded: 0 });
  });

  it("un turno que nació Confirmado también recibe recordatorio; Liberado no", async () => {
    expect(await tick(one({ status: "confirmed" }), "20:00", "2026-11-25")).toMatchObject({ reminded: 1 });
    expect(await tick(one({ status: "released" }), "20:00", "2026-11-25")).toMatchObject({ reminded: 0 });
  });
});

describe("processDueActions: pedido y vencimiento (RF-7 a RF-9, RF-16)", () => {
  it("a las 15:00 pide confirmación con ventana hasta las 15:30; vence a las 15:30 y avisa a Colo con Mantener y Liberar", async () => {
    const m = one({ reminded: at("20:00", "2026-11-25") });
    expect(await tick(m, "14:59")).toMatchObject({ requested: 0 });
    expect(await tick(m, "15:00")).toMatchObject({ requested: 1 });
    expect(m.state.notices[0]).toMatchObject({
      kind: "confirmation_request",
      actions: ["confirm", "cancel"],
      data: { until: at("15:30", DAY), start: START },
      expiresAt: at("15:30", DAY),
      urgent: true,
    });
    expect(await tick(m, "15:29")).toMatchObject({ expired: 0 });
    expect(await tick(m, "15:30")).toMatchObject({ expired: 1 });
    expect(a1(m).status).toBe("unconfirmed");
    expect(m.state.notices[1]).toMatchObject({ kind: "appointment_unconfirmed", actions: ["keep", "release"], recipient: { to: "barber" } });
    expect(sysEvents(m)).toEqual(["confirmation_requested", "expired"]);
  });

  it("caso 7: reloj detenido de 14:55 a 15:20: el pedido sale 15:20 con ventana hasta 15:50", async () => {
    const m = one({ reminded: at("20:00", "2026-11-25") });
    await tick(m, "15:20");
    expect(m.state.notices[0]!.data.until).toEqual(at("15:50", DAY));
  });

  it("caso 8: el pedido a las 15:45 tiene tope en el inicio", async () => {
    const m = one({ reminded: at("20:00", "2026-11-25") });
    await tick(m, "15:45");
    expect(m.state.notices[0]!.data.until).toEqual(START);
  });

  it("caso 9: reloj detenido hasta las 16:10 sin pedido: queda Reservado", async () => {
    const m = one({ reminded: at("20:00", "2026-11-25") });
    expect(await tick(m, "16:10")).toEqual({ reminded: 0, requested: 0, expired: 0, failed: 0 });
    expect(a1(m).status).toBe("reserved");
  });

  it("caso 10: pedido a las 15:00 y reloj detenido hasta las 16:10: vence y Colo recibe el aviso sin acciones", async () => {
    const m = one({ requested: at("15:00", DAY) });
    expect(await tick(m, "16:10")).toMatchObject({ expired: 1 });
    expect(m.state.notices[0]).toMatchObject({ kind: "appointment_unconfirmed", actions: [] });
  });

  it("caso 18: reprogramar con la ventana abierta vuelve a programar el pedido para el horario nuevo", async () => {
    const m = memory();
    const id = add(m, { start: at("16:00", "2026-11-25"), requested: at("15:00", "2026-11-25"), slotSetAt: at("09:00", "2026-11-23") });
    expect((await rescheduleByCustomer(m.deps, lucas, id, at("18:00", "2026-11-25"), true, at("15:10", "2026-11-25"))).ok).toBe(true);
    expect(m.state.appts[0]).toMatchObject({ status: "reserved", confirmationRequestedAt: null, slotSetAt: at("15:10", "2026-11-25") });
    expect(await tick(m, "15:30", "2026-11-25")).toMatchObject({ expired: 0, requested: 0 });
    expect(await tick(m, "17:00", "2026-11-25")).toMatchObject({ requested: 1 });
  });

  it("RF-3 y RNF-3: un turno que falla no frena a los demás; uno tomado por otra corrida se saltea", async () => {
    const m = memory();
    add(m, { id: "a1", start: at("16:00", DAY), reminded: at("20:00", "2026-11-25") });
    add(m, { id: "a2", start: at("16:30", DAY), reminded: at("20:00", "2026-11-25") });
    add(m, { id: "a3", start: at("17:00", DAY), reminded: at("20:00", "2026-11-25") });
    m.state.failing.add("a1");
    m.state.locked.add("a2");
    const failed: string[] = [];
    expect(await processDueActions(m.deps, at("16:00", DAY), { onError: (id) => failed.push(id) })).toEqual({ reminded: 0, requested: 1, expired: 0, failed: 1 });
    expect(failed).toEqual(["a1"]);
  });
});

describe("runDailyJobs (RF-5, RF-24, RF-25)", () => {
  it("resumen a las 08:00: cantidad, hora del primero y sin avisos; una vez por día", async () => {
    const m = memory();
    add(m, { id: "a1", start: at("10:00", DAY) });
    add(m, { id: "a2", start: at("16:00", DAY) });
    add(m, { id: "a3", start: at("17:00", DAY), status: "cancelled" });
    m.state.reachable.add("a2");
    expect(await runDailyJobs(m.deps, at("07:59", DAY))).toEqual({ summary: 0, unreachable: 0 });
    expect(await runDailyJobs(m.deps, at("08:00", DAY))).toEqual({ summary: 1, unreachable: 0 });
    expect(await runDailyJobs(m.deps, at("08:01", DAY))).toEqual({ summary: 0, unreachable: 0 });
    expect(m.state.notices).toEqual([
      expect.objectContaining({
        recipient: { to: "barber" },
        kind: "daily_summary",
        data: { count: 2, start: at("10:00", DAY), unreachableCount: 1 },
        url: `/colo?dia=${DAY}`,
        dedupeKey: `daily_summary:${DAY}`,
      }),
    ]);
  });

  it("caso 27: sin turnos no se envía; reloj detenido hasta las 09:10 sale igual; al día siguiente no", async () => {
    const empty = memory();
    expect(await runDailyJobs(empty.deps, at("08:00", DAY))).toMatchObject({ summary: 0 });
    expect(empty.state.notices).toEqual([]);
    const m = memory();
    add(m, { start: at("16:00", DAY) });
    expect(await runDailyJobs(m.deps, at("09:10", DAY))).toMatchObject({ summary: 1 });
    const late = memory();
    add(late, { start: at("16:00", DAY) });
    expect(await runDailyJobs(late.deps, at("00:05", "2026-11-27"))).toMatchObject({ summary: 0 });
  });

  it("RF-5: a las 20:00, los turnos de mañana de clientes sin avisos, un solo aviso que abre la agenda de mañana", async () => {
    const m = memory();
    add(m, { id: "a1", start: at("10:00", DAY) });
    add(m, { id: "a2", start: at("16:00", DAY) });
    add(m, { id: "a3", start: at("17:00", DAY) });
    m.state.reachable.add("a3");
    expect(await runDailyJobs(m.deps, at("20:00", "2026-11-25"))).toMatchObject({ unreachable: 1 });
    expect(await runDailyJobs(m.deps, at("20:30", "2026-11-25"))).toMatchObject({ unreachable: 0 });
    expect(m.state.notices.filter((n) => n.kind === "unreachable_tomorrow")).toEqual([
      expect.objectContaining({ data: { unreachableCount: 2 }, url: `/colo?dia=${DAY}`, dedupeKey: "unreachable_tomorrow:2026-11-25" }),
    ]);
  });

  it("todos reciben avisos: no hay aviso de las 20:00", async () => {
    const m = memory();
    add(m, { id: "a1", start: at("10:00", DAY) });
    m.state.reachable.add("a1");
    expect(await runDailyJobs(m.deps, at("20:00", "2026-11-25"))).toMatchObject({ unreachable: 0 });
  });
});

describe("salud del reloj (RF-29)", () => {
  it("tickHealth (va en cada agenda) lee sin abrir una transacción", async () => {
    const m = memory();
    const deps = { ...m.deps, transaction: () => Promise.reject(new Error("no debería abrir una transacción")) };
    expect(await tickHealth(deps, colo, at("10:00"))).toEqual({ stale: true });
  });

  it("touchTick guarda la corrida; tickHealth dice si está detenido (solo Colo)", async () => {
    const m = memory();
    expect(await tickHealth(m.deps, colo, at("10:00"))).toEqual({ stale: true });
    await touchTick(m.deps, at("10:00"));
    expect(await tickHealth(m.deps, colo, at("10:05"))).toEqual({ stale: false });
    expect(await tickHealth(m.deps, colo, at("10:06"))).toEqual({ stale: true });
    expect(await tickHealth(m.deps, lucas, at("10:06"))).toEqual({ stale: false });
  });
});
