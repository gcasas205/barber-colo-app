import type { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { barberStartsFor, book, bookByBarber, getDayAgenda, cancelByBarber, cancelByLink, openLink, rescheduleByBarber, rescheduleByLink, shareFor } from "@/modules/appointments";
import { approveLinking, createManualCustomer, linkCustomers, listCustomers, listPendingLinkings, rejectLinking, saveProfile, searchCustomers, searchLinkTargets, unlinkCustomer } from "@/modules/customers";
import { createCustomersStore } from "@/modules/customers/infrastructure/customers-store";
import type { Actor } from "@/modules/identity";
import { appointmentsDeps } from "@/server/appointments";
import { createDatabase, type Database } from "@/shared/db/client";
import { localDate } from "@/shared/kernel";
import { linkTokenHash } from "@/shared/security/link-token";
import { connect, createAuthUser, TEST_DATABASE_URL } from "./db";

vi.mock("server-only", () => ({}));
const { linkIssuer } = await import("@/server/links");

// Spec 005, T4: Colo carga turnos contra la base real, como `app_server`.
const APP_URL = TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@");
const DAY = "2026-11-26";
const at = (hhmm: string) => new Date(`${DAY}T${hhmm}:00-03:00`);
const now = at("08:00");
const env = { LINK_TOKEN_SECRET: "s".repeat(32), LINK_HASH_PEPPER: "p".repeat(32) };
const links = linkIssuer("https://colo.test", env);
const RUN = String(Date.now()).slice(-4);
/** Celular único por corrida (los clientes quedan en la base). */
const phone = (n: number) => `+5491171${RUN}${String(n).padStart(2, "0")}`;

let admin: Client;
let db: Database;
let other: Database;
let colo: Extract<Actor, { kind: "barber" }>;
let holder: { userId: string; customerId: string };

/** Borra los turnos del día de prueba (y su historial). */
async function clean() {
  const day = "lower(period) >= $1::timestamptz and lower(period) < $1::timestamptz + interval '1 day'";
  await admin.query(`delete from app.appointment_events where appointment_id in (select id from app.appointments where ${day})`, [`${DAY}T00:00-03:00`]);
  await admin.query(`delete from app.appointments where ${day}`, [`${DAY}T00:00-03:00`]);
}

beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  db = createDatabase(APP_URL);
  other = createDatabase(APP_URL);
  colo = { kind: "barber", userId: await createAuthUser(admin, { email: `colo-m-${RUN}@example.com` }), demo: false };
  const userId = await createAuthUser(admin, { email: `titular-m-${RUN}@example.com` });
  const { rows } = await admin.query(
    "insert into app.customers (role, account_user_id, full_name, phone_e164) values ('holder', $1, 'Lucía Peña', $2) returning id",
    [userId, phone(1)],
  );
  holder = { userId, customerId: rows[0].id };
});
beforeEach(clean);
afterAll(async () => {
  await clean();
  // Las vinculaciones apuntan a clientes: sin borrarlas, el borrado general de clientes de otros tests falla.
  await admin.query("delete from app.customer_links");
  await db.destroy();
  await other.destroy();
  await admin.end();
});

async function manualCustomer(name: string, n: number): Promise<string> {
  const r = await createManualCustomer({ store: createCustomersStore(db) }, colo, { name, phone: phone(n) });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value.id;
}

describe("Colo carga turnos contra la base (spec 005)", () => {
  it("RF-3 y caso 1: el cliente queda sin cuenta y cargado por Colo; con un celular ocupado, devuelve el que existe", async () => {
    const id = await manualCustomer("Juan Gómez", 2);
    const { rows } = await admin.query("select role, registered_by, is_demo from app.customers where id = $1", [id]);
    expect(rows[0]).toEqual({ role: "guest", registered_by: "barber", is_demo: false });
    const again = await createManualCustomer({ store: createCustomersStore(db) }, colo, { name: "Otro", phone: phone(1) });
    expect(again).toMatchObject({ ok: false, error: { existing: { id: holder.customerId, kind: "holder" } } });
  });

  it("RF-2: busca por nombre sin tildes y por parte del celular", async () => {
    const id = await manualCustomer("Álvaro Núñez", 3);
    const store = { store: createCustomersStore(db) };
    expect((await searchCustomers(store, colo, "alvaro nun")).map((c) => c.id)).toContain(id);
    expect((await searchCustomers(store, colo, `${RUN}03`)).map((c) => c.id)).toEqual([id]);
  });

  it("RF-5: guarda origen, evento de Colo y el hash del token del enlace; RF-9 rearma el mismo enlace", async () => {
    const juan = await manualCustomer("Juan Pérez", 4);
    const r = await bookByBarber(appointmentsDeps(db), colo, { customerId: juan, serviceId: await corte(), start: at("16:00") }, now, links);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const id = r.value.appointment.id;
    const { rows } = await admin.query("select origin, link_nonce, link_token_hash from app.appointments where id = $1", [id]);
    const token = r.value.share.text.split("/t#")[1]!;
    expect(rows[0].origin).toBe("barber");
    expect(new Uint8Array(rows[0].link_token_hash)).toEqual(linkTokenHash(env.LINK_HASH_PEPPER, token));
    const events = await admin.query("select actor, actor_user_id from app.appointment_events where appointment_id = $1", [id]);
    expect(events.rows).toEqual([{ actor: "barber", actor_user_id: colo.userId }]);
    expect(await shareFor(appointmentsDeps(db), colo, id, at("09:00"), links)).toEqual({ ok: true, value: r.value.share });
    // T7: la agenda lo marca como cargado por Colo; los horarios para cargar ya no lo ofrecen.
    const agenda = await getDayAgenda(appointmentsDeps(db), colo, localDate(DAY), now);
    expect(agenda.ok && agenda.value.items.map((i) => [i.id, i.origin])).toEqual([[id, "barber"]]);
    const starts = await barberStartsFor(appointmentsDeps(db), colo, await corte(), localDate(DAY), now);
    expect(starts.ok && starts.value.map((x) => x.label)).not.toContain("16:00");
  });

  it("caso 12: para el titular, sin enlace en la base", async () => {
    const r = await bookByBarber(appointmentsDeps(db), colo, { customerId: holder.customerId, serviceId: await corte(), start: at("16:00") }, now, links);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const { rows } = await admin.query("select link_nonce from app.appointments where id = $1", [r.value.appointment.id]);
    expect(rows[0].link_nonce).toBeNull();
    expect(r.value.share).toEqual({ phone: phone(1), text: expect.stringMatching(/^Hola Lucía! .*\nLo ves en la app\.$/) });
  });

  it("caso 2: Colo carga y un cliente reserva el mismo horario a la vez: queda uno solo", async () => {
    const juan = await manualCustomer("Juan Ruiz", 5);
    const titular: Actor = { kind: "customer", userId: holder.userId, customerId: holder.customerId, profileComplete: true, demo: false };
    const service = await corte();
    const both = await Promise.all([
      bookByBarber(appointmentsDeps(db), colo, { customerId: juan, serviceId: service, start: at("17:00") }, now, links),
      book(appointmentsDeps(other), titular, { serviceId: service, start: at("17:00") }, now),
    ]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.find((r) => !r.ok)).toMatchObject({ ok: false, error: "SLOT_TAKEN" });
  });
});

describe("el enlace contra la base (spec 005, T5)", () => {
  async function linked(n: number) {
    const juan = await manualCustomer(`Enlace Prueba ${n}`, n);
    const r = await bookByBarber(appointmentsDeps(db), colo, { customerId: juan, serviceId: await corte(), start: at("16:00") }, now, links);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return { id: r.value.appointment.id, req: { token: r.value.share.text.split("/t#")[1]!, ipHash: `ip-${RUN}-${n}` } };
  }

  it("RF-11 y RF-16: abre por el hash del token y muestra el último cambio de Colo", async () => {
    const { id, req } = await linked(10);
    expect((await rescheduleByBarber(appointmentsDeps(db), colo, id, at("17:00"), "Se me cruzó algo", at("09:00"))).ok).toBe(true);
    const r = await openLink(appointmentsDeps(db), links, req, at("09:30"));
    expect(r).toMatchObject({ ok: true, value: { firstName: "Enlace", start: at("17:00"), notice: { fromStart: at("16:00"), reason: "Se me cruzó algo" } } });
  });

  it("RF-16: si Colo lo cancela, el enlace muestra el motivo y no deja cambiarlo", async () => {
    const { id, req } = await linked(13);
    expect((await cancelByBarber(appointmentsDeps(db), colo, id, "Me enfermé", at("09:00"))).ok).toBe(true);
    expect(await openLink(appointmentsDeps(db), links, req, at("09:30"))).toMatchObject({ ok: true, value: { status: "cancelled", notice: { kind: "cancelled", reason: "Me enfermé" } } });
    expect(await cancelByLink(appointmentsDeps(db), links, req, false, at("09:31"))).toEqual({ ok: false, error: "INVALID" });
  });

  it("RF-12: cambia y cancela sin sesión; al cancelar se borra el enlace y deja de servir", async () => {
    const { id, req } = await linked(11);
    expect((await rescheduleByLink(appointmentsDeps(db), links, req, at("18:00"), false, at("09:00"))).ok).toBe(true);
    expect(await cancelByLink(appointmentsDeps(db), links, req, false, at("09:05"))).toEqual({ ok: true, value: { late: false } });
    const { rows } = await admin.query("select status, link_nonce, link_token_hash from app.appointments where id = $1", [id]);
    expect(rows[0]).toEqual({ status: "cancelled", link_nonce: null, link_token_hash: null });
    const events = await admin.query("select actor, actor_user_id, kind from app.appointment_events where appointment_id = $1 order by id", [id]);
    expect(events.rows.slice(1)).toEqual([
      { actor: "customer", actor_user_id: null, kind: "rescheduled" },
      { actor: "customer", actor_user_id: null, kind: "cancelled" },
    ]);
    expect(await openLink(appointmentsDeps(db), links, req, at("09:06"))).toEqual({ ok: false, error: "INVALID" });
  });

  it("RF-15: los fallos quedan en link_attempts con el hash de la IP y, con 20, se deja de buscar", async () => {
    const { req } = await linked(12);
    const ipHash = req.ipHash;
    for (let i = 0; i < 20; i++) await openLink(appointmentsDeps(db), links, { token: "x".repeat(43), ipHash }, at("09:00"));
    const { rows } = await admin.query("select count(*)::int as n from app.link_attempts where ip_hash = $1", [ipHash]);
    expect(rows[0].n).toBe(20);
    expect(await openLink(appointmentsDeps(db), links, req, at("09:01"))).toEqual({ ok: false, error: "INVALID" });
    await admin.query("delete from app.link_attempts where ip_hash = $1", [ipHash]);
  });
});

describe("vincular y desvincular contra la base (spec 005, T6)", () => {
  const newLink = (id: string) => links.issue(id);

  async function withAppointment(name: string, n: number) {
    const manual = await manualCustomer(name, n);
    const r = await bookByBarber(appointmentsDeps(db), colo, { customerId: manual, serviceId: await corte(), start: at("16:00") }, now, links);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return { manual, appointmentId: r.value.appointment.id };
  }
  async function account(n: number, name: string) {
    const userId = await createAuthUser(admin, { email: `cuenta-${RUN}-${n}@example.com` });
    const { rows } = await admin.query("insert into app.customers (role, account_user_id, full_name) values ('holder', $1, $2) returning id", [userId, name]);
    return { userId, customerId: rows[0].id as string };
  }

  it("caso 7 (RF-18, 2026-12-25): una cuenta que carga el celular del cliente queda PENDIENTE: no se mueve nada y el enlace sigue sirviendo", async () => {
    const { manual, appointmentId } = await withAppointment("Juan Siete", 20);
    const share = await shareFor(appointmentsDeps(db), colo, appointmentId, now, links);
    const req = { token: share.ok ? share.value.text.split("/t#")[1]! : "", ipHash: `ip-${RUN}-20` };
    const cuenta = await account(20, "Juan Cuenta");
    const actor: Actor = { kind: "customer", userId: cuenta.userId, customerId: cuenta.customerId, profileComplete: false, demo: false };
    expect(await saveProfile({ store: createCustomersStore(db) }, actor, { name: "Juan Siete", phone: phone(20), birthday: null }, now)).toEqual({ ok: true, value: { merged: true } });
    const { rows } = await admin.query("select customer_id, link_token_hash is not null as has_link from app.appointments where id = $1", [appointmentId]);
    expect(rows[0]).toEqual({ customer_id: manual, has_link: true });
    expect((await openLink(appointmentsDeps(db), links, req, at("09:00"))).ok).toBe(true); // el enlace del cliente sigue sirviendo
    const pending = await listPendingLinkings({ store: createCustomersStore(db) }, colo);
    expect(pending).toContainEqual(expect.objectContaining({ manualId: manual, manualName: "Juan Siete", targetName: "Juan Siete" }));
    const link = await admin.query("select linked_by, approved_at, moved_appointment_ids from app.customer_links where manual_customer_id = $1", [manual]);
    expect(link.rows).toEqual([{ linked_by: "system", approved_at: null, moved_appointment_ids: [] }]);
  });

  it("RF-18: Colo aprueba: el turno pasa a la cuenta, el enlace deja de servir, y se puede desvincular", async () => {
    const { manual, appointmentId } = await withAppointment("Juan Aprueba", 25);
    const share = await shareFor(appointmentsDeps(db), colo, appointmentId, now, links);
    const req = { token: share.ok ? share.value.text.split("/t#")[1]! : "", ipHash: `ip-${RUN}-25` };
    const cuenta = await account(25, "Juan Cuenta Aprueba");
    const actor: Actor = { kind: "customer", userId: cuenta.userId, customerId: cuenta.customerId, profileComplete: false, demo: false };
    const store = { store: createCustomersStore(db), newLink };
    await saveProfile(store, actor, { name: "Juan Aprueba", phone: phone(25), birthday: null }, now);
    expect(await unlinkCustomer(store, colo, manual, at("09:03"))).toEqual({ ok: false, error: "NOT_LINKED" }); // pendiente: se rechaza, no se desvincula
    expect(await approveLinking(store, colo, manual, at("09:05"))).toEqual({ ok: true, value: undefined });
    const { rows } = await admin.query("select customer_id, link_token_hash from app.appointments where id = $1", [appointmentId]);
    expect(rows[0]).toEqual({ customer_id: cuenta.customerId, link_token_hash: null });
    expect(await openLink(appointmentsDeps(db), links, req, at("09:06"))).toEqual({ ok: false, error: "INVALID" });
    const link = await admin.query("select approved_at is not null as approved, moved_appointment_ids from app.customer_links where manual_customer_id = $1", [manual]);
    expect(link.rows).toEqual([{ approved: true, moved_appointment_ids: [appointmentId] }]);
    expect((await listPendingLinkings(store, colo)).some((p) => p.manualId === manual)).toBe(false);
    expect(await approveLinking(store, colo, manual, at("09:07"))).toEqual({ ok: false, error: "NOT_PENDING" });
  });

  it("RF-18: Colo rechaza: a la cuenta se le saca el celular y el cliente sigue con su turno y su enlace", async () => {
    const { manual, appointmentId } = await withAppointment("Juan Rechaza", 26);
    const share = await shareFor(appointmentsDeps(db), colo, appointmentId, now, links);
    const req = { token: share.ok ? share.value.text.split("/t#")[1]! : "", ipHash: `ip-${RUN}-26` };
    const cuenta = await account(26, "Juan Cuenta Rechaza");
    const actor: Actor = { kind: "customer", userId: cuenta.userId, customerId: cuenta.customerId, profileComplete: false, demo: false };
    const store = { store: createCustomersStore(db), newLink };
    await saveProfile(store, actor, { name: "Juan Rechaza", phone: phone(26), birthday: null }, now);
    expect(await rejectLinking(store, colo, manual, at("09:05"))).toEqual({ ok: true, value: undefined });
    const acc = await admin.query("select phone_e164 from app.customers where id = $1", [cuenta.customerId]);
    expect(acc.rows[0].phone_e164).toBeNull();
    const man = await admin.query("select linked_to from app.customers where id = $1", [manual]);
    expect(man.rows[0].linked_to).toBeNull();
    const { rows } = await admin.query("select customer_id from app.appointments where id = $1", [appointmentId]);
    expect(rows[0].customer_id).toBe(manual);
    expect((await openLink(appointmentsDeps(db), links, req, at("09:06"))).ok).toBe(true);
    expect(await rejectLinking(store, colo, manual, at("09:07"))).toEqual({ ok: false, error: "NOT_PENDING" });
  });

  it("RF-18: a un cliente con vinculación pendiente no se le cargan turnos nuevos (se resuelve primero)", async () => {
    const manual = await manualCustomer("Juan Pendiente", 27);
    const cuenta = await account(27, "Juan Cuenta Pendiente");
    const actor: Actor = { kind: "customer", userId: cuenta.userId, customerId: cuenta.customerId, profileComplete: false, demo: false };
    await saveProfile({ store: createCustomersStore(db) }, actor, { name: "Juan Pendiente", phone: phone(27), birthday: null }, now);
    const r = await bookByBarber(appointmentsDeps(db), colo, { customerId: manual, serviceId: await corte(), start: at("17:00") }, now, links);
    expect(r).toEqual({ ok: false, error: "CUSTOMER_NOT_FOUND" });
  });

  it("casos 13 y 14: Colo vincula (el enlace deja de servir) y desvincula (enlace nuevo; el viejo no vuelve)", async () => {
    const { manual, appointmentId } = await withAppointment("Juan Trece", 21);
    const oldToken = (await shareFor(appointmentsDeps(db), colo, appointmentId, now, links));
    const oldReq = { token: oldToken.ok ? oldToken.value.text.split("/t#")[1]! : "", ipHash: `ip-${RUN}-21` };
    const cuenta = await account(21, "Lucía Trece");
    const store = { store: createCustomersStore(db), newLink };
    expect(await linkCustomers(store, colo, manual, cuenta.customerId, now)).toEqual({ ok: true, value: undefined });
    expect(await openLink(appointmentsDeps(db), links, oldReq, at("09:00"))).toEqual({ ok: false, error: "INVALID" });
    expect(await unlinkCustomer(store, colo, manual, at("09:05"))).toEqual({ ok: true, value: undefined });
    const { rows } = await admin.query("select customer_id, link_token_hash is not null as has_link from app.appointments where id = $1", [appointmentId]);
    expect(rows[0]).toEqual({ customer_id: manual, has_link: true });
    expect(await openLink(appointmentsDeps(db), links, oldReq, at("09:06"))).toEqual({ ok: false, error: "INVALID" });
    const again = await shareFor(appointmentsDeps(db), colo, appointmentId, at("09:06"), links);
    const newReq = { token: again.ok ? again.value.text.split("/t#")[1]! : "", ipHash: `ip-${RUN}-21b` };
    expect((await openLink(appointmentsDeps(db), links, newReq, at("09:07"))).ok).toBe(true);
  });

  it("T9: Clientes busca con quién vincular (sin otros sin cuenta) y muestra en el titular a quién tiene vinculado", async () => {
    const manual = await manualCustomer("Vinculo Nueve", 24);
    const cuenta = await account(24, `Vinculo Titular ${RUN}`);
    const { rows } = await admin.query(
      "insert into app.customers (role, account_user_id, full_name) values ('dependent', $1, $2) returning id",
      [cuenta.userId, `Vinculo Hijo ${RUN}`],
    );
    const store = { store: createCustomersStore(db) };
    const found = await searchLinkTargets(store, colo, `vinculo`);
    expect(found.map((c) => c.id)).toEqual(expect.arrayContaining([cuenta.customerId, rows[0].id]));
    expect(found.map((c) => c.id)).not.toContain(manual);
    expect(found.find((c) => c.id === rows[0].id)).toMatchObject({ kind: "dependent", holderName: `Vinculo Titular ${RUN}` });
    expect((await linkCustomers(store, colo, manual, rows[0].id, now)).ok).toBe(true);
    const list = await listCustomers(store, colo, null);
    const card = list.ok ? list.value.items.find((c) => c.id === cuenta.customerId) : undefined;
    expect(card?.linked).toEqual([{ manualId: manual, name: "Vinculo Nueve", via: `Vinculo Hijo ${RUN}` }]);
    expect(list.ok && list.value.items.some((c) => c.id === manual)).toBe(false);
  });

  it("RNF-3: el mismo cliente vinculado a dos cuentas a la vez: queda una sola vinculación", async () => {
    const manual = await manualCustomer("Juan Doble", 22);
    const [a, b] = [await account(22, "Cuenta A"), await account(23, "Cuenta B")];
    const both = await Promise.all([
      linkCustomers({ store: createCustomersStore(db) }, colo, manual, a.customerId, now),
      linkCustomers({ store: createCustomersStore(other) }, colo, manual, b.customerId, now),
    ]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.find((r) => !r.ok)).toEqual({ ok: false, error: "NOT_LINKABLE" });
    const { rows } = await admin.query("select count(*)::int as n from app.customer_links where manual_customer_id = $1", [manual]);
    expect(rows[0].n).toBe(1);
  });
});

async function corte(): Promise<string> {
  return (await admin.query("select id::text from app.services where name = 'Corte'")).rows[0].id;
}
