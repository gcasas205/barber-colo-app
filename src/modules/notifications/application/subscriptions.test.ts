import { describe, expect, it } from "vitest";
import type { Actor } from "@/modules/identity";
import { fakePush, memoryDeps, memoryNotifications } from "./memory-deps";
import { subscribe, unsubscribe } from "./subscriptions";

// Spec 006, T3: activar y desactivar avisos en un celular (RF-6, RF-10 a RF-12, casos 11 y 18).
const NOW = new Date("2026-12-14T15:00:00-03:00");
const lucas: Actor = { kind: "customer", userId: "u-lucas", customerId: "lucas", profileComplete: true, demo: false };
const ana: Actor = { kind: "customer", userId: "u-ana", customerId: null, profileComplete: false, demo: false };
const guest: Actor = { kind: "guest", userId: "u-guest", customerId: null };
const colo: Actor = { kind: "barber", userId: "u-colo", demo: false };
const browser = (endpoint = "https://fcm.googleapis.com/fcm/send/abc") => ({ endpoint, keys: { p256dh: "BClave", auth: "secreto" } });

function setup() {
  const m = memoryNotifications();
  return { m, deps: memoryDeps(m, fakePush().sender) };
}

describe("subscribe (RF-6)", () => {
  it("guarda la suscripción con la audiencia que sale de la sesión, nunca del navegador", async () => {
    const { m, deps } = setup();
    expect(await subscribe(deps, lucas, browser("https://push.example.com/1"), NOW)).toEqual({ ok: true, value: undefined });
    expect(await subscribe(deps, guest, browser("https://push.example.com/2"), NOW)).toEqual({ ok: true, value: undefined });
    expect(await subscribe(deps, colo, browser("https://push.example.com/3"), NOW)).toEqual({ ok: true, value: undefined });
    expect(m.subs.map((s) => [s.userId, s.audience, s.endpoint, s.p256dh, s.authSecret])).toEqual([
      ["u-lucas", "customer", "https://push.example.com/1", "BClave", "secreto"],
      ["u-guest", "customer", "https://push.example.com/2", "BClave", "secreto"],
      ["u-colo", "barber", "https://push.example.com/3", "BClave", "secreto"],
    ]);
  });

  it("un cliente con cuenta sin perfil completo también puede", async () => {
    const { m, deps } = setup();
    expect((await subscribe(deps, ana, browser(), NOW)).ok).toBe(true);
    expect(m.subs).toHaveLength(1);
  });

  it("RF-12: el mismo celular con otra sesión queda solo en la sesión nueva", async () => {
    const { m, deps } = setup();
    await subscribe(deps, lucas, browser(), NOW);
    await subscribe(deps, colo, browser(), NOW);
    expect(m.subs.map((s) => [s.userId, s.audience])).toEqual([["u-colo", "barber"]]);
  });

  it("sin sesión, no; con datos que no son de un servicio de push, tampoco", async () => {
    const { m, deps } = setup();
    expect(await subscribe(deps, { kind: "none", reason: "no_session" }, browser(), NOW)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await subscribe(deps, lucas, browser("http://push.example.com/1"), NOW)).toEqual({ ok: false, error: "INVALID" });
    expect(await subscribe(deps, lucas, browser(`https://push.example.com/${"x".repeat(1000)}`), NOW)).toEqual({ ok: false, error: "INVALID" });
    expect(await subscribe(deps, lucas, { endpoint: "https://push.example.com/1", keys: { p256dh: "", auth: "s" } }, NOW)).toEqual({ ok: false, error: "INVALID" });
    expect(await subscribe(deps, lucas, { endpoint: "https://push.example.com/1", keys: { p256dh: "k", auth: "s".repeat(101) } }, NOW)).toEqual({ ok: false, error: "INVALID" });
    expect(m.subs).toEqual([]);
  });

  it("caso 18: sin claves de push no se puede activar", async () => {
    const m = memoryNotifications();
    expect(await subscribe(memoryDeps(m, null), lucas, browser(), NOW)).toEqual({ ok: false, error: "OFF" });
    expect(m.subs).toEqual([]);
  });
});

describe("unsubscribe (RF-10, RF-11)", () => {
  it("caso 11: al cerrar sesión se borra la suscripción de ese celular; la persona nueva tiene que activar", async () => {
    const { m, deps } = setup();
    await subscribe(deps, lucas, browser(), NOW);
    expect(await unsubscribe(deps, lucas, browser().endpoint)).toEqual({ ok: true, value: undefined });
    expect(m.subs).toEqual([]);
    expect(await m.tx.hasSubscriptions({ audience: "customer", userId: "u-ana" })).toBe(false);
  });

  it("no borra la suscripción de otra persona", async () => {
    const { m, deps } = setup();
    await subscribe(deps, colo, browser(), NOW);
    await unsubscribe(deps, lucas, browser().endpoint);
    expect(m.subs).toHaveLength(1);
  });

  it("anda aunque no haya claves de push (para poder desactivar igual)", async () => {
    const m = memoryNotifications();
    await m.tx.upsertSubscription({ userId: "u-lucas", audience: "customer", endpoint: browser().endpoint, p256dh: "k", authSecret: "s", at: NOW });
    expect((await unsubscribe(memoryDeps(m, null), lucas, browser().endpoint)).ok).toBe(true);
    expect(m.subs).toEqual([]);
    expect(await unsubscribe(memoryDeps(m, null), { kind: "none", reason: "no_session" }, "x")).toEqual({ ok: false, error: "NOT_ALLOWED" });
  });
});
