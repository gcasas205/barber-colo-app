import type { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createCustomersStore } from "@/modules/customers/infrastructure/customers-store";
import { createDatabase, type Database } from "@/shared/db/client";
import { connect, createAuthUser, TEST_DATABASE_URL } from "./db";

// Spec 011, RF-3 y RF-13: el cliente de una cuenta nueva, contra Postgres.

const APP_URL = TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@");
let admin: Client;
let db: Database;
let store: ReturnType<typeof createCustomersStore>;

async function clean() {
  await admin.query(`delete from app.customer_links; delete from app.appointments; delete from app.agenda_views; delete from app.phone_changes; delete from app.guest_devices; delete from app.user_activity;
    delete from app.demo_accounts; delete from app.customers where linked_to is not null; delete from app.customers; delete from app.guest_attempts;
    delete from auth.users where email is null or email like '%@x.test'`);
}

beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  db = createDatabase(APP_URL);
  store = createCustomersStore(db);
});
beforeEach(clean);
afterAll(async () => {
  await clean();
  await db.destroy();
  await admin.end();
});

const user = (n: string) => createAuthUser(admin, { email: `google-${n}@x.test` });
const rowsOf = async (userId: string) => (await admin.query("select * from app.customers where account_user_id = $1", [userId])).rows;

describe("registerAccount contra la base", () => {
  it("crea el titular una vez: guarda el email, sin celular y que no es de prueba", async () => {
    const userId = await user("uno");
    const c = await store.transaction((tx) => tx.registerAccount(userId, { fullName: "Juan Pérez", email: "juan@gmail.com" }));
    expect(c).toMatchObject({ role: "holder", accountUserId: userId, fullName: "Juan Pérez", phone: null, isDemo: false, linkedTo: null });
    const rows = await rowsOf(userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: c.id, role: "holder", registered_by: "self", email: "juan@gmail.com", phone_e164: null, is_demo: false });
  });

  it("la segunda llamada devuelve el mismo y no pisa el nombre ni el email", async () => {
    const userId = await user("dos");
    const first = await store.transaction((tx) => tx.registerAccount(userId, { fullName: "Juan Pérez", email: "juan@gmail.com" }));
    await admin.query("update app.customers set full_name = 'Juancho', phone_e164 = '+5491122334455' where id = $1", [first.id]);
    const again = await store.transaction((tx) => tx.registerAccount(userId, { fullName: "Otro", email: "otro@gmail.com" }));
    expect(again).toMatchObject({ id: first.id, fullName: "Juancho", phone: "+5491122334455" });
    const rows = await rowsOf(userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: "juan@gmail.com" });
  });

  it("dos llamadas a la vez dejan un solo titular", async () => {
    const userId = await user("tres");
    const run = () => store.transaction((tx) => tx.registerAccount(userId, { fullName: "Ana", email: "ana@gmail.com" }));
    const [a, b] = await Promise.all([run(), run()]);
    expect(a.id).toBe(b.id);
    expect(await rowsOf(userId)).toHaveLength(1);
  });

  it("dos cuentas distintas son dos clientes", async () => {
    const [u1, u2] = [await user("cuatro"), await user("cinco")];
    const a = await store.transaction((tx) => tx.registerAccount(u1, { fullName: "Ana", email: "ana@gmail.com" }));
    const b = await store.transaction((tx) => tx.registerAccount(u2, { fullName: "Beto", email: "beto@gmail.com" }));
    expect(a.id).not.toBe(b.id);
  });
});
