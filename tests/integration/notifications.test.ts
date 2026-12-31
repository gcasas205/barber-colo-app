import { sql } from "kysely";
import type { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { book, bookByBarber, cancelByBarber, cancelByCustomer, rescheduleByBarber, type LinkIssuer } from "@/modules/appointments";
import { addDependent, linkInTx, removeDependent } from "@/modules/customers";
import type { Actor } from "@/modules/identity";
import { deliverPending, getInbox, markInboxRead, sendTest, subscribe, unreadCount, useNoticeAction } from "@/modules/notifications";
import { appointmentsDeps } from "@/server/appointments";
import { customersStore } from "@/server/customers";
import { notificationsDeps, notifierFor, reachableAppointments } from "@/server/notifications";
import { createDatabase, type Database } from "@/shared/db/client";
import { purgeDemo, runPurge } from "../../scripts/purge-demo.mts";
import { connect, createAuthUser, TEST_DATABASE_URL } from "./db";

vi.mock("server-only", () => ({}));

// Spec 006, T4: avisos con la base real, como `app_server` (RF-13, RF-22, RF-25 a RF-34, RF-44, casos 4 a 6 y 21).
const APP_URL = TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@");
const at = (hhmm: string, day = "2026-11-25") => new Date(`${day}T${hhmm}:00-03:00`);
const now = at("08:00");
const RUN = String(Date.now()).slice(-4);
const SECRET = "s".repeat(32);
let admin: Client;
let db: Database;
let other: Database;
let corte: string;
let colo: Actor;

const links: LinkIssuer = {
  issue: () => ({ nonce: new Uint8Array(16).fill(1), hash: new Uint8Array(32).map(() => Math.floor(Math.random() * 256)), url: "https://x/t#t" }),
  url: () => "https://x/t#t",
  hash: () => null,
};

const phone = (n: number) => `+549117100${String((n + Number(RUN)) % 10000).padStart(4, "0")}`;
async function guestCustomer(name: string, n: number): Promise<string> {
  const { rows } = await admin.query("insert into app.customers (role, full_name, phone_e164) values ('guest', $1, $2) returning id", [name, phone(n)]);
  return rows[0].id;
}
async function guestDevice(customerId: string): Promise<Actor & { kind: "guest"; customerId: string }> {
  const userId = await createAuthUser(admin, { anonymous: true });
  await admin.query("insert into app.guest_devices (auth_user_id, customer_id) values ($1, $2)", [userId, customerId]);
  return { kind: "guest", userId, customerId };
}
async function holder(name: string, n: number): Promise<Actor & { kind: "customer"; customerId: string }> {
  const userId = await createAuthUser(admin, { email: `avisos-${RUN}-${n}-${Math.random().toString(36).slice(2, 8)}@example.com` });
  const { rows } = await admin.query("insert into app.customers (role, account_user_id, full_name, phone_e164) values ('holder', $1, $2, $3) returning id", [
    userId,
    name,
    phone(n),
  ]);
  return { kind: "customer", userId, customerId: rows[0].id, profileComplete: true, demo: false };
}
async function notices() {
  const { rows } = await admin.query(
    "select audience, recipient_user_id, customer_id, appointment_id, kind, title, body, url, actions, push_status from app.notifications order by id",
  );
  return rows;
}
const appointmentOf = async (customerId: string) =>
  (await admin.query("select id from app.appointments where customer_id = $1", [customerId])).rows[0]?.id as string;

async function clean() {
  await admin.query(`delete from app.notifications; delete from app.push_subscriptions; delete from app.customer_links; delete from app.appointment_events;
    delete from app.appointments; delete from app.agenda_views; delete from app.guest_devices; delete from app.demo_accounts;
    delete from app.customers where linked_to is not null; delete from app.customers where full_name like '%Aviso%'`);
}

beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  db = createDatabase(APP_URL);
  other = createDatabase(APP_URL);
  corte = (await admin.query("select id::text from app.services where name = 'Corte'")).rows[0].id;
  colo = { kind: "barber", userId: await createAuthUser(admin, { email: `colo-avisos-${RUN}@example.com` }), demo: true };
});
beforeEach(clean);
afterAll(async () => {
  await clean();
  await db.destroy();
  await other.destroy();
  await admin.end();
});

describe("avisos de turnos (RF-25 a RF-34)", () => {
  it("RF-25: un cliente reserva y Colo recibe el aviso; el cliente no (RF-35)", async () => {
    const ana = await guestDevice(await guestCustomer("Ana Aviso", 1));
    const r = await book(appointmentsDeps(db), ana, { serviceId: corte, start: at("16:00") }, now);
    expect(r.ok).toBe(true);
    expect(await notices()).toEqual([
      expect.objectContaining({
        audience: "barber",
        recipient_user_id: null,
        customer_id: ana.customerId,
        kind: "appointment_booked",
        title: "Nuevo turno",
        body: "Ana reservó Corte para hoy a las 16:00.",
        url: "/colo?dia=2026-11-25",
        push_status: "skipped",
      }),
    ]);
  });

  it("RF-13: el aviso va en la misma transacción: si el cambio se deshace, el aviso también", async () => {
    const customerId = await guestCustomer("Beto Aviso", 2);
    const results: string[] = [];
    const recording = appointmentsDeps(db, {
      notifier: (tx) => ({ notify: async (input, at) => (results.push(await notifierFor(tx).notify(input, at)), "queued") }),
    });
    await expect(
      recording.transaction(async (tx) => {
        const id = await tx.insert({ customerId, serviceId: corte, period: { start: at("17:00"), end: at("17:30") }, status: "reserved", priceCents: 1_800_000, bookedAt: now, origin: "customer" });
        await tx.addEvent({ appointmentId: id, at: now, actor: "customer", actorUserId: null, kind: "booked", from: null, to: { start: at("17:00"), end: at("17:30") }, late: false, reason: null });
        throw new Error("se deshace");
      }),
    ).rejects.toThrow("se deshace");
    expect(results).toEqual(["queued"]); // se creó adentro…
    expect(await notices()).toEqual([]); // …y se fue con el rollback
  });

  it("RF-22: si crear el aviso falla en la base, la reserva igual se guarda", async () => {
    const ana = await guestDevice(await guestCustomer("Carla Aviso", 3));
    const broken = appointmentsDeps(db, {
      notifier: (tx) => ({
        notify: async () => {
          await sql`select 1 / 0`.execute(tx);
          return "queued";
        },
      }),
    });
    const r = await book(broken, ana, { serviceId: corte, start: at("16:00") }, now);
    expect(r.ok).toBe(true);
    expect((await admin.query("select count(*)::int as n from app.appointments")).rows[0].n).toBe(1);
    expect(await notices()).toEqual([]);
  });

  it("RF-26, RF-28, RF-33 y caso 5: el cliente cancela (aviso a Colo); Colo cancela (aviso solo al celular que lo sacó)", async () => {
    const customerId = await guestCustomer("Dani Aviso", 4);
    const a = await guestDevice(customerId);
    const b = await guestDevice(customerId); // otro celular con el mismo número
    await book(appointmentsDeps(db), a, { serviceId: corte, start: at("16:00") }, now);
    const first = await appointmentOf(customerId);
    expect((await cancelByCustomer(appointmentsDeps(db), a, first, false, now)).ok).toBe(true);
    await book(appointmentsDeps(db), a, { serviceId: corte, start: at("18:00") }, now);
    const second = (await admin.query("select id from app.appointments where customer_id = $1 and status = 'reserved'", [customerId])).rows[0].id;
    expect((await cancelByBarber(appointmentsDeps(db), colo, second, "Me surgió algo", now)).ok).toBe(true);
    const rows = await notices();
    expect(rows.map((n) => [n.audience, n.kind, n.body])).toEqual([
      ["barber", "appointment_booked", "Dani reservó Corte para hoy a las 16:00."],
      ["barber", "appointment_cancelled", "Dani canceló su turno de hoy a las 16:00."],
      ["barber", "appointment_booked", "Dani reservó Corte para hoy a las 18:00."],
      ["customer", "appointment_cancelled", "Tu turno de hoy a las 18:00: Me surgió algo. Tocá para elegir otro horario."],
    ]);
    expect(rows[3]).toMatchObject({ recipient_user_id: a.userId, url: "/reservar" });
    expect(rows.some((n) => n.recipient_user_id === b.userId)).toBe(false);
  });

  it("RF-30, RF-34 y caso 6: Colo carga un turno a un cliente sin cuenta: no hay aviso; a un titular, sí, con 'Cancelar turno'", async () => {
    const manual = await guestCustomer("Eli Aviso", 5);
    await admin.query("update app.customers set registered_by = 'barber' where id = $1", [manual]);
    expect((await bookByBarber(appointmentsDeps(db), colo, { customerId: manual, serviceId: corte, start: at("16:00") }, now, links)).ok).toBe(true);
    expect(await notices()).toEqual([]);
    const lucas = await holder("Lucas Aviso", 6);
    expect((await bookByBarber(appointmentsDeps(db), colo, { customerId: lucas.customerId, serviceId: corte, start: at("17:00") }, now, links)).ok).toBe(true);
    expect(await notices()).toEqual([
      expect.objectContaining({
        audience: "customer",
        recipient_user_id: lucas.userId,
        kind: "appointment_booked_by_barber",
        title: "Colo te anotó un turno",
        body: "Corte, hoy a las 17:00. Precio: $ 18.000.",
        actions: ["cancel"],
      }),
    ]);
  });

  it("RF-32 y caso 4: el titular reserva para Tomi y Colo lo mueve: el aviso le llega al titular nombrando a Tomi", async () => {
    const lucas = await holder("Lucas Aviso", 7);
    const tomi = await addDependent({ store: customersStore(db) }, lucas, { name: "Tomi Aviso", birthday: null });
    if (!tomi.ok) throw new Error("tomi");
    expect((await book(appointmentsDeps(db), lucas, { serviceId: corte, start: at("16:00"), forCustomerId: tomi.value.id }, now)).ok).toBe(true);
    const id = await appointmentOf(tomi.value.id);
    expect((await rescheduleByBarber(appointmentsDeps(db), colo, id, at("18:00"), "Se me complicó", now)).ok).toBe(true);
    expect((await notices()).map((n) => [n.audience, n.recipient_user_id, n.customer_id, n.title, n.body, n.actions])).toEqual([
      ["barber", null, tomi.value.id, "Nuevo turno", "Lucas reservó Corte para Tomi, hoy a las 16:00.", []],
      ["customer", lucas.userId, tomi.value.id, "Colo cambió el turno de Tomi", "Ahora es hoy a las 18:00: Se me complicó.", ["cancel"]],
    ]);
  });
});

describe("Clientes (RF-31, RF-44, caso 21)", () => {
  it("RF-31: una vinculación del sistema avisa a Colo; una de Colo, no", async () => {
    const manual = await guestCustomer("Fede Aviso", 8);
    const manual2 = await guestCustomer("Gabi Aviso", 9);
    const lucas = await holder("Lucas Aviso", 10);
    await customersStore(db).transaction((tx) => linkInTx(tx, manual, lucas.customerId, { kind: "system", userId: null }, now));
    await customersStore(db).transaction((tx) => linkInTx(tx, manual2, lucas.customerId, { kind: "barber", userId: colo.kind === "barber" ? colo.userId : null }, now));
    expect((await notices()).map((n) => [n.audience, n.kind, n.title, n.body, n.url])).toEqual([
      ["barber", "customer_linked", "Una cuenta nueva necesita tu OK", "Lucas creó su cuenta con el celular de Fede. ¿Es la misma persona? Decilo en Clientes.", "/colo/clientes"],
    ]);
  });

  it("RF-44: quitar una persona a cargo borra los avisos sobre ella; los del titular quedan", async () => {
    const lucas = await holder("Lucas Aviso", 11);
    const tomi = await addDependent({ store: customersStore(db) }, lucas, { name: "Tomi Aviso", birthday: null });
    if (!tomi.ok) throw new Error("tomi");
    // Un turno ya pasado de Tomi (se puede quitar) con avisos a Colo y al titular.
    await book(appointmentsDeps(db), lucas, { serviceId: corte, start: at("16:00"), forCustomerId: tomi.value.id }, now);
    await cancelByBarber(appointmentsDeps(db), colo, await appointmentOf(tomi.value.id), "Lluvia", now);
    await book(appointmentsDeps(db), lucas, { serviceId: corte, start: at("17:00") }, now);
    expect(await notices()).toHaveLength(3);
    expect((await removeDependent({ store: customersStore(db) }, lucas, tomi.value.id, at("21:00"))).ok).toBe(true);
    expect((await notices()).map((n) => n.body)).toEqual(["Lucas reservó Corte para hoy a las 17:00."]);
  });

  it("caso 21: demo:purge borra los avisos y las suscripciones de los datos de prueba", async () => {
    const demoUser = await createAuthUser(admin, { email: `cliente-demo-${RUN}@example.com` });
    const { rows } = await admin.query(
      "insert into app.customers (role, account_user_id, full_name, phone_e164, is_demo) values ('holder', $1, 'Prueba Aviso (demo)', $2, true) returning id",
      [demoUser, phone(12)],
    );
    await admin.query("insert into app.demo_accounts (auth_user_id, kind, customer_id) values ($1, 'client_1', $2)", [demoUser, rows[0].id]);
    const demo: Actor = { kind: "customer", userId: demoUser, customerId: rows[0].id, profileComplete: true, demo: true };
    const real = await holder("Real Aviso", 13);
    await book(appointmentsDeps(db), demo, { serviceId: corte, start: at("16:00") }, now);
    await book(appointmentsDeps(db), real, { serviceId: corte, start: at("17:00") }, now);
    const deps = notificationsDeps(db, { push: { send: async () => 201 }, secret: SECRET });
    await subscribe(deps, demo, { endpoint: "https://push.example.com/demo", keys: { p256dh: "k", auth: "a" } }, now);
    await subscribe(deps, real, { endpoint: "https://push.example.com/real", keys: { p256dh: "k", auth: "a" } }, now);
    await sendTest(deps, demo, now);
    await purgeDemo(admin);
    expect((await notices()).map((n) => n.body)).toEqual(["Real reservó Corte para hoy a las 17:00."]);
    expect((await admin.query("select endpoint from app.push_subscriptions")).rows).toEqual([{ endpoint: "https://push.example.com/real" }]);
    await admin.query("delete from auth.users where id = $1", [demoUser]);
  });

  it("S-02: demo:purge también borra las suscripciones push de Colo demo (barbero), y el simulacro no toca nada", async () => {
    // Colo demo no es un cliente: lo único que lo une a la base es su fila de demo_accounts. Si su celular queda suscripto,
    // sigue recibiendo los avisos reales (nombre, servicio y hora) de los turnos de la barbería.
    const coloDemo = await createAuthUser(admin, { email: `colo-demo-${RUN}@example.com` });
    await admin.query("insert into app.demo_accounts (auth_user_id, kind, customer_id) values ($1, 'barber', null)", [coloDemo]);
    const barberDemo: Actor = { kind: "barber", userId: coloDemo, demo: true };
    const real = await holder("Real Aviso", 45);
    const deps = notificationsDeps(db, { push: { send: async () => 201 }, secret: SECRET });
    await subscribe(deps, barberDemo, { endpoint: "https://push.example.com/colo-demo", keys: { p256dh: "k", auth: "a" } }, now);
    await subscribe(deps, colo, { endpoint: "https://push.example.com/colo-real", keys: { p256dh: "k", auth: "a" } }, now);
    await subscribe(deps, real, { endpoint: "https://push.example.com/real", keys: { p256dh: "k", auth: "a" } }, now);
    const endpoints = async () => (await admin.query("select endpoint from app.push_subscriptions order by endpoint")).rows.map((r) => r.endpoint);
    const todas = ["https://push.example.com/colo-demo", "https://push.example.com/colo-real", "https://push.example.com/real"];
    expect(await endpoints()).toEqual(todas);

    // Simulacro (lo que corre `npm run demo:purge` sin --confirmar): cuenta, no borra.
    const preview = await runPurge(admin, { confirm: false });
    expect(preview.mode).toBe("preview");
    expect(preview.lines.find((l) => l.id === "push_subscriptions")?.rows).toBe(1);
    expect(preview.lines.find((l) => l.id === "demo_accounts")?.rows).toBe(1);
    expect(await endpoints()).toEqual(todas);
    expect((await admin.query("select count(*)::int as n from app.demo_accounts")).rows[0].n).toBe(1);

    // Con --confirmar: se va la suscripción de Colo demo; la del Colo real y la del cliente real quedan.
    await purgeDemo(admin);
    expect(await endpoints()).toEqual(["https://push.example.com/colo-real", "https://push.example.com/real"]);
    // Y con las cuentas ya borradas, el usuario de Auth de prueba se puede borrar sin que choque ninguna clave foránea.
    await admin.query("delete from auth.users where id = $1", [coloDemo]);
  });
});

describe("bandeja y envío con la base (RF-12, RF-14, RF-15, RF-18, RF-40, caso 13)", () => {
  it("activar, probar, enviar, leer y usar una acción directa una sola vez", async () => {
    const lucas = await holder("Lucas Aviso", 14);
    const sent: string[] = [];
    const deps = notificationsDeps(db, { push: { send: async (s, payload) => (sent.push(`${s.endpoint} ${payload}`), 201) }, secret: SECRET });
    const endpoint = "https://push.example.com/lucas";
    expect(await subscribe(deps, lucas, { endpoint, keys: { p256dh: "k", auth: "a" } }, now)).toEqual({ ok: true, value: undefined });
    // RF-12: el mismo celular en otra sesión pasa a esa sesión, y vuelve.
    await subscribe(deps, colo, { endpoint, keys: { p256dh: "k", auth: "a" } }, now);
    expect((await admin.query("select audience from app.push_subscriptions")).rows).toEqual([{ audience: "barber" }]);
    await subscribe(deps, lucas, { endpoint, keys: { p256dh: "k", auth: "a" } }, now);

    expect(await sendTest(deps, lucas, now)).toEqual({ ok: true, value: "queued" });
    expect(await deliverPending(deps, now, 8000)).toMatchObject({ sent: 1 });
    expect(sent).toHaveLength(1);
    expect(await unreadCount(deps, lucas, now)).toBe(1);
    const inbox = await getInbox(deps, lucas, now);
    expect(inbox.ok && inbox.value.map((i) => [i.title, i.unread, i.state])).toEqual([["Avisos activados", true, null]]);
    await markInboxRead(deps, lucas, inbox.ok ? inbox.value.map((i) => i.id) : [], now);
    expect(await unreadCount(deps, lucas, now)).toBe(0);
    expect(await unreadCount(deps, colo, now)).toBe(0);

    // Acción directa (las suma la 007): un aviso con "confirm" sobre un turno de Lucas.
    await book(appointmentsDeps(db), lucas, { serviceId: corte, start: at("16:00") }, now);
    const appt = await appointmentOf(lucas.customerId);
    const { rows } = await admin.query(
      `insert into app.notifications (audience, recipient_user_id, appointment_id, kind, title, body, url, actions, dedupe_key, created_at, push_status, next_attempt_at, expires_at)
       values ('customer', $1, $2, 'test', 'Pedido', 'Texto', '/turnos', '{confirm,cancel}', 'accion', $3, 'pending', $3, $4) returning id`,
      [lucas.userId, appt, now, at("15:00")],
    );
    sent.length = 0;
    await deliverPending(deps, now, 8000);
    const payload = JSON.parse(sent[0]!.slice(endpoint.length + 1)) as { actions: { action: string; token?: string; url?: string }[] };
    expect(payload.actions.map((a) => [a.action, a.url ?? "token"])).toEqual([
      ["confirm", "token"],
      ["cancel", `/turnos?cancelar=${appt}`],
    ]);
    const token = payload.actions[0]!.token!;
    expect(await useNoticeAction(deps, token, endpoint, now)).toEqual({ ok: true, value: { action: "confirm", appointmentId: appt, userId: lucas.userId, audience: "customer" } });
    expect(await useNoticeAction(deps, token, endpoint, now)).toEqual({ ok: false, error: "INVALID" });
    expect((await admin.query("select action_used_at is not null as used from app.notifications where id = $1", [rows[0].id])).rows[0].used).toBe(true);
  });

  it("caso 13: dos envíos a la vez desde dos conexiones mandan cada aviso una sola vez", async () => {
    for (let i = 0; i < 30; i++) {
      await admin.query(
        `insert into app.notifications (audience, kind, title, body, url, dedupe_key, created_at, push_status, next_attempt_at)
         values ('barber', 'test', 'T', 'B', '/colo', $1, $2, 'pending', $2)`,
        [`par-${i}`, now],
      );
    }
    await admin.query("insert into app.push_subscriptions (auth_user_id, audience, endpoint, p256dh, auth_secret) values ($1, 'barber', 'https://push.example.com/colo', 'k', 'a')", [
      colo.kind === "barber" ? colo.userId : "",
    ]);
    const ids: string[] = [];
    const push = { send: async (_s: unknown, payload: string) => (ids.push((JSON.parse(payload) as { id: string }).id), await new Promise((r) => setTimeout(r, 5)), 201) };
    const [a, b] = await Promise.all([
      deliverPending(notificationsDeps(db, { push, secret: SECRET }), now, 8000),
      deliverPending(notificationsDeps(other, { push, secret: SECRET }), now, 8000),
    ]);
    expect(a.sent + b.sent).toBe(30);
    expect(new Set(ids).size).toBe(30);
    expect(ids).toHaveLength(30);
    expect((await admin.query("select count(*)::int as n from app.notifications where push_status = 'sent'")).rows[0].n).toBe(30);
  });
});

describe("RF-36: marca 'Recibe avisos' en la agenda", () => {
  it("recibe si el destinatario del turno tiene un celular suscripto; invitado: solo el celular que lo sacó", async () => {
    const deps = notificationsDeps(db, { push: { send: async () => 201 }, secret: SECRET });
    const lucas = await holder("Lucas Aviso", 30);
    const ana = await guestDevice(await guestCustomer("Ana Aviso", 31));
    const otro = await guestDevice(ana.customerId); // mismo cliente, otro celular
    const beto = await holder("Beto Aviso", 32);
    await book(appointmentsDeps(db), lucas, { serviceId: corte, start: at("10:00") }, now);
    await book(appointmentsDeps(db), ana, { serviceId: corte, start: at("11:00") }, now);
    await book(appointmentsDeps(db), beto, { serviceId: corte, start: at("12:00") }, now);
    await subscribe(deps, lucas, { endpoint: "https://push.example.com/lucas", keys: { p256dh: "k", auth: "a" } }, now);
    await subscribe(deps, otro, { endpoint: "https://push.example.com/otro", keys: { p256dh: "k", auth: "a" } }, now);
    const ids = [await appointmentOf(lucas.customerId), await appointmentOf(ana.customerId), await appointmentOf(beto.customerId)];
    expect([...(await reachableAppointments(ids, db))]).toEqual([ids[0]]);
    await subscribe(deps, ana, { endpoint: "https://push.example.com/ana", keys: { p256dh: "k", auth: "a" } }, now);
    expect(new Set(await reachableAppointments(ids, db))).toEqual(new Set([ids[0], ids[1]]));
    expect(await reachableAppointments([], db)).toEqual(new Set());
  });
});

