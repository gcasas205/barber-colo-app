import { describe, expect, it } from "vitest";
import type { Actor } from "@/modules/identity";
import { getInbox, markInboxRead, unreadCount } from "./inbox";
import { memoryDeps, memoryNotifications } from "./memory-deps";
import type { NewNotification } from "./ports";

// Spec 006, T3: bandeja (RF-14, RF-15, RF-17, DA-8).
const NOW = new Date("2026-12-14T15:00:00-03:00");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const DAY = 24 * 60;

const lucas: Actor = { kind: "customer", userId: "u-lucas", customerId: "lucas", profileComplete: true, demo: false };
const colo: Actor = { kind: "barber", userId: "u-colo", demo: false };
const demo: Actor = { kind: "barber", userId: "u-demo", demo: true };

const n = (key: string, over: Partial<NewNotification>): NewNotification => ({
  mailbox: { audience: "customer", userId: "u-lucas" },
  customerId: null,
  appointmentId: null,
  kind: "test",
  title: `Título ${key}`,
  body: "Texto",
  url: "/turnos",
  actions: [],
  dedupeKey: key,
  urgent: false,
  createdAt: NOW,
  expiresAt: null,
  pushStatus: "skipped",
  nextAttemptAt: null,
  ...over,
});

async function setup() {
  const m = memoryNotifications();
  await m.tx.insert(n("viejo", { createdAt: ago(91 * DAY) }));
  await m.tx.insert(n("fallido", { createdAt: ago(10) }));
  await m.tx.insert(n("vencido", { createdAt: ago(5), expiresAt: ago(1), actions: ["confirm"] }));
  await m.tx.insert(n("nuevo", { createdAt: ago(1) }));
  await m.tx.insert(n("colo", { mailbox: { audience: "barber" }, createdAt: ago(2) }));
  await m.tx.insert(n("otro", { mailbox: { audience: "customer", userId: "u-otro" } }));
  await m.tx.markFinal("2", "failed", "HTTP_503");
  return { m, deps: memoryDeps(m, null) };
}

describe("bandeja", () => {
  it("la cuenta de la campana (va en cada pantalla) se lee sin abrir una transacción", async () => {
    const { m } = await setup();
    const deps = { ...memoryDeps(m, null), transaction: () => Promise.reject(new Error("no debería abrir una transacción")) };
    expect(await unreadCount(deps, lucas, NOW)).toBe(3);
  });

  it("con límite trae solo los últimos (la ventana de la campana), sin pasar el tope de la bandeja", async () => {
    const { deps } = await setup();
    const r = await getInbox(deps, lucas, NOW, 2);
    expect(r.ok && r.value.map((i) => i.title)).toEqual(["Título nuevo", "Título vencido"]);
    const all = await getInbox(deps, lucas, NOW, 100_000);
    expect(all.ok && all.value).toHaveLength(3);
  });

  it("RF-14 y RF-17: los propios de los últimos 90 días, del más nuevo al más viejo, con su estado", async () => {
    const { deps } = await setup();
    const r = await getInbox(deps, lucas, NOW);
    expect(r.ok && r.value.map((i) => [i.title, i.state, i.unread])).toEqual([
      ["Título nuevo", null, true],
      ["Título vencido", "expired", true],
      ["Título fallido", "undelivered", true],
    ]);
  });

  it("DA-10: Colo demo y Colo comparten la bandeja de Colo; un cliente no la ve", async () => {
    const { deps } = await setup();
    const a = await getInbox(deps, colo, NOW);
    const b = await getInbox(deps, demo, NOW);
    expect(a.ok && a.value.map((i) => i.title)).toEqual(["Título colo"]);
    expect(b).toEqual(a);
  });

  it("RF-14: la cantidad de no leídos; RF-15: al abrir se marcan leídos solo los propios", async () => {
    const { m, deps } = await setup();
    expect(await unreadCount(deps, lucas, NOW)).toBe(3);
    expect(await unreadCount(deps, colo, NOW)).toBe(1);
    // Lucas intenta marcar uno de Colo: no cambia.
    expect(await markInboxRead(deps, lucas, ["2", "4", "5"], NOW)).toEqual({ ok: true, value: undefined });
    expect(await unreadCount(deps, lucas, NOW)).toBe(1);
    expect(await unreadCount(deps, colo, NOW)).toBe(1);
    expect(m.notices.find((x) => x.id === "2")?.readAt).toEqual(NOW);
    const r = await getInbox(deps, lucas, NOW);
    expect(r.ok && r.value.map((i) => i.unread)).toEqual([false, true, false]);
  });

  it("sin sesión: nada", async () => {
    const { deps } = await setup();
    const none: Actor = { kind: "none", reason: "no_session" };
    expect(await getInbox(deps, none, NOW)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await unreadCount(deps, none, NOW)).toBe(0);
    expect(await markInboxRead(deps, none, ["1"], NOW)).toEqual({ ok: false, error: "NOT_ALLOWED" });
  });

  it("ids que no son números se ignoran (llegan del navegador)", async () => {
    const { m, deps } = await setup();
    await markInboxRead(deps, lucas, ["x", "", "4"], NOW);
    expect(m.notices.filter((x) => x.readAt).map((x) => x.id)).toEqual(["4"]);
  });
});
