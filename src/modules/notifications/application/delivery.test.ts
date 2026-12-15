import { describe, expect, it } from "vitest";
import { deliverPending } from "./delivery";
import { fakePush, fakeSigner, memoryDeps, memoryNotifications } from "./memory-deps";
import type { NewNotification } from "./ports";

// Spec 006, T3: envío por push con reintentos (RF-18 a RF-21, RF-24, casos 1, 2, 3, 12, 13 y 18).
const NOW = new Date("2026-12-14T15:00:00-03:00");
const START = new Date("2026-12-15T16:00:00-03:00");
const min = (n: number) => new Date(NOW.getTime() + n * 60_000);

const notice = (over: Partial<NewNotification> = {}): NewNotification => ({
  mailbox: { audience: "barber" },
  customerId: null,
  appointmentId: "a1",
  kind: "appointment_booked",
  title: "Nuevo turno",
  body: "Juan reservó Corte para mañana a las 16:00.",
  url: "/colo?dia=2026-12-15",
  actions: [],
  dedupeKey: `k-${Math.random()}`,
  urgent: false,
  createdAt: NOW,
  expiresAt: null,
  pushStatus: "pending",
  nextAttemptAt: NOW,
  ...over,
});

const colo1 = { userId: "u-colo", endpoint: "https://push.example.com/colo-1", p256dh: "k1", authSecret: "s1" };
const colo2 = { userId: "u-demo", endpoint: "https://push.example.com/colo-2", p256dh: "k2", authSecret: "s2" };
const lucas = { userId: "u-lucas", endpoint: "https://push.example.com/lucas", p256dh: "k3", authSecret: "s3" };

async function setup(respond?: Parameters<typeof fakePush>[0]) {
  const m = memoryNotifications({ appointments: new Map([["a1", { start: START, customerId: "lucas" }]]) });
  await m.tx.upsertSubscription({ ...colo1, audience: "barber", at: NOW });
  await m.tx.upsertSubscription({ ...lucas, audience: "customer", at: NOW });
  const push = fakePush(respond);
  return { m, push, deps: memoryDeps(m, push.sender) };
}

describe("deliverPending", () => {
  it("RF-18: manda el aviso con su texto, url y tag, y lo marca enviado", async () => {
    const { m, push, deps } = await setup();
    await m.tx.insert(notice());
    expect(await deliverPending(deps, NOW, 8000)).toMatchObject({ sent: 1, retried: 0, failed: 0 });
    expect(push.sent).toEqual([
      {
        endpoint: colo1.endpoint,
        payload: { id: "1", tag: "1", title: "Nuevo turno", body: "Juan reservó Corte para mañana a las 16:00.", url: "/colo?dia=2026-12-15", actions: [] },
        ttl: 86_400,
        urgency: "normal",
      },
    ]);
    expect(m.notices[0]).toMatchObject({ pushStatus: "sent", sentAt: NOW, nextAttemptAt: null });
    expect(m.subs.find((s) => s.endpoint === colo1.endpoint)?.lastSuccessAt).toEqual(NOW);
  });

  it("caso 3: Colo con dos celulares: llega a los dos; a un cliente, solo a los suyos", async () => {
    const { m, push, deps } = await setup();
    await m.tx.upsertSubscription({ ...colo2, audience: "barber", at: NOW });
    await m.tx.insert(notice());
    await m.tx.insert(notice({ mailbox: { audience: "customer", userId: "u-lucas" }, url: "/turnos" }));
    await deliverPending(deps, NOW, 8000);
    expect(push.sent.map((s) => s.endpoint).sort()).toEqual([colo1.endpoint, colo2.endpoint, lucas.endpoint].sort());
  });

  it("caso 1 y RF-19: con el servicio caído reintenta a los 1, 2, 5, 15 y 60 minutos y después queda 'failed'", async () => {
    const { m, push, deps } = await setup(() => 503);
    await m.tx.insert(notice());
    const tried: Date[] = [];
    let at = NOW;
    for (const wait of [1, 2, 5, 15, 60]) {
      await deliverPending(deps, at, 8000);
      tried.push(at);
      expect(m.notices[0]).toMatchObject({ pushStatus: "pending", lastError: "HTTP_503" });
      const next = m.notices[0]!.nextAttemptAt!;
      expect(next.getTime() - at.getTime()).toBe(wait * 60_000);
      // Antes de tiempo no lo toma.
      expect(await deliverPending(deps, new Date(next.getTime() - 1), 8000)).toMatchObject({ sent: 0, retried: 0 });
      at = next;
    }
    expect(await deliverPending(deps, at, 8000)).toMatchObject({ failed: 1 });
    expect(m.notices[0]).toMatchObject({ pushStatus: "failed", attempts: 5, nextAttemptAt: null });
    expect(push.sent).toHaveLength(6);
  });

  it("caso 1: cuando el servicio vuelve, sale en el reintento", async () => {
    let down = true;
    const { m, deps } = await setup(() => (down ? "network" : 201));
    await m.tx.insert(notice());
    await deliverPending(deps, NOW, 8000);
    expect(m.notices[0]).toMatchObject({ pushStatus: "pending", lastError: "NETWORK", attempts: 1 });
    down = false;
    await deliverPending(deps, min(1), 8000);
    expect(m.notices[0]).toMatchObject({ pushStatus: "sent", sentAt: min(1) });
  });

  it("caso 2 y RF-20: si la suscripción ya no existe la borra; sin otra, el aviso queda solo en la bandeja", async () => {
    const { m, deps } = await setup(() => 410);
    await m.tx.insert(notice());
    expect(await deliverPending(deps, NOW, 8000)).toMatchObject({ failed: 1, gone: 1 });
    expect(m.subs.map((s) => s.endpoint)).toEqual([lucas.endpoint]);
    expect(m.notices[0]).toMatchObject({ pushStatus: "failed", lastError: "HTTP_410" });
  });

  it("un error que no se reintenta (413) no borra la suscripción y suma un fallo", async () => {
    const { m, deps } = await setup(() => 413);
    await m.tx.insert(notice());
    await deliverPending(deps, NOW, 8000);
    expect(m.notices[0]).toMatchObject({ pushStatus: "failed", lastError: "HTTP_413" });
    expect(m.subs.find((s) => s.endpoint === colo1.endpoint)?.failures).toBe(1);
  });

  it("si un celular lo recibe y otro falla, cuenta como enviado", async () => {
    const { m, deps } = await setup((s) => (s.endpoint === colo1.endpoint ? 500 : 201));
    await m.tx.upsertSubscription({ ...colo2, audience: "barber", at: NOW });
    await m.tx.insert(notice());
    await deliverPending(deps, NOW, 8000);
    expect(m.notices[0]?.pushStatus).toBe("sent");
  });

  it("si ya no hay suscripciones (desactivó los avisos), queda 'skipped'", async () => {
    const { m, push, deps } = await setup();
    await m.tx.deleteSubscription(colo1.endpoint);
    await m.tx.insert(notice());
    expect(await deliverPending(deps, NOW, 8000)).toMatchObject({ skipped: 1 });
    expect(m.notices[0]?.pushStatus).toBe("skipped");
    expect(push.sent).toEqual([]);
  });

  it("caso 12 y RF-21: un pendiente que venció no se manda y queda 'expired'", async () => {
    const { m, push, deps } = await setup(() => 503);
    await m.tx.insert(notice({ expiresAt: min(2) }));
    await deliverPending(deps, NOW, 8000); // falla: reintento a +1
    await deliverPending(deps, min(1), 8000); // falla: reintento a +3
    expect(await deliverPending(deps, min(3), 8000)).toMatchObject({ expired: 1 });
    expect(m.notices[0]).toMatchObject({ pushStatus: "expired", nextAttemptAt: null });
    expect(push.sent).toHaveLength(2);
  });

  it("el push vive hasta el vencimiento y los urgentes salen con urgencia alta", async () => {
    const { m, push, deps } = await setup();
    await m.tx.insert(notice({ expiresAt: min(30), urgent: true }));
    await deliverPending(deps, NOW, 8000);
    expect(push.sent[0]).toMatchObject({ ttl: 1800, urgency: "high" });
  });

  it("caso 13: dos envíos a la vez mandan cada aviso una sola vez", async () => {
    const { m, push, deps } = await setup();
    for (let i = 0; i < 25; i++) await m.tx.insert(notice());
    const [a, b] = await Promise.all([deliverPending(deps, NOW, 8000), deliverPending(deps, NOW, 8000)]);
    expect(a.sent + b.sent).toBe(25);
    expect(push.sent).toHaveLength(25);
    expect(new Set(push.sent.map((s) => (s.payload as { id: string }).id)).size).toBe(25);
  });

  it("un error en un aviso no frena a los demás; el que falló se retoma en el tic siguiente", async () => {
    const { m, push, deps } = await setup((s) => {
      if (s.endpoint === lucas.endpoint) throw new Error("explotó");
      return 201;
    });
    await m.tx.insert(notice({ mailbox: { audience: "customer", userId: "u-lucas" } }));
    await m.tx.insert(notice());
    const r = await deliverPending(deps, NOW, 8000);
    expect(r).toMatchObject({ sent: 1, retried: 1 });
    expect(push.sent.map((s) => s.endpoint)).toEqual([colo1.endpoint]);
    expect(m.notices[0]).toMatchObject({ pushStatus: "pending", lastError: "NETWORK" });
  });

  it("con el presupuesto agotado no toma más tandas; lo que queda sale en el tic siguiente", async () => {
    const { m, deps } = await setup();
    for (let i = 0; i < 15; i++) await m.tx.insert(notice());
    const slow = { ...deps, elapsedMs: (() => { let t = 0; return () => (t += 5000); })() };
    expect((await deliverPending(slow, NOW, 8000)).sent).toBe(10);
    expect(m.notices.filter((n) => n.pushStatus === "pending")).toHaveLength(5);
    expect((await deliverPending(deps, NOW, 8000)).sent).toBe(5);
  });

  it("caso 18: sin claves de push no hace nada (los avisos quedan en la bandeja)", async () => {
    const { m } = await setup();
    await m.tx.insert(notice());
    expect(await deliverPending(memoryDeps(m, null), NOW, 8000)).toEqual({ sent: 0, retried: 0, failed: 0, expired: 0, skipped: 0, gone: 0 });
    expect(m.notices[0]?.pushStatus).toBe("pending");
  });
});

describe("botones del push (RF-37 a RF-40)", () => {
  it("'Cancelar turno' abre la app en la cancelación, sin token; una acción directa lleva token hasta el inicio del turno", async () => {
    const { m, push, deps } = await setup();
    await m.tx.insert(notice({ mailbox: { audience: "customer", userId: "u-lucas" }, actions: ["confirm", "cancel"], url: "/turnos" }));
    await deliverPending(deps, NOW, 8000);
    expect((push.sent[0]?.payload as { actions: unknown }).actions).toEqual([
      { action: "confirm", title: "Confirmar", mode: "direct", token: fakeSigner.sign({ n: "1", a: "confirm", u: "u-lucas", e: START.getTime() }) },
      { action: "cancel", title: "Cancelar turno", mode: "open", url: "/turnos?cancelar=a1" },
    ]);
  });

  it("el token de Colo es del usuario de cada celular y vence con el aviso si es antes", async () => {
    const { m, push, deps } = await setup();
    await m.tx.upsertSubscription({ ...colo2, audience: "barber", at: NOW });
    await m.tx.insert(notice({ actions: ["keep", "release"], expiresAt: min(30) }));
    await deliverPending(deps, NOW, 8000);
    const tokens = push.sent.map((s) => (s.payload as { actions: { token?: string; url?: string }[] }).actions);
    expect(tokens).toContainEqual([
      { action: "keep", title: "Mantener", mode: "direct", token: fakeSigner.sign({ n: "1", a: "keep", u: "u-demo", e: min(30).getTime() }) },
      { action: "release", title: "Liberar", mode: "open", url: "/colo?dia=2026-12-15&liberar=a1" },
    ]);
    expect(tokens).toContainEqual([expect.objectContaining({ token: fakeSigner.sign({ n: "1", a: "keep", u: "u-colo", e: min(30).getTime() }) }), expect.anything()]);
  });

  it("sin turno o sin secreto de acciones, los botones que no se pueden armar no salen", async () => {
    const { m, push } = await setup();
    const deps = memoryDeps(m, push.sender, null);
    await m.tx.insert(notice({ mailbox: { audience: "customer", userId: "u-lucas" }, actions: ["confirm", "cancel"] }));
    await m.tx.insert(notice({ mailbox: { audience: "customer", userId: "u-lucas" }, appointmentId: null, actions: ["cancel"] }));
    await deliverPending(deps, NOW, 8000);
    expect(push.sent.map((s) => (s.payload as { actions: { action: string }[] }).actions.map((a) => a.action))).toEqual([["cancel"], []]);
  });
});
