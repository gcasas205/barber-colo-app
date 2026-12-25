import { describe, expect, it } from "vitest";
import type { Actor } from "@/modules/identity";
import type { PhoneE164 } from "../domain/phone";
import { approveLinking, linkCustomers, listLinkedManuals, listPendingLinkings, rejectLinking, unlinkCustomer } from "./linking";
import { createManualCustomer } from "./manual";
import { memoryStore } from "./memory-store";
import type { NewLink } from "./ports";
import { saveProfile } from "./use-cases";

// Spec 005, T6: vincular y desvincular (RF-18 a RF-22b).
const colo: Actor = { kind: "barber", userId: "colo", demo: false };
const NOW = new Date("2026-11-25T12:00:00Z");
const LATER = new Date("2026-11-25T13:00:00Z");
const newLink: NewLink = (id) => ({ nonce: new Uint8Array(16), hash: new TextEncoder().encode(`nuevo-${id}`) });
const hex = (id: string) => Buffer.from(`nuevo-${id}`).toString("hex");

/** Juan (cargado a mano, con un turno el jueves con enlace), Lucas (titular) y Tomi (a cargo de Lucas). */
async function seeded() {
  const m = memoryStore();
  const deps = { store: m.store, newLink };
  const juan = await createManualCustomer(deps, colo, { name: "Juan", phone: "11 5555-1234" });
  const manual = juan.ok ? juan.value.id : "";
  const lucas = await m.tx.createDemoHolder("u1", "Lucas");
  await m.tx.updateProfile(lucas, { fullName: "Lucas", phone: "+5491138163491" as PhoneE164, birthday: null });
  const tomi = await m.tx.createDependent({ accountUserId: "u1", fullName: "Tomi", birthday: null, isDemo: false });
  m.appts.set("jueves", { customerId: manual, active: true, end: new Date("2026-11-26T19:30:00Z"), link: "viejo" });
  m.appts.set("pasado", { customerId: manual, active: false, end: new Date("2026-11-01T19:30:00Z"), link: null });
  m.appts.set("viernes", { customerId: lucas, active: true, end: new Date("2026-11-27T19:30:00Z"), link: null });
  return { m, deps, manual, lucas, tomi };
}

describe("vincular a mano (RF-19 a RF-21)", () => {
  it("caso 13: mueve todos sus turnos a la cuenta y les borra el enlace; quedan los dos futuros", async () => {
    const { m, deps, manual, lucas } = await seeded();
    expect(await linkCustomers(deps, colo, manual, lucas, NOW)).toEqual({ ok: true, value: undefined });
    expect(m.customers.get(manual)!.linkedTo).toBe(lucas);
    expect([...m.appts].map(([id, a]) => [id, a.customerId, a.link])).toEqual([
      ["jueves", lucas, null],
      ["pasado", lucas, null],
      ["viernes", lucas, null],
    ]);
    expect(m.linkings).toEqual([expect.objectContaining({ manualId: manual, targetId: lucas, by: "barber", movedAppointmentIds: ["jueves", "pasado"] })]);
  });

  it("caso 8: con una persona a cargo", async () => {
    const { m, deps, manual, tomi } = await seeded();
    expect((await linkCustomers(deps, colo, manual, tomi, NOW)).ok).toBe(true);
    expect(m.appts.get("jueves")!.customerId).toBe(tomi);
  });

  it("caso 9 (RF-21): ya vinculado, consigo mismo, con otro sin cuenta o con alguien que no existe: no cambia nada", async () => {
    const { m, deps, manual, lucas, tomi } = await seeded();
    const otro = await createManualCustomer(deps, colo, { name: "Otro", phone: "11 5555-9999" });
    const otroId = otro.ok ? otro.value.id : "";
    expect(await linkCustomers(deps, colo, manual, manual, NOW)).toEqual({ ok: false, error: "NOT_LINKABLE" });
    expect(await linkCustomers(deps, colo, manual, otroId, NOW)).toEqual({ ok: false, error: "NOT_LINKABLE" });
    expect(await linkCustomers(deps, colo, lucas, tomi, NOW)).toEqual({ ok: false, error: "NOT_LINKABLE" });
    expect(await linkCustomers(deps, colo, manual, "nadie", NOW)).toEqual({ ok: false, error: "NOT_LINKABLE" });
    expect((await linkCustomers(deps, colo, manual, lucas, NOW)).ok).toBe(true);
    expect(await linkCustomers(deps, colo, manual, tomi, NOW)).toEqual({ ok: false, error: "NOT_LINKABLE" });
    expect(m.linkings).toHaveLength(1);
  });

  it("un dado de baja no se vincula", async () => {
    const { m, deps, manual, tomi } = await seeded();
    await m.tx.anonymize(tomi);
    expect(await linkCustomers(deps, colo, manual, tomi, NOW)).toEqual({ ok: false, error: "NOT_LINKABLE" });
  });

  it("RF-23: solo Colo", async () => {
    const { deps, manual, lucas } = await seeded();
    const cliente: Actor = { kind: "customer", userId: "u1", customerId: lucas, profileComplete: true, demo: true };
    expect(await linkCustomers(deps, cliente, manual, lucas, NOW)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await unlinkCustomer(deps, cliente, manual, NOW)).toEqual({ ok: false, error: "NOT_ALLOWED" });
  });
});

describe("desvincular (RF-22b)", () => {
  it("caso 14: vuelve a ser sin cuenta con sus turnos y un enlace nuevo; la cuenta queda con el suyo", async () => {
    const { m, deps, manual, lucas } = await seeded();
    await linkCustomers(deps, colo, manual, lucas, NOW);
    expect(await unlinkCustomer(deps, colo, manual, LATER)).toEqual({ ok: true, value: undefined });
    expect(m.customers.get(manual)!.linkedTo).toBeNull();
    expect(m.appts.get("jueves")).toMatchObject({ customerId: manual, link: hex("jueves") });
    expect(m.appts.get("pasado")).toMatchObject({ customerId: manual, link: null }); // pasado: sin enlace
    expect(m.appts.get("viernes")!.customerId).toBe(lucas);
    expect(m.linkings[0]!.closedAt).toEqual(LATER);
  });

  it("si un turno ya no está en la cuenta (otro lo movió), no lo toca", async () => {
    const { m, deps, manual, lucas, tomi } = await seeded();
    await linkCustomers(deps, colo, manual, lucas, NOW);
    m.appts.get("jueves")!.customerId = tomi;
    await unlinkCustomer(deps, colo, manual, LATER);
    expect(m.appts.get("jueves")!.customerId).toBe(tomi);
  });

  it("si otro cliente tomó el celular, no se desvincula", async () => {
    const { m, deps, manual, lucas } = await seeded();
    await linkCustomers(deps, colo, manual, lucas, NOW);
    await createManualCustomer(deps, colo, { name: "Nuevo", phone: "11 5555-1234" });
    expect(await unlinkCustomer(deps, colo, manual, LATER)).toEqual({ ok: false, error: "PHONE_TAKEN" });
    expect(m.customers.get(manual)!.linkedTo).toBe(lucas);
  });

  it("uno que no está vinculado: no hay nada que deshacer", async () => {
    const { deps, manual } = await seeded();
    expect(await unlinkCustomer(deps, colo, manual, NOW)).toEqual({ ok: false, error: "NOT_LINKED" });
  });

  it("se puede volver a vincular después de desvincular", async () => {
    const { deps, manual, lucas, tomi } = await seeded();
    await linkCustomers(deps, colo, manual, lucas, NOW);
    await unlinkCustomer(deps, colo, manual, LATER);
    expect((await linkCustomers(deps, colo, manual, tomi, LATER)).ok).toBe(true);
  });
});

describe("al registrarse (RF-18, cambio del 2026-12-25): queda pendiente hasta que Colo apruebe", () => {
  /** Juan se registra con el celular del Juan que cargó Colo (que tiene un turno con enlace). */
  async function registered(phone = "11 5555-1234") {
    const { m, deps, manual } = await seeded();
    const nueva = await m.tx.createDemoHolder("u2", "Juan Cuenta");
    const actor: Actor = { kind: "customer", userId: "u2", customerId: nueva, profileComplete: false, demo: true };
    const r = await saveProfile(deps, actor, { name: "Juan", phone, birthday: null }, NOW);
    return { m, deps, manual, nueva, actor, r };
  }

  it("caso 7: la cuenta guarda su celular y el cliente queda unido, pero sus turnos y su enlace no se tocan", async () => {
    const { m, manual, nueva, r } = await registered();
    expect(r).toEqual({ ok: true, value: { merged: true } });
    expect(m.customers.get(manual)!.linkedTo).toBe(nueva);
    expect(m.customers.get(nueva)!.phone).toBe("+5491155551234");
    expect(m.appts.get("jueves")).toMatchObject({ customerId: manual, link: "viejo" });
    expect(m.linkings).toEqual([expect.objectContaining({ manualId: manual, targetId: nueva, by: "system", approvedAt: null, movedAppointmentIds: [] })]);
  });

  it("Colo la ve pendiente; no figura como 'Vinculados' y no se puede desvincular", async () => {
    const { deps, manual, nueva } = await registered();
    expect(await listPendingLinkings(deps, colo)).toEqual([{ id: "l1", manualId: manual, manualName: "Juan", targetId: nueva, targetName: "Juan (demo)", linkedAt: NOW }]);
    expect(await listLinkedManuals(deps, colo, [nueva])).toEqual({});
    expect(await unlinkCustomer({ ...deps, newLink }, colo, manual, LATER)).toEqual({ ok: false, error: "NOT_LINKED" });
  });

  it("aprobar: los turnos pasan a la cuenta, el enlace deja de servir y queda en 'Vinculados' como hecha por el sistema", async () => {
    const { m, deps, manual, nueva } = await registered();
    expect(await approveLinking(deps, colo, manual, LATER)).toEqual({ ok: true, value: undefined });
    expect(m.appts.get("jueves")).toMatchObject({ customerId: nueva, link: null });
    expect(m.linkings[0]).toMatchObject({ approvedAt: LATER, movedAppointmentIds: ["jueves", "pasado"] });
    expect(await listPendingLinkings(deps, colo)).toEqual([]);
    expect((await listLinkedManuals(deps, colo, [nueva]))[nueva]).toEqual([expect.objectContaining({ by: "system", manualName: "Juan" })]);
  });

  it("rechazar: a la cuenta se le saca el celular y el cliente queda como estaba, con su turno y su enlace", async () => {
    const { m, deps, manual, nueva } = await registered();
    expect(await rejectLinking(deps, colo, manual, LATER)).toEqual({ ok: true, value: undefined });
    expect(m.customers.get(nueva)!.phone).toBeNull();
    expect(m.customers.get(manual)!.linkedTo).toBeNull();
    expect(m.appts.get("jueves")).toMatchObject({ customerId: manual, link: "viejo" });
    expect(m.linkings[0]!.closedAt).toEqual(LATER);
    expect(await listPendingLinkings(deps, colo)).toEqual([]);
  });

  it("rechazar si la cuenta ya cambió su celular: no se lo toca, solo se separa", async () => {
    const { m, deps, manual, nueva, actor } = await registered();
    await saveProfile(deps, actor, { name: "Juan", phone: "11 4444-0000", birthday: null }, NOW);
    expect(await rejectLinking(deps, colo, manual, LATER)).toEqual({ ok: true, value: undefined });
    expect(m.customers.get(nueva)!.phone).toBe("+5491144440000");
    expect(m.customers.get(manual)!.linkedTo).toBeNull();
  });

  it("rechazar si la cuenta o el cliente se dieron de baja mientras tanto: igual se resuelve, sin error", async () => {
    const a = await registered();
    await a.m.tx.anonymize(a.nueva);
    expect(await rejectLinking(a.deps, colo, a.manual, LATER)).toEqual({ ok: true, value: undefined });
    expect(a.m.customers.get(a.manual)!.linkedTo).toBeNull();
    const b = await registered();
    await b.m.tx.anonymize(b.manual);
    expect(await rejectLinking(b.deps, colo, b.manual, LATER)).toEqual({ ok: true, value: undefined });
    expect(b.m.customers.get(b.nueva)!.phone).toBe("+5491155551234"); // no se toca: no se sabe de quién era
  });

  it("si otro cliente tomó el celular del cliente mientras tanto, no se puede rechazar", async () => {
    const { m, deps, manual, nueva, actor } = await registered();
    await saveProfile(deps, actor, { name: "Juan", phone: "11 4444-0000", birthday: null }, NOW);
    await createManualCustomer(deps, colo, { name: "Otro", phone: "11 5555-1234" });
    expect(await rejectLinking(deps, colo, manual, LATER)).toEqual({ ok: false, error: "PHONE_TAKEN" });
    expect(m.customers.get(manual)!.linkedTo).toBe(nueva);
  });

  it("aprobar o rechazar algo que no está pendiente (hecha por Colo, ya aprobada o inexistente): no cambia nada", async () => {
    const { m, deps, manual, lucas } = await seeded();
    await linkCustomers(deps, colo, manual, lucas, NOW);
    expect(await approveLinking(deps, colo, manual, LATER)).toEqual({ ok: false, error: "NOT_PENDING" });
    expect(await rejectLinking(deps, colo, manual, LATER)).toEqual({ ok: false, error: "NOT_PENDING" });
    expect(await approveLinking(deps, colo, "nadie", LATER)).toEqual({ ok: false, error: "NOT_PENDING" });
    expect(m.customers.get(manual)!.linkedTo).toBe(lucas);
  });

  it("también al unirse un invitado que reservó solo: pendiente hasta que Colo apruebe", async () => {
    const m = memoryStore();
    const deps = { store: m.store, newLink };
    const guest = await m.tx.createGuest({ fullName: "Ana", phone: "+5491100000000" as PhoneE164 });
    const nueva = await m.tx.createDemoHolder("u3", "Ana Cuenta");
    m.appts.set("suyo", { customerId: guest, active: true, end: new Date("2026-11-26T19:30:00Z"), link: null });
    await saveProfile(deps, { kind: "customer", userId: "u3", customerId: nueva, profileComplete: false, demo: true }, { name: "Ana", phone: "11 0000-0000", birthday: null }, NOW);
    expect(m.appts.get("suyo")!.customerId).toBe(guest);
    expect(await listPendingLinkings(deps, colo)).toHaveLength(1);
  });

  it("solo Colo", async () => {
    const { m, deps, manual, nueva } = await registered();
    const cliente: Actor = { kind: "customer", userId: "u2", customerId: nueva, profileComplete: true, demo: true };
    expect(await listPendingLinkings(deps, cliente)).toEqual([]);
    expect(await approveLinking(deps, cliente, manual, LATER)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await rejectLinking(deps, cliente, manual, LATER)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(m.appts.get("jueves")!.customerId).toBe(manual);
  });
});

describe("lo que quedó vinculado a cada cuenta (RF-22b: dónde se desvincula)", () => {
  it("se agrupa por la cuenta: el titular y también sus personas a cargo cuelgan del titular", async () => {
    const { deps, manual, lucas, tomi } = await seeded();
    const otro = await createManualCustomer(deps, colo, { name: "Otro", phone: "11 5555-9999" });
    await linkCustomers(deps, colo, manual, lucas, NOW);
    await linkCustomers(deps, colo, otro.ok ? otro.value.id : "", tomi, LATER);
    const r = await listLinkedManuals(deps, colo, [lucas]);
    expect(Object.keys(r)).toEqual([lucas]);
    expect(r[lucas]).toEqual([
      { manualId: otro.ok ? otro.value.id : "", manualName: "Otro", targetName: "Tomi", by: "barber", linkedAt: LATER }, // la más nueva primero
      { manualId: manual, manualName: "Juan", targetName: "Lucas", by: "barber", linkedAt: NOW },
    ]);
  });

  it("solo las cuentas que se piden; lo desvinculado ya no está", async () => {
    const { m, deps, manual, lucas } = await seeded();
    const otra = await m.tx.createDemoHolder("u7", "Otra cuenta");
    await linkCustomers(deps, colo, manual, lucas, NOW);
    expect(await listLinkedManuals(deps, colo, [otra])).toEqual({});
    expect(await listLinkedManuals(deps, colo, [])).toEqual({});
    await unlinkCustomer(deps, colo, manual, LATER);
    expect(await listLinkedManuals(deps, colo, [lucas])).toEqual({});
  });

  it("solo Colo", async () => {
    const { deps, manual, lucas } = await seeded();
    await linkCustomers(deps, colo, manual, lucas, NOW);
    const cliente: Actor = { kind: "customer", userId: "u1", customerId: lucas, profileComplete: true, demo: true };
    expect(await listLinkedManuals(deps, cliente, [lucas])).toEqual({});
  });
});
