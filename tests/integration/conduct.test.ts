import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { book } from "@/modules/appointments";
import { blockCustomer, unblockCustomer } from "@/modules/conduct";
import type { Actor } from "@/modules/identity";
import { appointmentsDeps } from "@/server/appointments";
import { conductDeps } from "@/server/conduct";
import { getCustomerFile } from "@/server/customer-file";
import { createDatabase, type Database } from "@/shared/db/client";
import { connect, createAuthUser, TEST_DATABASE_URL } from "./db";

vi.mock("server-only", () => ({}));

// Spec 008, T5: bloqueo del titular que alcanza a su persona a cargo (RF-19, P-16) y ficha (RF-27).
const APP_URL = TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@");
const RUN = String(Date.now()).slice(-6);
const now = new Date("2027-01-20T09:00:00-03:00");
let admin: Client;
let db: Database;
let userId = "";
let holder = "";
let child = "";
let colo: Actor;

beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  db = createDatabase(APP_URL);
  userId = await createAuthUser(admin, { email: `titular-008-${RUN}@example.com` });
  holder = (
    await admin.query("insert into app.customers (role, full_name, phone_e164, account_user_id) values ('holder', 'Mario Bloqueo', $1, $2) returning id", [
      `+5491175${RUN}`,
      userId,
    ])
  ).rows[0].id;
  child = (await admin.query("insert into app.customers (role, full_name, account_user_id) values ('dependent', 'Tomi Bloqueo', $1) returning id", [userId])).rows[0].id;
  colo = { kind: "barber", userId: await createAuthUser(admin, { email: `colo-008c-${RUN}@example.com` }), demo: true };
});
afterAll(async () => {
  await admin.query("delete from app.customer_blocks where customer_id = any($1)", [[holder, child]]);
  await admin.query("delete from app.customers where id = any($1)", [[child, holder]]);
  await admin.query("delete from auth.users where id = any($1)", [[userId, colo.kind === "barber" ? colo.userId : ""]]);
  await db.destroy();
  await admin.end();
});

describe("bloqueo con la base (RF-18, RF-19, RF-27)", () => {
  it("caso 12: el bloqueo del titular alcanza a su persona a cargo; la nota solo está en la ficha; desbloquear lo levanta", async () => {
    const mario: Actor = { kind: "customer", userId, customerId: holder, profileComplete: true, demo: false };
    expect(await blockCustomer(conductDeps(db), colo, holder, "No avisa nunca", now)).toEqual({ ok: true, value: undefined });
    const start = new Date("2027-01-21T10:00:00-03:00");
    expect(await book(appointmentsDeps(db), mario, { serviceId: "1", start }, now)).toEqual({ ok: false, error: "BLOCKED" });
    expect(await book(appointmentsDeps(db), mario, { serviceId: "1", start, forCustomerId: child }, now)).toEqual({ ok: false, error: "BLOCKED" });
    const file = await getCustomerFile(colo, holder, now, db);
    expect(file).toMatchObject({ ok: true, value: { eligibility: "blocked", block: { note: "No avisa nunca" }, role: "holder", contact: { name: "Mario Bloqueo" } } });
    expect(await getCustomerFile(colo, child, now, db)).toMatchObject({ ok: true, value: { eligibility: "blocked", block: null } });
    expect(await getCustomerFile(mario, holder, now, db)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await unblockCustomer(conductDeps(db), colo, holder, now)).toEqual({ ok: true, value: undefined });
    expect(await getCustomerFile(colo, child, now, db)).toMatchObject({ ok: true, value: { eligibility: "normal" } });
  });
});
