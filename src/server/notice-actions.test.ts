import { describe, expect, it, vi } from "vitest";
import { ACTION_MODE, openActionUrl, type NoticeAction } from "@/modules/notifications";
import { fakeSigner, memoryDeps, memoryNotifications } from "@/modules/notifications/application/memory-deps";
import type { NewNotification } from "@/modules/notifications";
import { at, lucas, memory } from "@/modules/appointments/application/memory-deps";
import { FRESH_MARKS } from "@/modules/appointments/application/ports";

vi.mock("server-only", () => ({}));
vi.mock("./notifications", () => ({ notificationsDeps: () => null }));
vi.mock("./appointments", () => ({ appointmentsDeps: () => null }));
const { NOTICE_ACTIONS, REJECTED, runNoticeAction, confirmHandler, keepHandler, approveHandler } = await import("./notice-actions");

// Spec 006, T7: acciones desde la notificación (RF-38 a RF-40, RF-43, casos 7 a 10).
const NOW = new Date("2026-12-15T10:00:00-03:00");
const LATER = new Date(NOW.getTime() + 3_600_000);
const PHONE = "https://push.example.com/lucas";

const notice = (actions: NoticeAction[]): NewNotification => ({
  mailbox: { audience: "customer", userId: "u-lucas" },
  customerId: "lucas",
  appointmentId: "a1",
  kind: "test",
  title: "Pedido",
  body: "Texto",
  url: "/turnos",
  actions,
  dedupeKey: `k-${Math.random()}`,
  urgent: false,
  createdAt: NOW,
  expiresAt: LATER,
  pushStatus: "skipped",
  nextAttemptAt: null,
});
const token = (a: string, e = LATER.getTime()) => fakeSigner.sign({ n: "1", a, u: "u-lucas", e });

async function setup(actions: NoticeAction[] = ["confirm", "cancel"]) {
  const m = memoryNotifications();
  await m.tx.upsertSubscription({ userId: "u-lucas", audience: "customer", endpoint: PHONE, p256dh: "k", authSecret: "s", at: NOW });
  await m.tx.insert(notice(actions));
  return memoryDeps(m, null);
}

const confirmed = { done: true as const, title: "Listo", body: "Confirmaste tu turno.", url: "/turnos" };

describe("registro de acciones (plan §4)", () => {
  it("la 007 registra confirm y keep; release y reject nunca tienen (abren la app)", () => {
    // Spec 008 (RF-32): Aprobar es directa; Rechazar abre la agenda (caso 23), nunca tiene handler.
    expect(Object.keys(NOTICE_ACTIONS).sort()).toEqual(["approve", "confirm", "keep"]);
    expect(ACTION_MODE.reject).toBe("open");
    expect(openActionUrl("reject", "a1", "barber", new Date("2026-11-25T18:00:00-03:00"))).toBe("/colo?dia=2026-11-25&rechazar=a1");
    expect(ACTION_MODE.release).toBe("open");
    expect(openActionUrl("release", "a1", "barber", new Date("2026-11-25T15:40:00-03:00"))).toBe("/colo?dia=2026-11-25&liberar=a1");
  });

  it("casos 8 a 10: 'Cancelar turno' abre la cancelación de la app, nunca cancela con un toque", () => {
    expect(ACTION_MODE.cancel).toBe("open");
    expect(openActionUrl("cancel", "a1", "customer", NOW)).toBe("/turnos?cancelar=a1");
  });
});

describe("runNoticeAction", () => {
  it("caso 7: con un handler, la acción se ejecuta una sola vez", async () => {
    const deps = await setup();
    const handler = vi.fn(async () => confirmed);
    const body = { token: token("confirm"), endpoint: PHONE };
    expect(await runNoticeAction(body, NOW, deps, { confirm: handler })).toEqual(confirmed);
    expect(handler).toHaveBeenCalledWith({ action: "confirm", userId: "u-lucas", audience: "customer", appointmentId: "a1", now: NOW });
    expect(await runNoticeAction(body, NOW, deps, { confirm: handler })).toEqual(REJECTED);
    expect(handler).toHaveBeenCalledOnce();
  });

  it("misma respuesta para token inválido, vencido, de otro celular, de una acción 'open' o sin handler", async () => {
    const deps = await setup();
    const handler = vi.fn(async () => confirmed);
    const reg = { confirm: handler };
    expect(await runNoticeAction({ token: "basura", endpoint: PHONE }, NOW, deps, reg)).toEqual(REJECTED);
    expect(await runNoticeAction({ token: token("confirm"), endpoint: PHONE }, LATER, deps, reg)).toEqual(REJECTED);
    expect(await runNoticeAction({ token: token("confirm"), endpoint: "https://push.example.com/otro" }, NOW, deps, reg)).toEqual(REJECTED);
    expect(await runNoticeAction({ token: token("cancel"), endpoint: PHONE }, NOW, deps, reg)).toEqual(REJECTED);
    expect(handler).not.toHaveBeenCalled();
    expect(await runNoticeAction({ token: token("confirm"), endpoint: PHONE }, NOW, deps, {})).toEqual(REJECTED);
  });

  it("un handler que dice que ya no corresponde abre la app donde indica (RF-39)", async () => {
    const deps = await setup();
    expect(await runNoticeAction({ token: token("confirm"), endpoint: PHONE }, NOW, deps, { confirm: async () => ({ done: false, url: "/turnos" }) })).toEqual({
      done: false,
      url: "/turnos",
    });
  });

  it("un handler que lanza responde igual que un rechazo y registra solo un código", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = await setup();
    const boom = async () => {
      throw Object.assign(new Error("dato personal"), { code: "XX000" });
    };
    expect(await runNoticeAction({ token: token("confirm"), endpoint: PHONE }, NOW, deps, { confirm: boom })).toEqual(REJECTED);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("dato personal");
    warn.mockRestore();
  });
});

// Spec 007, T5: Confirmar y Mantener desde la notificación (RF-11, RF-17, RF-33).
describe("handlers de la 007", () => {
  const turno = (status: "reserved" | "unconfirmed" | "confirmed" | "pending_approval", customerId = "c1") => {
    const m = memory();
    const bookedAt = at("09:00", "2026-11-20");
    m.state.appts.push({ id: "a1", customerId, customerName: m.state.customers.get(customerId)!.name, serviceId: "1", serviceName: "Corte", start: at("16:00"), end: at("16:30"), status, priceCents: 1_800_000, customerReschedules: 0, bookedAt, ...FRESH_MARKS(bookedAt), confirmationRequestedAt: at("15:00") });
    m.state.events.push({ id: "1", appointmentId: "a1", at: bookedAt, actor: "customer", actorUserId: "u1", kind: "booked", from: null, to: null, late: false, reason: null });
    return m;
  };
  const ctx = (action: "confirm" | "keep" | "approve", now: Date) =>
    action === "confirm"
      ? { action, userId: "u1", audience: "customer" as const, appointmentId: "a1", now }
      : { action, userId: "colo", audience: "barber" as const, appointmentId: "a1", now };
  const asLucas = async () => lucas;

  it("confirmar en la ventana: hecho, con el texto del resultado (una vez)", async () => {
    const m = turno("reserved");
    const confirm = confirmHandler(() => m.deps, asLucas);
    expect(await confirm(ctx("confirm", at("15:10")))).toEqual({ done: true, title: "Listo", body: "Confirmaste tu turno de hoy a las 16:00.", url: "/turnos" });
    expect(m.state.appts[0]!.status).toBe("confirmed");
    // Ya confirmado: no cambió nada, abre la app.
    expect(await confirm(ctx("confirm", at("15:11")))).toEqual({ done: false, url: "/turnos" });
  });

  it("persona a cargo: 'Confirmaste el turno de Tomi'", async () => {
    const m = turno("reserved", "c3");
    expect(await confirmHandler(() => m.deps, asLucas)(ctx("confirm", at("15:10")))).toMatchObject({ done: true, body: "Confirmaste el turno de Tomi de hoy a las 16:00." });
  });

  it("tarde o empezado: no se hace desde la notificación (abre la app, donde está 'Voy igual')", async () => {
    const late = turno("reserved");
    expect(await confirmHandler(() => late.deps, asLucas)(ctx("confirm", at("15:31")))).toEqual({ done: false, url: "/turnos" });
    expect(late.state.appts[0]!.status).toBe("reserved");
    const started = turno("reserved");
    expect(await confirmHandler(() => started.deps, asLucas)(ctx("confirm", at("16:00")))).toEqual({ done: false, url: "/turnos" });
  });

  it("sin cliente para ese usuario: abre la app", async () => {
    const m = turno("reserved");
    expect(await confirmHandler(() => m.deps, async () => null)(ctx("confirm", at("15:10")))).toEqual({ done: false, url: "/turnos" });
  });

  it("mantener un SinConfirmar: hecho; empezado o ya decidido abre la agenda de ese día", async () => {
    const m = turno("unconfirmed");
    const keep = keepHandler(() => m.deps);
    expect(await keep(ctx("keep", at("15:40")))).toEqual({ done: true, title: "Listo", body: "Mantuviste el turno de Lucas de las 16:00.", url: "/colo?dia=2026-11-25" });
    expect(await keep(ctx("keep", at("15:41")))).toEqual({ done: false, url: "/colo" });
    const started = turno("unconfirmed");
    expect(await keepHandler(() => started.deps)(ctx("keep", at("16:00")))).toEqual({ done: false, url: "/colo" });
  });

  it("spec 008: Aprobar desde la notificación una vez; vencida o ya decidida abre la agenda de ese día (RF-32, caso 24)", async () => {
    const m = turno("pending_approval");
    const approve = approveHandler(() => m.deps);
    expect(await approve(ctx("approve", at("14:00")))).toEqual({ done: true, title: "Listo", body: "Aprobaste el turno de Lucas de las 16:00.", url: "/colo?dia=2026-11-25" });
    expect(m.state.appts[0]!.status).toBe("reserved");
    expect(await approve(ctx("approve", at("14:01")))).toEqual({ done: false, url: "/colo?dia=2026-11-25" });
    const late = turno("pending_approval");
    expect(await approveHandler(() => late.deps)(ctx("approve", at("15:00")))).toEqual({ done: false, url: "/colo?dia=2026-11-25" });
    expect(late.state.appts[0]!.status).toBe("rejected");
  });
});
