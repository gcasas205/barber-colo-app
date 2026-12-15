import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/identity";
import { deliverPending, sendTest, subscribe } from "@/modules/notifications";
import { notificationsDeps } from "@/server/notifications";
import { runTick } from "@/server/tick";
import { createDatabase, type Database } from "@/shared/db/client";
import { connect, createAuthUser, TEST_DATABASE_URL } from "./db";

vi.mock("server-only", () => ({}));

// Spec 006, T5: el reloj de cada minuto (RF-19, RF-24, RF-46, casos 22 y 23).
const APP_URL = TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@");
const now = new Date("2026-11-25T08:00:00-03:00");
let admin: Client;
let db: Database;
let colo: Actor;

const queued = async () => Number((await admin.query("select count(*) from net.http_request_queue")).rows[0].count);
const tickCommand = async () => (await admin.query("select command from cron.job where jobname = 'avisos-tic'")).rows[0].command as string;
const clean = () => admin.query("delete from app.notifications; delete from app.push_subscriptions; delete from vault.secrets where name in ('app_url', 'cron_secret')");

beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  db = createDatabase(APP_URL);
  colo = { kind: "barber", userId: await createAuthUser(admin, { email: `colo-tic-${Date.now()}@example.com` }), demo: true };
  await clean();
});
afterAll(async () => {
  await clean();
  await db.destroy();
  await admin.end();
});

describe("tarea avisos-tic (Supabase Cron + pg_net)", () => {
  it("corre cada minuto y sin secretos en Vault no llama a nada", async () => {
    const { rows } = await admin.query("select schedule, active from cron.job where jobname = 'avisos-tic'");
    expect(rows).toEqual([{ schedule: "* * * * *", active: true }]);
    const before = await queued();
    await admin.query(await tickCommand());
    expect(await queued()).toBe(before);
  });

  it("con los secretos, hace POST a <app_url>/api/cron/tick con la cabecera x-cron-secret", async () => {
    await admin.query("select vault.create_secret('http://127.0.0.1:9/', 'app_url'), vault.create_secret($1, 'cron_secret')", ["z".repeat(40)]);
    const command = (await tickCommand()).trim().replace(/;$/, "");
    // Dentro de una transacción sin confirmar: el worker de pg_net no ve el pedido y no lo saca de la cola antes de
    // leerlo (si no, el test falla de vez en cuando).
    await admin.query("begin");
    const { rows } = await admin.query(command);
    const id = Object.values(rows[0])[0];
    const req = await admin.query("select method, url, headers from net.http_request_queue where id = $1", [id]);
    await admin.query("rollback");
    expect(req.rows[0]).toMatchObject({ method: "POST", url: "http://127.0.0.1:9/api/cron/tick" });
    expect(req.rows[0].headers["x-cron-secret"]).toBe("z".repeat(40));
    await admin.query("delete from vault.secrets where name in ('app_url', 'cron_secret')");
  });
});

describe("runTick con la base", () => {
  it("un aviso pendiente sale en el tic siguiente aunque otro paso falle (caso 22)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const sent: string[] = [];
    const deps = notificationsDeps(db, { push: { send: async (s) => (sent.push(s.endpoint), 201) }, secret: "s".repeat(32) });
    await subscribe(deps, colo, { endpoint: "https://push.example.com/tic", keys: { p256dh: "k", auth: "a" } }, now);
    await sendTest(deps, colo, now);
    const r = await runTick(now, [
      { name: "roto", run: async () => { throw new Error("x"); } },
      { name: "deliverPending", run: (n, b) => deliverPending(deps, n, b) },
    ]);
    expect(r.roto).toEqual({ error: 1 });
    expect(r.deliverPending.sent).toBe(1);
    expect(sent).toEqual(["https://push.example.com/tic"]);
    const status = await admin.query("select push_status from app.notifications where audience = 'barber' and kind = 'test'");
    expect(status.rows).toEqual([{ push_status: "sent" }]);
  });
});
