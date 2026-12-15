import { describe, expect, it } from "vitest";
import type { Actor } from "@/modules/identity";
import type { AppointmentStatus } from "../domain/policy";
import { confirmAppointment, keepAppointment, releaseAppointment, whatsappNudge } from "./confirmation";
import { confirmByLink, openLink } from "./link";
import { ana, at, colo, fakeLinks, lucas, memory } from "./memory-deps";
import { FRESH_MARKS } from "./ports";
import { cancelByCustomer } from "./use-cases";

// Spec 007, T3: confirmar (app y enlace), mantener, liberar y WhatsApp de Colo. Turno de Corte el miércoles
// 25/11 a las 16:00; pedido de confirmación a las 15:00 (ventana hasta las 15:30).
const START = at("16:00");
const REQUESTED = at("15:00");

type Seed = { customerId?: string; status?: AppointmentStatus; requested?: Date | null; bookedBy?: string; bookedAt?: Date };
function seeded(s: Seed = {}) {
  const m = memory();
  const customerId = s.customerId ?? "c1";
  const bookedAt = s.bookedAt ?? at("09:00", "2026-11-20");
  m.state.appts.push({
    id: "a1",
    customerId,
    customerName: m.state.customers.get(customerId)!.name,
    serviceId: "1",
    serviceName: "Corte",
    start: START,
    end: at("16:30"),
    status: s.status ?? "reserved",
    priceCents: 1_800_000,
    customerReschedules: 0,
    bookedAt,
    ...FRESH_MARKS(bookedAt),
    confirmationRequestedAt: s.requested === undefined ? REQUESTED : s.requested,
  });
  const by = s.bookedBy ?? (customerId === "c2" ? "g1" : "u1");
  m.state.events.push({ id: "1", appointmentId: "a1", at: bookedAt, actor: by === "colo" ? "barber" : "customer", actorUserId: by, kind: "booked", from: null, to: null, late: false, reason: null });
  return m;
}
const appt = (m: ReturnType<typeof memory>) => m.state.appts.find((a) => a.id === "a1")!;
const kinds = (m: ReturnType<typeof memory>) => m.state.notices.map((n) => n.kind);
const events = (m: ReturnType<typeof memory>) => m.state.events.slice(1).map((e) => `${e.actor}:${e.kind}`);

describe("confirmar desde la app (RF-11 a RF-15)", () => {
  it("caso 6: a las 15:29 confirma; Colo recibe el aviso", async () => {
    const m = seeded();
    expect(await confirmAppointment(m.deps, lucas, "a1", at("15:29"))).toEqual({ ok: true, value: { status: "confirmed", start: START, forName: null, changed: true } });
    expect(appt(m).status).toBe("confirmed");
    expect(events(m)).toEqual(["customer:confirmed"]);
    expect(m.state.events[1]).toMatchObject({ actorUserId: "u1", reason: null });
    expect(m.state.notices).toEqual([
      expect.objectContaining({
        recipient: { to: "barber" },
        kind: "appointment_confirmed",
        appointmentId: "a1",
        data: { personName: "Lucas", holderName: null, serviceName: "Corte", start: START },
        url: "/colo?dia=2026-11-25",
      }),
    ]);
  });

  it("RF-15: confirmar otra vez no cambia nada", async () => {
    const m = seeded({ status: "confirmed" });
    expect(await confirmAppointment(m.deps, lucas, "a1", at("15:10"))).toMatchObject({ ok: true, value: { status: "confirmed", changed: false } });
    expect(events(m)).toEqual([]);
    expect(m.state.notices).toEqual([]);
  });

  it("el cliente se adelanta al reloj: a las 15:05 sin pedido enviado, confirma", async () => {
    const m = seeded({ requested: null });
    expect(await confirmAppointment(m.deps, lucas, "a1", at("15:05"))).toMatchObject({ ok: true, value: { status: "confirmed" } });
  });

  it("RF-12: antes de la hora del pedido no se confirma; RF-19: desde el inicio tampoco", async () => {
    expect(await confirmAppointment(seeded({ requested: null }).deps, lucas, "a1", at("14:59"))).toEqual({ ok: false, error: "TOO_EARLY" });
    expect(await confirmAppointment(seeded({ requested: null }).deps, lucas, "a1", at("16:00"))).toEqual({ ok: false, error: "STARTED" });
  });

  it("caso 6 y RF-13: a las 15:30, antes del reloj, vence y queda la respuesta tarde para Colo", async () => {
    const m = seeded();
    expect(await confirmAppointment(m.deps, lucas, "a1", at("15:30"))).toMatchObject({ ok: true, value: { status: "unconfirmed" } });
    expect(appt(m).status).toBe("unconfirmed");
    expect(appt(m).lateConfirmedAt).toEqual(at("15:30"));
    expect(events(m)).toEqual(["system:expired", "customer:late_confirmation"]);
    expect(m.state.events[1]!.actorUserId).toBeNull();
    expect(kinds(m)).toEqual(["appointment_unconfirmed", "late_confirmation"]);
    expect(m.state.notices[1]).toMatchObject({ actions: ["keep", "release"], expiresAt: START, recipient: { to: "barber" } });
    expect(m.state.notices[0]).toMatchObject({ actions: ["keep", "release"], expiresAt: START, urgent: true });
  });

  it("caso 15: 'Voy igual' a las 15:35 sigue SinConfirmar; un segundo toque no repite el aviso", async () => {
    const m = seeded({ status: "unconfirmed" });
    await confirmAppointment(m.deps, lucas, "a1", at("15:35"));
    expect(await confirmAppointment(m.deps, lucas, "a1", at("15:36"))).toMatchObject({ ok: true, value: { status: "unconfirmed" } });
    expect(kinds(m)).toEqual(["late_confirmation"]);
    expect(events(m)).toEqual(["customer:late_confirmation"]);
  });

  it("desde la notificación (acceptLate: false), tarde no cambia nada", async () => {
    const m = seeded();
    expect(await confirmAppointment(m.deps, lucas, "a1", at("15:30"), { acceptLate: false })).toEqual({ ok: false, error: "LATE" });
    expect(appt(m).status).toBe("reserved");
    expect(m.state.notices).toEqual([]);
    const u = seeded({ status: "unconfirmed" });
    expect(await confirmAppointment(u.deps, lucas, "a1", at("15:35"), { acceptLate: false })).toEqual({ ok: false, error: "LATE" });
    expect(u.state.notices).toEqual([]);
  });

  it("RF-19: 'Voy igual' después del inicio avisa sin acciones", async () => {
    const m = seeded({ status: "unconfirmed" });
    await confirmAppointment(m.deps, lucas, "a1", at("16:05"));
    expect(m.state.notices[0]).toMatchObject({ kind: "late_confirmation", actions: [] });
  });

  it("caso 24: el titular confirma el turno de Tomi; Colo ve a los dos", async () => {
    const m = seeded({ customerId: "c3" });
    expect(await confirmAppointment(m.deps, lucas, "a1", at("15:10"))).toMatchObject({ ok: true, value: { forName: "Tomi" } });
    expect(m.state.notices[0]!.data).toMatchObject({ personName: "Tomi", holderName: "Lucas" });
  });

  it("autorización: otra cuenta, Colo y otro dispositivo no confirman (caso 25)", async () => {
    expect(await confirmAppointment(seeded({ customerId: "c4" }).deps, lucas, "a1", at("15:10"))).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await confirmAppointment(seeded().deps, colo, "a1", at("15:10"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
    const other: Actor = { ...ana, userId: "g2" };
    expect(await confirmAppointment(seeded({ customerId: "c2" }).deps, other, "a1", at("15:10"))).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await confirmAppointment(seeded({ customerId: "c2" }).deps, ana, "a1", at("15:10"))).toMatchObject({ ok: true });
  });

  it("un titular sin perfil completo puede confirmar (solo mira sus turnos)", async () => {
    const m = seeded();
    expect(await confirmAppointment(m.deps, { ...lucas, profileComplete: false }, "a1", at("15:10"))).toMatchObject({ ok: true });
  });
});

describe("Colo mantiene o libera (RF-16 a RF-19)", () => {
  it("caso 16: mantener un SinConfirmar lo pasa a Confirmado sin avisar al cliente (D7-15)", async () => {
    const m = seeded({ status: "unconfirmed" });
    expect(await keepAppointment(m.deps, colo, "a1", at("15:40"))).toEqual({ ok: true, value: { personName: "Lucas", start: START } });
    expect(appt(m).status).toBe("confirmed");
    expect(events(m)).toEqual(["barber:kept"]);
    expect(m.state.events[1]).toMatchObject({ actorUserId: "colo", reason: null });
    expect(m.state.notices).toEqual([]);
  });

  it("caso 13: liberar deja el horario libre y le avisa al cliente; el enlace sigue", async () => {
    const m = seeded({ status: "unconfirmed", customerId: "c2" });
    m.state.links.set("a1", { nonce: new Uint8Array(16), hash: new TextEncoder().encode("hash-a1") });
    expect(await releaseAppointment(m.deps, colo, "a1", at("15:40"))).toEqual({ ok: true, value: undefined });
    expect(appt(m).status).toBe("released");
    expect(events(m)).toEqual(["barber:released"]);
    expect(m.state.events[1]).toMatchObject({ from: { start: START, end: at("16:30") }, reason: null });
    expect(m.state.notices).toEqual([
      expect.objectContaining({
        recipient: { to: "customer", customerId: "c2", appointmentId: "a1" },
        kind: "appointment_released",
        url: "/reservar",
        data: { serviceName: "Corte", start: START, priceCents: 1_800_000 },
      }),
    ]);
    expect(m.state.links.has("a1")).toBe(true);
  });

  it("caso 14: a las 16:01 no se libera ni se mantiene", async () => {
    const m = seeded({ status: "unconfirmed" });
    expect(await releaseAppointment(m.deps, colo, "a1", at("16:01"))).toEqual({ ok: false, error: "STARTED" });
    expect(await keepAppointment(m.deps, colo, "a1", at("16:01"))).toEqual({ ok: false, error: "STARTED" });
    expect(appt(m).status).toBe("unconfirmed");
  });

  it("solo un SinConfirmar; solo Colo (un cliente no mantiene ni libera)", async () => {
    expect(await keepAppointment(seeded().deps, colo, "a1", at("15:10"))).toEqual({ ok: false, error: "NOT_UNCONFIRMED" });
    expect(await keepAppointment(seeded({ status: "unconfirmed" }).deps, lucas, "a1", at("15:40"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await releaseAppointment(seeded({ status: "unconfirmed" }).deps, lucas, "a1", at("15:40"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await releaseAppointment(seeded().deps, colo, "nada", at("15:40"))).toEqual({ ok: false, error: "NOT_FOUND" });
  });

  it("caso 17: gana el primero (Colo libera y después el cliente confirma; o Colo mantiene y después 'Voy igual')", async () => {
    const m = seeded({ status: "unconfirmed" });
    await releaseAppointment(m.deps, colo, "a1", at("15:40"));
    expect(await confirmAppointment(m.deps, lucas, "a1", at("15:40"))).toEqual({ ok: false, error: "NOT_FOUND" });
    const k = seeded({ status: "unconfirmed" });
    await keepAppointment(k.deps, colo, "a1", at("15:40"));
    expect(await confirmAppointment(k.deps, lucas, "a1", at("15:40"))).toMatchObject({ ok: true, value: { status: "confirmed" } });
    expect(kinds(k)).toEqual([]);
  });

  it("RF-22: el cliente cancela un SinConfirmar: siempre tarde", async () => {
    const m = seeded({ status: "unconfirmed" });
    expect(await cancelByCustomer(m.deps, lucas, "a1", true, at("15:35"))).toEqual({ ok: true, value: { late: true } });
    expect(appt(m).status).toBe("cancelled_late");
  });

  it("caso 12: cancelar a las 15:10, en la ventana, es tarde", async () => {
    const m = seeded();
    expect(await cancelByCustomer(m.deps, lucas, "a1", true, at("15:10"))).toEqual({ ok: true, value: { late: true } });
  });
});

describe("confirmar desde el enlace (RF-30, RF-31, casos 26 y 28)", () => {
  const linked = (s: Seed = {}) => {
    const m = seeded({ customerId: "c2", bookedBy: "colo", ...s });
    m.state.links.set("a1", { nonce: new Uint8Array(16), hash: new TextEncoder().encode("hash-a1") });
    return m;
  };
  const req = { token: "tok-a1", ipHash: "ip" };

  it("confirma en la ventana, sin sesión", async () => {
    const m = linked();
    expect(await confirmByLink(m.deps, fakeLinks, req, at("15:10"))).toMatchObject({ ok: true, value: { status: "confirmed" } });
    expect(m.state.events[1]).toMatchObject({ actor: "customer", actorUserId: null, kind: "confirmed" });
  });

  it("el token de otro turno no sirve", async () => {
    const m = linked();
    expect(await confirmByLink(m.deps, fakeLinks, { ...req, token: "tok-a2" }, at("15:10"))).toEqual({ ok: false, error: "INVALID" });
    expect(appt(m).status).toBe("reserved");
  });

  it("muestra la ventana: antes, abierta y confirmado", async () => {
    const view = async (m: ReturnType<typeof memory>, now: Date) => {
      const r = await openLink(m.deps, fakeLinks, req, now);
      return r.ok ? r.value.confirm : "INVALID";
    };
    expect(await view(linked({ requested: null }), at("14:00"))).toEqual({ kind: "too_early", at: REQUESTED });
    expect(await view(linked(), at("15:10"))).toEqual({ kind: "open", until: at("15:30") });
    expect(await view(linked({ status: "confirmed" }), at("15:10"))).toEqual({ kind: "confirmed" });
    expect(await view(linked({ status: "unconfirmed" }), at("15:40"))).toEqual({ kind: "late" });
  });

  it("caso 28: Liberado se ve con su aviso hasta el fin (16:30) y después el enlace ya no vale", async () => {
    const m = linked({ status: "unconfirmed" });
    await releaseAppointment(m.deps, colo, "a1", at("15:40"));
    const r = await openLink(m.deps, fakeLinks, req, at("16:29"));
    expect(r).toMatchObject({ ok: true, value: { status: "released", notice: { kind: "released" }, canReschedule: false, confirm: null } });
    expect(await openLink(m.deps, fakeLinks, req, at("16:30"))).toEqual({ ok: false, error: "INVALID" });
    expect(await confirmByLink(m.deps, fakeLinks, req, at("16:00"))).toEqual({ ok: false, error: "INVALID" });
  });
});

describe("WhatsApp de Colo (RF-6, RF-10, casos 26 y 32)", () => {
  it("cliente sin app en la ventana: pedir confirmación con el enlace", async () => {
    const m = seeded({ customerId: "c2", bookedBy: "colo" });
    m.state.links.set("a1", { nonce: new Uint8Array(16), hash: new TextEncoder().encode("hash-a1") });
    const r = await whatsappNudge(m.deps, fakeLinks, colo, "a1", at("15:10"));
    expect(r).toEqual({
      ok: true,
      value: { purpose: "confirm", phone: "+5491100000000", text: "Hola Ana! ¿Confirmás tu turno de hoy miércoles 25 de noviembre a las 16:00 con Colo?\nConfirmalo o cancelalo desde acá: https://colo.test/t#tok-a1" },
    });
  });

  it("caso 32: con cuenta y sin avisos, recordar 'desde la app' (sin enlace)", async () => {
    const m = seeded({ requested: null });
    const r = await whatsappNudge(m.deps, fakeLinks, colo, "a1", at("10:00"));
    expect(r).toMatchObject({ ok: true, value: { purpose: "reminder", phone: "+5491138163491" } });
    expect(r.ok && r.value.text).toContain("cancelalo desde la app.");
  });

  it("empezado o terminado: no hay mensaje; solo Colo", async () => {
    expect(await whatsappNudge(seeded().deps, fakeLinks, colo, "a1", at("16:00"))).toEqual({ ok: false, error: "ENDED" });
    expect(await whatsappNudge(seeded().deps, fakeLinks, lucas, "a1", at("10:00"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await whatsappNudge(seeded({ customerId: "c4" }).deps, fakeLinks, colo, "a1", at("10:00"))).toEqual({ ok: false, error: "NO_PHONE" });
  });
});
