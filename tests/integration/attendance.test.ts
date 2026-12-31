import type { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { correctAttendance, expirePendingApprovals, getBookingEligibility, markAttended, markNoShow } from "@/modules/appointments";
import type { Actor } from "@/modules/identity";
import { appointmentsDeps } from "@/server/appointments";
import { createDatabase, type Database } from "@/shared/db/client";
import { connect, createAuthUser, TEST_DATABASE_URL } from "./db";

vi.mock("server-only", () => ({}));

// Spec 008, T3: marcar y corregir con la base real, como `app_server`.
const APP_URL = TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@");
const DAY = "2027-01-20"; // miércoles
const at = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00-03:00`);
const RUN = String(Date.now()).slice(-6);
let admin: Client;
let db: Database;
let other: Database;
let holder = "";
let manual = "";
let userId = "";
let colo: Actor;

async function turno(customerId: string, start: string, service = "Corte", status = "reserved") {
  const { rows } = await admin.query(
    `insert into app.appointments (customer_id, service_id, period, status, price_cents, booked_at)
     select $1, id, tstzrange($2::timestamptz, $2::timestamptz + interval '30 minutes', '[)'), $5, price_cents, $3
     from app.services where name = $4 returning id`,
    [customerId, at(start), at("09:00", "2027-01-15"), service, status],
  );
  return rows[0].id as string;
}
async function clean() {
  const mine = "(select id from app.appointments where customer_id = any($1))";
  await admin.query(`delete from app.notifications where appointment_id in ${mine}`, [[holder, manual]]);
  await admin.query(`delete from app.appointment_events where appointment_id in ${mine}`, [[holder, manual]]);
  await admin.query("delete from app.appointments where customer_id = any($1)", [[holder, manual]]);
  await admin.query("delete from app.customer_blocks where customer_id = any($1)", [[holder, manual]]);
}

beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  db = createDatabase(APP_URL);
  other = createDatabase(APP_URL);
  userId = await createAuthUser(admin, { email: `cliente-008-${RUN}@example.com` });
  holder = (
    await admin.query("insert into app.customers (role, full_name, phone_e164, account_user_id) values ('holder', 'Juan Falta', $1, $2) returning id", [
      `+5491179${RUN}`,
      userId,
    ])
  ).rows[0].id;
  manual = (
    await admin.query("insert into app.customers (role, registered_by, full_name, phone_e164) values ('guest', 'barber', 'Pedro Manual', $1) returning id", [
      `+5491176${RUN}`,
    ])
  ).rows[0].id;
  colo = { kind: "barber", userId: await createAuthUser(admin, { email: `colo-008b-${RUN}@example.com` }), demo: true };
});
beforeEach(clean);
afterAll(async () => {
  await clean();
  await admin.query("delete from app.customers where id = any($1)", [[holder, manual]]);
  await admin.query("delete from auth.users where id = any($1)", [[userId, colo.kind === "barber" ? colo.userId : ""]]);
  await db.destroy();
  await other.destroy();
  await admin.end();
});

describe("asistencia con la base (RF-2 a RF-10)", () => {
  it("caso 16: Asistió y No vino a la vez dejan una sola marca y un solo evento", async () => {
    const id = await turno(holder, "10:00");
    const [a, b] = await Promise.all([
      markAttended(appointmentsDeps(db), colo, id, {}, at("10:10")),
      markNoShow(appointmentsDeps(other), colo, id, at("10:10")),
    ]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect([a, b].find((r) => !r.ok)).toEqual({ ok: false, error: "NOT_MARKABLE" });
    const events = await admin.query("select kind from app.appointment_events where appointment_id = $1", [id]);
    expect(events.rowCount).toBe(1);
  });

  it("No vino de un cliente con cuenta avisa en su bandeja; de un cliente sin cuenta, no (RF-7)", async () => {
    const mine = await turno(holder, "10:00");
    const his = await turno(manual, "11:00");
    expect(await markNoShow(appointmentsDeps(db), colo, mine, at("12:00"))).toEqual({ ok: true, value: { status: "no_show", consecutiveNoShows: 1 } });
    expect(await markNoShow(appointmentsDeps(db), colo, his, at("12:00"))).toEqual({ ok: true, value: { status: "no_show", consecutiveNoShows: 1 } });
    const notices = await admin.query("select appointment_id, kind, title from app.notifications where appointment_id = any($1)", [[mine, his]]);
    expect(notices.rows).toEqual([{ appointment_id: mine, kind: "no_show_recorded", title: "Faltaste a tu turno" }]);
  });

  it("caso 9: cambio de servicio con liquidación, historial y corrección a Faltó que borra la liquidación", async () => {
    const id = await turno(holder, "10:00");
    expect(await markAttended(appointmentsDeps(db), colo, id, {}, at("10:05"))).toEqual({ ok: true, value: { status: "attended", finalPriceCents: 1_800_000, serviceName: "Corte", discountCents: 0, discounts: [] } });
    const completo = (await admin.query("select id, price_cents from app.services where name = 'Completo'")).rows[0];
    expect(await correctAttendance(appointmentsDeps(db), colo, id, "no_show", {}, at("11:00"))).toMatchObject({ ok: true });
    const ok = await correctAttendance(appointmentsDeps(db), colo, id, "attended", { serviceId: String(completo.id) }, at("11:05"));
    expect(ok).toEqual({ ok: true, value: { status: "attended", finalPriceCents: completo.price_cents, serviceName: "Completo", discountCents: 0, discounts: [] } });
    const row = (await admin.query("select status, service_id, price_cents, final_price_cents, marked_at from app.appointments where id = $1", [id])).rows[0];
    expect(row).toEqual({ status: "attended", service_id: completo.id, price_cents: completo.price_cents, final_price_cents: completo.price_cents, marked_at: at("10:05") });
    const last = await admin.query(
      "select kind, to_service_id, from_price_cents from app.appointment_events where appointment_id = $1 order by id desc limit 1",
      [id],
    );
    expect(last.rows[0]).toEqual({ kind: "attendance_corrected", to_service_id: completo.id, from_price_cents: 1_800_000 });
  });
});

describe("reservas por aprobar y bloqueo con la base (RF-11, RF-15, RF-19)", () => {
  it("dos corridas superpuestas del vencimiento rechazan y avisan una sola vez", async () => {
    const id = await turno(holder, "18:00", "Corte", "pending_approval");
    const [a, b] = await Promise.all([expirePendingApprovals(appointmentsDeps(db), at("17:00")), expirePendingApprovals(appointmentsDeps(other), at("17:00"))]);
    expect(a.expired + b.expired).toBe(1);
    expect((await admin.query("select status from app.appointments where id = $1", [id])).rows[0].status).toBe("rejected");
    const events = await admin.query("select actor, kind from app.appointment_events where appointment_id = $1", [id]);
    expect(events.rows).toEqual([{ actor: "system", kind: "rejected" }]);
    const notices = await admin.query("select kind from app.notifications where appointment_id = $1", [id]);
    expect(notices.rows).toEqual([{ kind: "booking_expired" }]);
  });

  it("habilitación: 3 faltas seguidas piden aprobación con la anticipación de los ajustes; un bloqueo gana", async () => {
    const juan: Actor = { kind: "customer", userId, customerId: holder, profileComplete: true, demo: false };
    for (const [i, h] of ["10:00", "11:00", "12:00"].entries()) {
      const id = await turno(holder, h, "Corte", "reserved");
      await markNoShow(appointmentsDeps(db), colo, id, at(`1${i + 3}:00`));
    }
    const approval = (await admin.query("select approval_min_notice_minutes from app.schedule_settings")).rows[0].approval_min_notice_minutes;
    expect(await getBookingEligibility(appointmentsDeps(db), juan)).toEqual({
      ok: true,
      value: { eligibility: "requires_approval", consecutiveNoShows: 3, minNoticeMinutes: expect.any(Number) },
    });
    expect(((await getBookingEligibility(appointmentsDeps(db), juan)) as { value: { minNoticeMinutes: number } }).value.minNoticeMinutes).toBeGreaterThanOrEqual(approval);
    await admin.query("insert into app.customer_blocks (customer_id) values ($1)", [holder]);
    expect(await getBookingEligibility(appointmentsDeps(db), juan)).toMatchObject({ ok: true, value: { eligibility: "blocked" } });
  });
});
