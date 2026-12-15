import { describe, expect, it } from "vitest";
import { useNoticeAction } from "./actions";
import { fakeSigner, memoryDeps, memoryNotifications } from "./memory-deps";
import type { NewNotification } from "./ports";

// Spec 006, T3: acciones directas desde la notificación (RF-38 a RF-40, caso 7).
const NOW = new Date("2026-12-14T15:00:00-03:00");
const LATER = new Date(NOW.getTime() + 3_600_000);

const notice = (over: Partial<NewNotification> = {}): NewNotification => ({
  mailbox: { audience: "customer", userId: "u-lucas" },
  customerId: "lucas",
  appointmentId: "a1",
  kind: "test",
  title: "Pedido",
  body: "Texto",
  url: "/turnos",
  actions: ["confirm", "cancel"],
  dedupeKey: `k-${Math.random()}`,
  urgent: false,
  createdAt: NOW,
  expiresAt: LATER,
  pushStatus: "skipped",
  nextAttemptAt: null,
  ...over,
});

const LUCAS_PHONE = "https://push.example.com/lucas";
const COLO_PHONE = "https://push.example.com/colo";
const token = (a: string, u = "u-lucas", n = "1", e = LATER.getTime()) => fakeSigner.sign({ n, a, u, e });

async function setup() {
  const m = memoryNotifications();
  await m.tx.upsertSubscription({ userId: "u-lucas", audience: "customer", endpoint: LUCAS_PHONE, p256dh: "k", authSecret: "s", at: NOW });
  await m.tx.upsertSubscription({ userId: "u-colo", audience: "barber", endpoint: COLO_PHONE, p256dh: "k", authSecret: "s", at: NOW });
  await m.tx.insert(notice());
  return { m, deps: memoryDeps(m, null) };
}

describe("useNoticeAction", () => {
  it("caso 7: la acción vale una sola vez", async () => {
    const { m, deps } = await setup();
    expect(await useNoticeAction(deps, token("confirm"), LUCAS_PHONE, NOW)).toEqual({
      ok: true,
      value: { action: "confirm", appointmentId: "a1", userId: "u-lucas", audience: "customer" },
    });
    expect(m.notices[0]?.actionUsedAt).toEqual(NOW);
    expect(await useNoticeAction(deps, token("confirm"), LUCAS_PHONE, NOW)).toEqual({ ok: false, error: "INVALID" });
  });

  it("Colo: el token es del usuario de ese celular de Colo", async () => {
    const { m, deps } = await setup();
    await m.tx.insert(notice({ mailbox: { audience: "barber" }, actions: ["keep", "release"] }));
    expect(await useNoticeAction(deps, token("keep", "u-colo", "2"), COLO_PHONE, NOW)).toEqual({
      ok: true,
      value: { action: "keep", appointmentId: "a1", userId: "u-colo", audience: "barber" },
    });
  });

  it("RF-40: con el celular de otro, con otra acción, vencida o sin turno, no vale", async () => {
    const { m, deps } = await setup();
    expect(await useNoticeAction(deps, token("confirm"), COLO_PHONE, NOW)).toEqual({ ok: false, error: "INVALID" });
    expect(await useNoticeAction(deps, token("confirm"), "https://push.example.com/nadie", NOW)).toEqual({ ok: false, error: "INVALID" });
    expect(await useNoticeAction(deps, token("keep"), LUCAS_PHONE, NOW)).toEqual({ ok: false, error: "INVALID" });
    expect(await useNoticeAction(deps, token("confirm"), LUCAS_PHONE, LATER)).toEqual({ ok: false, error: "INVALID" });
    // Un token de Lucas para un aviso de Colo.
    await m.tx.insert(notice({ mailbox: { audience: "barber" }, actions: ["keep"] }));
    expect(await useNoticeAction(deps, token("keep", "u-lucas", "2"), LUCAS_PHONE, NOW)).toEqual({ ok: false, error: "INVALID" });
    // Sin turno no hay a qué aplicarla.
    await m.tx.insert(notice({ appointmentId: null }));
    expect(await useNoticeAction(deps, token("confirm", "u-lucas", "3"), LUCAS_PHONE, NOW)).toEqual({ ok: false, error: "INVALID" });
    expect(m.notices.filter((n) => n.actionUsedAt !== null)).toEqual([]);
  });

  it("el aviso venció aunque el token no: no vale", async () => {
    const { m, deps } = await setup();
    await m.tx.insert(notice({ expiresAt: NOW }));
    expect(await useNoticeAction(deps, token("confirm", "u-lucas", "2"), LUCAS_PHONE, NOW)).toEqual({ ok: false, error: "INVALID" });
  });

  it("DA-2: las acciones que abren la app ('Cancelar turno') nunca se ejecutan por acá", async () => {
    const { m, deps } = await setup();
    expect(await useNoticeAction(deps, token("cancel"), LUCAS_PHONE, NOW)).toEqual({ ok: false, error: "INVALID" });
    expect(await useNoticeAction(deps, token("borrar"), LUCAS_PHONE, NOW)).toEqual({ ok: false, error: "INVALID" });
    expect(m.notices[0]?.actionUsedAt).toBeNull();
  });

  it("token falso o sin secreto de acciones: no vale", async () => {
    const { m, deps } = await setup();
    expect(await useNoticeAction(deps, "basura", LUCAS_PHONE, NOW)).toEqual({ ok: false, error: "INVALID" });
    expect(await useNoticeAction(memoryDeps(m, null, null), token("confirm"), LUCAS_PHONE, NOW)).toEqual({ ok: false, error: "INVALID" });
  });
});
