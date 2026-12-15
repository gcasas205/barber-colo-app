import { describe, expect, it } from "vitest";
import type { Actor } from "@/modules/identity";
import type { PhoneE164 } from "../domain/phone";
import { dismissLinkNotice, linkCustomers, listLinkNotices, searchLinkTargets, unlinkCustomer } from "./linking";
import { createManualCustomer } from "./manual";
import { memoryStore } from "./memory-store";
import type { NewLink } from "./ports";
import { listCustomers, saveProfile } from "./use-cases";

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

describe("al registrarse (RF-18, cambio del plan)", () => {
  it("caso 7: una cuenta que carga el celular de un cliente sin cuenta se vincula sola, con sus turnos, y Colo ve el aviso", async () => {
    const { m, deps, manual } = await seeded();
    const nueva = await m.tx.createDemoHolder("u2", "Juan Cuenta");
    const actor: Actor = { kind: "customer", userId: "u2", customerId: nueva, profileComplete: false, demo: true };
    expect(await saveProfile(deps, actor, { name: "Juan", phone: "11 5555-1234", birthday: null }, NOW)).toEqual({ ok: true, value: { merged: true } });
    expect(m.appts.get("jueves")).toMatchObject({ customerId: nueva, link: null });
    expect(m.linkings).toEqual([expect.objectContaining({ manualId: manual, targetId: nueva, by: "system", at: NOW })]);
    expect(await listLinkNotices(deps, colo)).toEqual([{ id: "l1", manualId: manual, manualName: "Juan", targetName: "Juan (demo)", linkedAt: NOW }]);
    await dismissLinkNotice(deps, colo, "l1", LATER);
    expect(await listLinkNotices(deps, colo)).toEqual([]);
  });

  it("T9 (límite del plan): si la cuenta usa el mismo celular, no se puede desvincular hasta que lo cambie", async () => {
    const { m, deps, manual } = await seeded();
    const nueva = await m.tx.createDemoHolder("u2", "Juan Cuenta");
    const actor: Actor = { kind: "customer", userId: "u2", customerId: nueva, profileComplete: false, demo: true };
    await saveProfile(deps, actor, { name: "Juan", phone: "11 5555-1234", birthday: null }, NOW);
    expect(await unlinkCustomer(deps, colo, manual, LATER)).toEqual({ ok: false, error: "PHONE_TAKEN" });
    await saveProfile(deps, { ...actor, profileComplete: true }, { name: "Juan", phone: "11 5555-0000", birthday: null }, LATER);
    expect(await unlinkCustomer(deps, colo, manual, LATER)).toEqual({ ok: true, value: undefined });
  });

  it("los avisos son solo para Colo", async () => {
    const { m, deps } = await seeded();
    const cliente: Actor = { kind: "customer", userId: "u1", customerId: "x", profileComplete: true, demo: true };
    m.linkings.push({ id: "l9", manualId: "a", targetId: "b", movedAppointmentIds: [], at: NOW, by: "system", closedAt: null, seenAt: null });
    expect(await listLinkNotices(deps, cliente)).toEqual([]);
    await dismissLinkNotice(deps, cliente, "l9", LATER);
    expect(m.linkings[0]!.seenAt).toBeNull();
  });
});

describe("Clientes (T9): con quién vincular y qué está vinculado", () => {
  it("RF-19: para vincular, busca solo titulares y personas a cargo (no otros sin cuenta)", async () => {
    const { deps, lucas, tomi } = await seeded();
    await createManualCustomer(deps, colo, { name: "Lucía", phone: "11 5555-4321" });
    expect((await searchLinkTargets(deps, colo, "lu")).map((c) => c.id)).toEqual([lucas]);
    expect((await searchLinkTargets(deps, colo, "tomi")).map((c) => [c.id, c.holderName])).toEqual([[tomi, "Lucas"]]);
    expect(await searchLinkTargets(deps, colo, "1")).toEqual([]); // nada que buscar
  });

  it("RF-23: solo Colo busca con quién vincular", async () => {
    const { deps, lucas } = await seeded();
    const cliente: Actor = { kind: "customer", userId: "u1", customerId: lucas, profileComplete: true, demo: true };
    expect(await searchLinkTargets(deps, cliente, "lucas")).toEqual([]);
  });

  it("RF-22b: la tarjeta del titular muestra a quién tiene vinculado (también a sus personas a cargo), para desvincular", async () => {
    const { deps, manual, lucas, tomi } = await seeded();
    const otro = await createManualCustomer(deps, colo, { name: "Tomás", phone: "11 5555-9999" });
    const otroId = otro.ok ? otro.value.id : "";
    await linkCustomers(deps, colo, manual, lucas, NOW);
    await linkCustomers(deps, colo, otroId, tomi, NOW);
    const list = await listCustomers(deps, colo, null);
    const items = list.ok ? list.value.items : [];
    expect(items.map((c) => c.fullName)).toEqual(["Lucas"]); // los vinculados no aparecen aparte (002)
    expect(items[0]!.linked).toEqual([
      { manualId: manual, name: "Juan", via: null },
      { manualId: otroId, name: "Tomás", via: "Tomi" },
    ]);
    await unlinkCustomer(deps, colo, manual, LATER);
    const after = await listCustomers(deps, colo, null);
    expect(after.ok && after.value.items.find((c) => c.id === lucas)!.linked).toEqual([{ manualId: otroId, name: "Tomás", via: "Tomi" }]);
    expect(after.ok && after.value.items.find((c) => c.id === manual)!.linked).toEqual([]);
  });
});
