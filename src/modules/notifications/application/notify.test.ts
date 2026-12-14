import { describe, expect, it } from "vitest";
import type { Actor } from "@/modules/identity";
import type { NotifyInput } from "../domain/notice";
import { fixedDirectory, memoryDeps, memoryNotifications } from "./memory-deps";
import { notify, sendTest } from "./notify";

// Spec 006, T3: crear avisos (RF-13, RF-23, RF-32 a RF-34, RF-42) y "Probar aviso" (RF-9).
const NOW = new Date("2026-12-14T15:00:00-03:00");
const START = new Date("2026-12-15T16:00:00-03:00");
const APPT = "a1";

const directory = fixedDirectory({
  lucas: { audience: "customer", userIds: ["u-lucas"], customerId: "lucas", forName: null },
  tomi: { audience: "customer", userIds: ["u-lucas"], customerId: "tomi", forName: "Tomi Gómez" },
  vacio: { audience: "customer", userIds: [], customerId: "vacio", forName: null },
});

const toBarber: NotifyInput = {
  recipient: { to: "barber" },
  kind: "appointment_booked",
  data: { personName: "Juan Pérez", holderName: null, serviceName: "Corte", start: START },
  appointmentId: APPT,
  url: "/colo?dia=2026-12-15",
  dedupeKey: "appointment_booked:a1:7",
};
const toCustomer = (customerId: string, over: Partial<NotifyInput> = {}): NotifyInput => ({
  recipient: { to: "customer", customerId, appointmentId: APPT },
  kind: "appointment_rescheduled",
  data: { fromStart: START, toStart: START, reason: "Me surgió algo" },
  appointmentId: APPT,
  actions: ["cancel"],
  url: "/turnos",
  dedupeKey: "appointment_rescheduled:a1:8",
  ...over,
});

const sub = { endpoint: "https://push.example.com/colo", p256dh: "k", authSecret: "s" };

describe("notify (RF-42)", () => {
  it("RF-13: a Colo sin suscripciones queda en la bandeja como 'skipped'", async () => {
    const m = memoryNotifications();
    expect(await notify(m.tx, directory, toBarber, NOW)).toBe("queued");
    expect(m.notices).toEqual([
      expect.objectContaining({
        mailbox: { audience: "barber" },
        kind: "appointment_booked",
        title: "Nuevo turno",
        body: "Juan reservó Corte para mañana a las 16:00.",
        url: "/colo?dia=2026-12-15",
        dedupeKey: "appointment_booked:a1:7:barber",
        pushStatus: "skipped",
        nextAttemptAt: null,
        createdAt: NOW,
        appointmentId: APPT,
      }),
    ]);
  });

  it("con suscripciones queda pendiente para ya (RF-18)", async () => {
    const m = memoryNotifications();
    await m.tx.upsertSubscription({ ...sub, userId: "u-colo", audience: "barber", at: NOW });
    await notify(m.tx, directory, toBarber, NOW);
    expect(m.notices[0]).toMatchObject({ pushStatus: "pending", nextAttemptAt: NOW });
  });

  it("RF-32: el aviso de una persona a cargo va al titular y nombra a la persona", async () => {
    const m = memoryNotifications();
    expect(await notify(m.tx, directory, toCustomer("tomi"), NOW)).toBe("queued");
    expect(m.notices[0]).toMatchObject({
      mailbox: { audience: "customer", userId: "u-lucas" },
      customerId: "tomi",
      title: "Colo cambió el turno de Tomi",
      actions: ["cancel"],
      dedupeKey: "appointment_rescheduled:a1:8:u-lucas",
    });
  });

  it("RF-34: sin destinatario (cliente sin cuenta) no se crea nada", async () => {
    const m = memoryNotifications();
    expect(await notify(m.tx, directory, toCustomer("manual"), NOW)).toBe("no_recipient");
    expect(await notify(m.tx, directory, toCustomer("vacio"), NOW)).toBe("no_recipient");
    expect(m.notices).toEqual([]);
  });

  it("RF-23: el mismo aviso pedido dos veces se crea una sola vez", async () => {
    const m = memoryNotifications();
    expect(await notify(m.tx, directory, toCustomer("lucas"), NOW)).toBe("queued");
    expect(await notify(m.tx, directory, toCustomer("lucas"), new Date(NOW.getTime() + 60_000))).toBe("duplicate");
    expect(m.notices).toHaveLength(1);
  });

  it("RF-21: si ya venció al crearse, queda 'expired' en la bandeja y no se manda", async () => {
    const m = memoryNotifications();
    await m.tx.upsertSubscription({ ...sub, userId: "u-lucas", audience: "customer", at: NOW });
    await notify(m.tx, directory, toCustomer("lucas", { expiresAt: NOW }), NOW);
    expect(m.notices[0]).toMatchObject({ pushStatus: "expired", expiresAt: NOW, nextAttemptAt: null });
  });

  it("sin url, la pantalla por defecto de cada bandeja; urgente y vencimiento se guardan", async () => {
    const m = memoryNotifications();
    const later = new Date(NOW.getTime() + 3_600_000);
    await notify(m.tx, directory, { ...toBarber, url: undefined, urgent: true, expiresAt: later }, NOW);
    await notify(m.tx, directory, toCustomer("lucas", { url: undefined, actions: undefined }), NOW);
    expect(m.notices.map((n) => [n.url, n.urgent, n.expiresAt, n.actions])).toEqual([
      ["/colo", true, later, []],
      ["/turnos", false, null, []],
    ]);
  });

  it("más de 2 acciones o un dato que falta es un error de programación (lo ataja guarded() en el servidor)", async () => {
    const m = memoryNotifications();
    await expect(notify(m.tx, directory, toCustomer("lucas", { actions: ["cancel", "confirm", "keep"] }), NOW)).rejects.toThrow(/acciones/);
    await expect(notify(m.tx, directory, { ...toBarber, data: {} }, NOW)).rejects.toThrow();
    expect(m.notices).toEqual([]);
  });
});

describe("sendTest (RF-9)", () => {
  const lucas: Actor = { kind: "customer", userId: "u-lucas", customerId: "lucas", profileComplete: true, demo: false };
  const guest: Actor = { kind: "guest", userId: "u-guest", customerId: null };
  const colo: Actor = { kind: "barber", userId: "u-colo", demo: true };

  it("deja 'Avisos activados' en la bandeja propia, pendiente si hay suscripción", async () => {
    const m = memoryNotifications();
    await m.tx.upsertSubscription({ ...sub, userId: "u-lucas", audience: "customer", at: NOW });
    const deps = memoryDeps(m, null);
    expect(await sendTest(deps, lucas, NOW)).toEqual({ ok: true, value: "queued" });
    expect(await sendTest(deps, guest, NOW)).toEqual({ ok: true, value: "queued" });
    expect(await sendTest(deps, colo, NOW)).toEqual({ ok: true, value: "queued" });
    expect(m.notices.map((n) => [n.mailbox, n.kind, n.title, n.pushStatus, n.url])).toEqual([
      [{ audience: "customer", userId: "u-lucas" }, "test", "Avisos activados", "pending", "/perfil"],
      [{ audience: "customer", userId: "u-guest" }, "test", "Avisos activados", "skipped", "/perfil"],
      [{ audience: "barber" }, "test", "Avisos activados", "skipped", "/colo"],
    ]);
  });

  it("uno por minuto: tocar varias veces no martilla", async () => {
    const m = memoryNotifications();
    const deps = memoryDeps(m, null);
    await sendTest(deps, lucas, NOW);
    expect(await sendTest(deps, lucas, new Date(NOW.getTime() + 59_000))).toEqual({ ok: true, value: "duplicate" });
    expect(await sendTest(deps, lucas, new Date(NOW.getTime() + 60_000))).toEqual({ ok: true, value: "queued" });
  });

  it("sin sesión, no", async () => {
    const m = memoryNotifications();
    expect(await sendTest(memoryDeps(m, null), { kind: "none", reason: "no_session" }, NOW)).toEqual({ ok: false, error: "NOT_ALLOWED" });
  });
});
