import type { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { book, bookByBarber, cancelByBarber, cancelByLink, getMyAppointments, openLink, rescheduleByBarber, rescheduleByLink, shareFor } from "@/modules/appointments";
import { approveLinking, createManualCustomer, linkCustomers, listLinkedManuals, listPendingLinkings, rejectLinking, saveProfile, searchCustomers, unlinkCustomer } from "@/modules/customers";
import { createCustomersStore } from "@/modules/customers/infrastructure/customers-store";
import type { Actor } from "@/modules/identity";
import { appointmentsDeps } from "@/server/appointments";
import { createDatabase, type Database } from "@/shared/db/client";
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
const links = linkIssuer("https://colo.test", () => env);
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

/** Una cuenta (titular) nueva, para vincular. */
async function account(n: number, name: string) {
  const userId = await createAuthUser(admin, { email: `cuenta-${RUN}-${n}@example.com` });
  const { rows } = await admin.query("insert into app.customers (role, account_user_id, full_name) values ('holder', $1, $2) returning id", [userId, name]);
  return { userId, customerId: rows[0].id as string };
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
  });

  it("caso 12: para el titular, sin enlace en la base", async () => {
    const r = await bookByBarber(appointmentsDeps(db), colo, { customerId: holder.customerId, serviceId: await corte(), start: at("16:00") }, now, links);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const { rows } = await admin.query("select link_nonce from app.appointments where id = $1", [r.value.appointment.id]);
    expect(rows[0].link_nonce).toBeNull();
    expect(r.value.share).toEqual({ phone: phone(1), text: expect.stringMatching(/^Hola Lucía! .*\nLo ves en la app\.$/), link: null });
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

  it("RF-16: el aviso de Colo se va si el cliente cambia el turno después", async () => {
    const { id, req } = await linked(14);
    expect((await rescheduleByBarber(appointmentsDeps(db), colo, id, at("17:00"), "Se me cruzó algo", at("09:00"))).ok).toBe(true);
    expect(await openLink(appointmentsDeps(db), links, req, at("09:30"))).toMatchObject({ ok: true, value: { notice: { kind: "rescheduled" } } });
    expect((await rescheduleByLink(appointmentsDeps(db), links, req, at("18:00"), false, at("09:40"))).ok).toBe(true);
    expect(await openLink(appointmentsDeps(db), links, req, at("09:50"))).toMatchObject({ ok: true, value: { start: at("18:00"), notice: null } });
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

describe("el enlace es de su turno y la búsqueda no trae lo que ya no vale (spec 005)", () => {
  it("RF-24: el enlace de un turno abre y cancela solo ese turno, no el de otro cliente", async () => {
    const [a, b] = [await manualCustomer("Token Uno", 34), await manualCustomer("Token Dos", 35)];
    const book1 = async (c: string, t: string) => {
      const r = await bookByBarber(appointmentsDeps(db), colo, { customerId: c, serviceId: await corte(), start: at(t) }, now, links);
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      return { id: r.value.appointment.id, req: { token: r.value.share.text.split("/t#")[1]!, ipHash: `ip-${RUN}-tk` } };
    };
    const [ta, tb] = [await book1(a, "16:00"), await book1(b, "17:00")];
    const viewA = await openLink(appointmentsDeps(db), links, ta.req, at("09:00"));
    expect(viewA).toMatchObject({ ok: true, value: { firstName: "Token", start: at("16:00") } });
    expect(await cancelByLink(appointmentsDeps(db), links, ta.req, false, at("09:00"))).toEqual({ ok: true, value: { late: false } });
    const rows = await admin.query("select id, status from app.appointments where id = any($1)", [[ta.id, tb.id]]);
    expect(Object.fromEntries(rows.rows.map((r) => [r.id, r.status]))).toEqual({ [ta.id]: "cancelled", [tb.id]: "reserved" });
    expect((await openLink(appointmentsDeps(db), links, tb.req, at("09:00"))).ok).toBe(true);
  });

  it("RF-2: la búsqueda no trae a los vinculados ni a los dados de baja", async () => {
    const tag = `Zzbusca${RUN}`; // único por corrida: los clientes quedan en la base
    const [vinculado, baja] = [await manualCustomer(`${tag} Vinculado`, 36), await manualCustomer(`${tag} Baja`, 37)];
    const cuenta = await account(36, "Cuenta Busca");
    await linkCustomers({ store: createCustomersStore(db) }, colo, vinculado, cuenta.customerId, now);
    await admin.query("update app.customers set anonymized_at = now(), full_name = 'Cliente dado de baja' where id = $1", [baja]);
    const store = { store: createCustomersStore(db) };
    expect(await searchCustomers(store, colo, tag)).toEqual([]);
  });

  it("vincular: con solo cuentas, la búsqueda trae a la cuenta aunque haya 10 clientes sin cuenta con ese nombre", async () => {
    const tag = `Zzvinc${RUN}`;
    for (let i = 0; i < 11; i++) await manualCustomer(`${tag} Sin Cuenta ${i}`, 60 + i);
    const cuenta = await account(71, `${tag} Titular`);
    const store = { store: createCustomersStore(db) };
    expect((await searchCustomers(store, colo, tag)).map((c) => c.id)).not.toContain(cuenta.customerId); // sin filtro: los 10 primeros son sin cuenta
    expect((await searchCustomers(store, colo, tag, { accountsOnly: true })).map((c) => c.id)).toEqual([cuenta.customerId]);
  });

  it("RF-10: el turno de una persona a cargo se le avisa al celular y con el nombre del titular", async () => {
    const cuenta = await account(38, "Madre Treinta y Ocho");
    await admin.query("update app.customers set phone_e164 = $1 where id = $2", [phone(38), cuenta.customerId]);
    const hijo = await admin.query("insert into app.customers (role, account_user_id, full_name) values ('dependent', $1, 'Tomi Treinta') returning id", [cuenta.userId]);
    const r = await bookByBarber(appointmentsDeps(db), colo, { customerId: hijo.rows[0].id, serviceId: await corte(), start: at("12:00") }, now, links);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.value.share).toEqual({ phone: phone(38), text: expect.stringMatching(/^Hola Madre! Te anoté el turno de Tomi con Colo/), link: null });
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

  /** La cuenta `n` se registra con el celular del cliente que cargó Colo: queda pendiente. */
  async function registered(name: string, n: number) {
    const { manual, appointmentId } = await withAppointment(name, n);
    const cuenta = await account(n, `${name} Cuenta`);
    const actor: Actor = { kind: "customer", userId: cuenta.userId, customerId: cuenta.customerId, profileComplete: false, demo: false };
    const saved = await saveProfile({ store: createCustomersStore(db) }, actor, { name, phone: phone(n), birthday: null }, now);
    const link = (await shareFor(appointmentsDeps(db), colo, appointmentId, now, links)) as { ok: true; value: { text: string } };
    return { manual, appointmentId, cuenta, actor, saved, req: { token: link.value.text.split("/t#")[1]!, ipHash: `ip-${RUN}-${n}` } };
  }
  const turnoRow = async (id: string) => (await admin.query("select customer_id, link_token_hash is not null as has_link from app.appointments where id = $1", [id])).rows[0];

  it("caso 7 (RF-18, 2026-12-25): una cuenta que carga el celular de un cliente queda unida pero PENDIENTE: el turno y el enlace no se tocan", async () => {
    const r = await registered("Juan Siete", 20);
    expect(r.saved).toEqual({ ok: true, value: { merged: true } });
    expect(await turnoRow(r.appointmentId)).toEqual({ customer_id: r.manual, has_link: true });
    expect((await openLink(appointmentsDeps(db), links, r.req, at("09:00"))).ok).toBe(true); // el enlace sigue sirviendo
    const pending = await listPendingLinkings({ store: createCustomersStore(db) }, colo);
    expect(pending).toContainEqual(expect.objectContaining({ manualId: r.manual, manualName: expect.stringContaining("Juan Siete") }));
    const row = await admin.query("select linked_by, approved_at, moved_appointment_ids from app.customer_links where manual_customer_id = $1", [r.manual]);
    expect(row.rows).toEqual([{ linked_by: "system", approved_at: null, moved_appointment_ids: [] }]);
    expect((await listLinkedManuals({ store: createCustomersStore(db) }, colo, [r.cuenta.customerId]))[r.cuenta.customerId]).toBeUndefined(); // 'Vinculados' solo muestra lo aprobado
  });

  it("aprobar: el turno pasa a la cuenta y el enlace deja de servir", async () => {
    const r = await registered("Juan Veinte", 30);
    const deps = { store: createCustomersStore(db) };
    expect(await approveLinking(deps, colo, r.manual, now)).toEqual({ ok: true, value: undefined });
    expect(await turnoRow(r.appointmentId)).toEqual({ customer_id: r.cuenta.customerId, has_link: false });
    expect(await openLink(appointmentsDeps(db), links, r.req, at("09:01"))).toEqual({ ok: false, error: "INVALID" });
    expect((await listLinkedManuals(deps, colo, [r.cuenta.customerId]))[r.cuenta.customerId]).toEqual([expect.objectContaining({ by: "system" })]);
    expect(await approveLinking(deps, colo, r.manual, now)).toEqual({ ok: false, error: "NOT_PENDING" });
  });

  it("rechazar: a la cuenta se le saca el celular y el cliente queda como estaba, con su enlace", async () => {
    const r = await registered("Juan Veintiuno", 31);
    expect(await rejectLinking({ store: createCustomersStore(db) }, colo, r.manual, now)).toEqual({ ok: true, value: undefined });
    const cuenta = await admin.query("select phone_e164 from app.customers where id = $1", [r.cuenta.customerId]);
    const manual = await admin.query("select linked_to, phone_e164 from app.customers where id = $1", [r.manual]);
    expect(cuenta.rows[0].phone_e164).toBeNull();
    expect(manual.rows[0]).toEqual({ linked_to: null, phone_e164: phone(31) });
    expect(await turnoRow(r.appointmentId)).toEqual({ customer_id: r.manual, has_link: true });
    expect((await openLink(appointmentsDeps(db), links, r.req, at("09:02"))).ok).toBe(true);
    expect(await listPendingLinkings({ store: createCustomersStore(db) }, colo)).not.toContainEqual(expect.objectContaining({ manualId: r.manual }));
  });

  it("la base no deja una vinculación de Colo sin aprobar", async () => {
    const manual = await manualCustomer("Check Aprobada", 32);
    const cuenta = await account(32, "Check Cuenta");
    await expect(
      admin.query("insert into app.customer_links (manual_customer_id, target_customer_id, linked_at, linked_by, linked_by_user_id) values ($1, $2, now(), 'barber', $3)", [manual, cuenta.customerId, colo.userId]),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("RF-22b: desvincular con el celular tomado por otro cliente da PHONE_TAKEN de verdad (el índice único)", async () => {
    const { manual } = await withAppointment("Juan Tomado", 33);
    const cuenta = await account(33, "Cuenta Tomada");
    const store = { store: createCustomersStore(db), newLink };
    expect((await linkCustomers(store, colo, manual, cuenta.customerId, now)).ok).toBe(true);
    await admin.query("update app.customers set phone_e164 = $1 where id = $2", [phone(33), cuenta.customerId]); // la cuenta toma el celular
    expect(await unlinkCustomer(store, colo, manual, at("09:10"))).toEqual({ ok: false, error: "PHONE_TAKEN" });
    const row = await admin.query("select linked_to from app.customers where id = $1", [manual]);
    expect(row.rows[0].linked_to).toBe(cuenta.customerId);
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

  it("RF-22b: lo vinculado a una persona a cargo se ve en la cuenta del titular, y al desvincular desaparece", async () => {
    const cuenta = await account(24, "Titular Veinticuatro");
    const { rows } = await admin.query("insert into app.customers (role, account_user_id, full_name) values ('dependent', $1, 'Tomi Veinticuatro') returning id", [cuenta.userId]);
    const [a, b] = [await manualCustomer("Manual A", 25), await manualCustomer("Manual B", 26)];
    const store = { store: createCustomersStore(db), newLink };
    expect((await linkCustomers(store, colo, a, cuenta.customerId, now)).ok).toBe(true);
    expect((await linkCustomers(store, colo, b, rows[0].id, at("09:30"))).ok).toBe(true);
    const listed = await listLinkedManuals(store, colo, [cuenta.customerId]);
    expect(listed[cuenta.customerId]).toEqual([
      { manualId: b, manualName: expect.stringContaining("Manual B"), targetName: "Tomi Veinticuatro", by: "barber", linkedAt: expect.any(Date) },
      { manualId: a, manualName: expect.stringContaining("Manual A"), targetName: "Titular Veinticuatro", by: "barber", linkedAt: expect.any(Date) },
    ]);
    expect(await listLinkedManuals(store, colo, [(await account(27, "Otra")).customerId])).toEqual({});
    expect((await unlinkCustomer(store, colo, b, at("09:40"))).ok).toBe(true);
    expect((await listLinkedManuals(store, colo, [cuenta.customerId]))[cuenta.customerId]?.map((l) => l.manualId)).toEqual([a]);
  });

  it("RF-22: al vincular a un cliente con turno a una cuenta que ya tiene otro, la cuenta ve los dos", async () => {
    const cuenta = await account(28, "Titular Veintiocho");
    const own = await bookByBarber(appointmentsDeps(db), colo, { customerId: cuenta.customerId, serviceId: await corte(), start: at("11:00") }, now, links);
    const { manual, appointmentId } = await withAppointment("Juan Veintiocho", 29);
    if (!own.ok) throw new Error(JSON.stringify(own.error));
    expect((await linkCustomers({ store: createCustomersStore(db) }, colo, manual, cuenta.customerId, now)).ok).toBe(true);
    const titular: Actor = { kind: "customer", userId: cuenta.userId, customerId: cuenta.customerId, profileComplete: true, demo: false };
    const mine = await getMyAppointments(appointmentsDeps(db), titular, now);
    expect(mine.appointments.map((a) => a.id).sort()).toEqual([own.value.appointment.id, appointmentId].sort());
    expect(await book(appointmentsDeps(db), titular, { serviceId: await corte(), start: at("18:00") }, now)).toMatchObject({ ok: false, error: { hasUpcoming: expect.anything() } }); // no puede reservar otro: por el límite, no por otra causa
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
