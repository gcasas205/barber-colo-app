import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ deliverPending: vi.fn(), deps: vi.fn(), touchTick: vi.fn(), processDueActions: vi.fn(), runDailyJobs: vi.fn(), expirePendingApprovals: vi.fn(), birthday: vi.fn() }));
vi.mock("@/modules/notifications", () => ({ deliverPending: m.deliverPending }));
vi.mock("@/modules/appointments", () => ({
  touchTick: m.touchTick,
  processDueActions: m.processDueActions,
  runDailyJobs: m.runDailyJobs,
  expirePendingApprovals: m.expirePendingApprovals,
}));
vi.mock("./notifications", () => ({ notificationsDeps: m.deps, DELIVERY_BUDGET_MS: 8000 }));
vi.mock("./appointments", () => ({ appointmentsDeps: () => "turnos" }));
vi.mock("./birthday", () => ({ runBirthdayStep: m.birthday }));

const { runTick, TICK_STEPS, deliverPendingStep, birthdayNoticesStep } = await import("./tick");
const NOW = new Date("2026-12-15T10:00:00-03:00");

describe("reloj de cada minuto (spec 006, RF-46)", () => {
  it("deliverPendingStep va último en TICK_STEPS", () => {
    expect(TICK_STEPS.at(-1)).toBe(deliverPendingStep);
  });

  it("spec 007: touchTick → processDueActions → runDailyJobs → deliverPending", async () => {
    expect(TICK_STEPS.map((s) => s.name)).toEqual(["touchTick", "processDueActions", "runDailyJobs", "expirePendingApprovals", "birthdayNotices", "deliverPending"]);
    m.processDueActions.mockImplementation(async (_d, _n, opts) => (opts.onError("a1", Object.assign(new Error("Juan"), { code: "23505" })), { reminded: 1, requested: 0, expired: 0, failed: 1 }));
    m.runDailyJobs.mockResolvedValue({ summary: 1, unreachable: 0 });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    m.expirePendingApprovals.mockImplementation(async (_d, _n, opts) => (opts.onError("a2", Object.assign(new Error("Ana"), { code: "40001" })), { expired: 2, failed: 1 }));
    const out = await runTick(NOW, TICK_STEPS.slice(0, 4));
    expect(out).toEqual({
      touchTick: { ok: 1 },
      processDueActions: { reminded: 1, requested: 0, expired: 0, failed: 1 },
      runDailyJobs: { summary: 1, unreachable: 0 },
      expirePendingApprovals: { expired: 2, failed: 1 },
    });
    expect(m.expirePendingApprovals).toHaveBeenCalledWith("turnos", NOW, expect.anything());
    expect(JSON.stringify(warn.mock.calls)).toContain("40001");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("Ana");
    expect(m.touchTick).toHaveBeenCalledWith("turnos", NOW);
    expect(m.processDueActions).toHaveBeenCalledWith("turnos", NOW, expect.anything());
    expect(JSON.stringify(warn.mock.calls)).toContain("23505");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("Juan");
    warn.mockRestore();
  });

  it("spec 009, RF-35: el aviso de cumpleaños va antes de deliverPending, que manda en el mismo minuto lo que crea", () => {
    const names = TICK_STEPS.map((s) => s.name);
    expect(names.indexOf("birthdayNotices")).toBeGreaterThan(-1);
    expect(names.indexOf("birthdayNotices")).toBeLessThan(names.indexOf("deliverPending"));
    expect(TICK_STEPS).toContain(birthdayNoticesStep);
  });

  it("spec 009: el paso de cumpleaños llama a runBirthdayStep con la hora del reloj y devuelve sus contadores", async () => {
    m.birthday.mockResolvedValue({ sent: 3 });
    expect(await birthdayNoticesStep.run(NOW, 5000)).toEqual({ sent: 3 });
    expect(m.birthday).toHaveBeenCalledWith(NOW);
  });

  it("spec 009: si el paso de cumpleaños falla, los siguientes igual corren (caso 22 de la 006)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    m.birthday.mockRejectedValue(Object.assign(new Error("Ana Gómez nació el 12/3"), { code: "23505" }));
    const last = vi.fn(async () => ({ sent: 1 }));
    const out = await runTick(NOW, [birthdayNoticesStep, { name: "envio", run: last }]);
    expect(out).toEqual({ birthdayNotices: { error: 1 }, envio: { sent: 1 } });
    expect(last).toHaveBeenCalledOnce();
    expect(JSON.stringify(warn.mock.calls)).toContain("23505");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("Ana Gómez");
    warn.mockRestore();
  });

  it("corre los pasos en orden y responde solo sus contadores", async () => {
    const order: string[] = [];
    const steps = [
      { name: "a", run: async () => (order.push("a"), { hechos: 2 }) },
      { name: "b", run: async () => (order.push("b"), { hechos: 0 }) },
    ];
    expect(await runTick(NOW, steps)).toEqual({ a: { hechos: 2 }, b: { hechos: 0 } });
    expect(order).toEqual(["a", "b"]);
  });

  it("caso 22: un paso que lanza se registra con código y no frena a los siguientes", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const last = vi.fn(async () => ({ sent: 1 }));
    const r = await runTick(NOW, [
      { name: "roto", run: async () => { throw Object.assign(new Error("dato personal"), { code: "XX000" }); } },
      { name: "envio", run: last },
    ]);
    expect(r).toEqual({ roto: { error: 1 }, envio: { sent: 1 } });
    expect(last).toHaveBeenCalledOnce();
    expect(JSON.stringify(warn.mock.calls)).not.toContain("dato personal");
    expect(JSON.stringify(warn.mock.calls)).toContain("XX000");
    warn.mockRestore();
  });

  it("cada paso recibe el presupuesto que queda (y nunca negativo)", async () => {
    let t = 0;
    const clock = () => t;
    const seen: number[] = [];
    await runTick(
      NOW,
      [
        { name: "lento", run: async (_n, b) => { seen.push(b); t += 9000; return {}; } },
        { name: "ultimo", run: async (_n, b) => (seen.push(b), {}) },
      ],
      8000,
      clock,
    );
    expect(seen).toEqual([8000, 0]);
  });

  it("caso 23: deliverPendingStep usa las dependencias de avisos y devuelve sus contadores", async () => {
    m.deps.mockReturnValue("deps");
    m.deliverPending.mockResolvedValue({ sent: 0, retried: 0, failed: 0, expired: 0, skipped: 0, gone: 0 });
    expect(await deliverPendingStep.run(NOW, 5000)).toEqual({ sent: 0, retried: 0, failed: 0, expired: 0, skipped: 0, gone: 0 });
    expect(m.deliverPending).toHaveBeenCalledWith("deps", NOW, 5000);
  });
});
