import type { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmAppointment, processDueActions, runDailyJobs, touchTick, tickHealth } from "@/modules/appointments";
import type { Actor } from "@/modules/identity";
import { appointmentsDeps } from "@/server/appointments";
import { createDatabase, type Database } from "@/shared/db/client";
import { connect, createAuthUser, TEST_DATABASE_URL } from "./db";

vi.mock("server-only", () => ({}));

// Spec 007, T4: los pasos del reloj y la confirmación con la base real, como `app_server`.
const APP_URL = TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@");
const DAY = "2027-01-14"; // jueves
const at = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00-03:00`);
let admin: Client;
let db: Database;
let other: Database;
let customerId = "";
let userId = "";
let colo: Actor;

async function turno(start: string, opts: { requested?: string; status?: string } = {}) {
  const { rows } = await admin.query(
    `insert into app.appointments (customer_id, service_id, period, status, price_cents, booked_at, slot_set_at, confirmation_requested_at)
     select $1, id, tstzrange($2::timestamptz, $2::timestamptz + interval '30 minutes', '[)'), $3, 1800000, $4, $4, $5 from app.services where name = 'Corte'
     returning id`,
    [customerId, at(start), opts.status ?? "reserved", at("09:00", "2027-01-11"), opts.requested ? at(opts.requested) : null],
  );
  return rows[0].id as string;
}
async function clean() {
  const mine = "(select id from app.appointments where customer_id = $1)";
  await admin.query(`delete from app.notifications where appointment_id in ${mine} or kind in ('daily_summary', 'unreachable_tomorrow')`, [customerId]);
  await admin.query(`delete from app.appointment_events where appointment_id in ${mine}`, [customerId]);
  await admin.query("delete from app.appointments where customer_id = $1", [customerId]);
  await admin.query("delete from app.scheduled_runs where day between '2027-01-01' and '2027-01-31'");
}

beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  db = createDatabase(APP_URL);
  other = createDatabase(APP_URL);
  userId = await createAuthUser(admin, { email: `cliente-007-${Date.now()}@example.com` });
  const { rows } = await admin.query(
    "insert into app.customers (role, full_name, phone_e164, account_user_id) values ('holder', 'Juan Prueba', $1, $2) returning id",
    [`+54911${String(Date.now()).slice(-8)}`, userId],
  );
  customerId = rows[0].id;
  colo = { kind: "barber", userId: await createAuthUser(admin, { email: `colo-007-${Date.now()}@example.com` }), demo: true };
});
beforeEach(clean);
afterAll(async () => {
  await clean();
  await admin.query("delete from app.customers where id = $1", [customerId]);
  await admin.query("delete from auth.users where id = any($1)", [[userId, colo.kind === "barber" ? colo.userId : ""]]);
  await db.destroy();
  await other.destroy();
  await admin.end();
});

describe("reloj de la 007 contra la base", () => {
  it("caso 11: dos corridas a la vez vencen el turno una sola vez, con un solo evento y un solo aviso", async () => {
    const id = await turno("16:00", { requested: "15:00" });
    const [a, b] = await Promise.all([processDueActions(appointmentsDeps(db), at("15:31")), processDueActions(appointmentsDeps(other), at("15:31"))]);
    expect(a.expired + b.expired).toBe(1);
    const events = await admin.query("select actor, kind, actor_user_id from app.appointment_events where appointment_id = $1", [id]);
    expect(events.rows).toEqual([{ actor: "system", kind: "expired", actor_user_id: null }]);
    const notices = await admin.query("select audience, kind, actions from app.notifications where appointment_id = $1", [id]);
    expect(notices.rows).toEqual([{ audience: "barber", kind: "appointment_unconfirmed", actions: ["keep", "release"] }]);
    expect((await admin.query("select status from app.appointments where id = $1", [id])).rows[0].status).toBe("unconfirmed");
  });

  it("recordatorio y pedido llegan a la bandeja del titular, con la marca puesta", async () => {
    const id = await turno("16:00");
    expect(await processDueActions(appointmentsDeps(db), at("20:00", "2027-01-13"))).toMatchObject({ reminded: 1 });
    expect(await processDueActions(appointmentsDeps(db), at("15:00"))).toMatchObject({ requested: 1 });
    const n = await admin.query("select recipient_user_id as auth_user_id, kind, title from app.notifications where appointment_id = $1 order by created_at", [id]);
    expect(n.rows).toEqual([
      { auth_user_id: userId, kind: "appointment_reminder", title: "Mañana tenés turno" },
      { auth_user_id: userId, kind: "confirmation_request", title: "¿Confirmás tu turno de hoy a las 16:00?" },
    ]);
    const a = await admin.query("select reminder_sent_at, confirmation_requested_at from app.appointments where id = $1", [id]);
    expect(a.rows[0]).toEqual({ reminder_sent_at: at("20:00", "2027-01-13"), confirmation_requested_at: at("15:00") });
  });

  it("confirmar en la ventana: Confirmado, evento del cliente y aviso a Colo", async () => {
    const id = await turno("16:00", { requested: "15:00" });
    const juan: Actor = { kind: "customer", userId, customerId, profileComplete: true, demo: false };
    expect(await confirmAppointment(appointmentsDeps(db), juan, id, at("15:10"))).toMatchObject({ ok: true, value: { status: "confirmed" } });
    const n = await admin.query("select audience, title from app.notifications where appointment_id = $1", [id]);
    expect(n.rows).toEqual([{ audience: "barber", title: "Juan confirmó las 16:00" }]);
    // Caso 15: "Voy igual" dos veces deja un solo aviso.
    const late = await turno("18:00", { requested: "17:00", status: "unconfirmed" });
    await confirmAppointment(appointmentsDeps(db), juan, late, at("17:40"));
    await confirmAppointment(appointmentsDeps(db), juan, late, at("17:41"));
    expect((await admin.query("select count(*)::int as n from app.notifications where appointment_id = $1", [late])).rows[0].n).toBe(1);
  });

  it("claimRun: dos corridas del resumen el mismo día dan uno solo", async () => {
    await turno("10:00");
    await turno("16:00");
    const [a, b] = await Promise.all([runDailyJobs(appointmentsDeps(db), at("08:00")), runDailyJobs(appointmentsDeps(other), at("08:00"))]);
    expect(a.summary + b.summary).toBe(1);
    const n = await admin.query("select title, body from app.notifications where kind = 'daily_summary'");
    expect(n.rows).toEqual([{ title: "Hoy tenés 2 turnos", body: "El primero a las 10:00. 2 son de clientes sin avisos." }]);
  });

  it("RF-29: touchTick y tickHealth", async () => {
    await touchTick(appointmentsDeps(db), at("10:00"));
    expect(await tickHealth(appointmentsDeps(db), colo, at("10:05"))).toEqual({ stale: false });
    expect(await tickHealth(appointmentsDeps(db), colo, at("10:06"))).toEqual({ stale: true });
  });
});
