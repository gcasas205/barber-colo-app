import { describe, expect, it, vi } from "vitest";
import { ACTION_MODE, openActionUrl, type NoticeAction } from "@/modules/notifications";
import { fakeSigner, memoryDeps, memoryNotifications } from "@/modules/notifications/application/memory-deps";
import type { NewNotification } from "@/modules/notifications";

vi.mock("server-only", () => ({}));
vi.mock("./notifications", () => ({ notificationsDeps: () => null }));
const { NOTICE_ACTIONS, REJECTED, runNoticeAction } = await import("./notice-actions");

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
  it("la 006 no registra handlers; release y reject nunca tienen", () => {
    expect(NOTICE_ACTIONS).toEqual({});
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
