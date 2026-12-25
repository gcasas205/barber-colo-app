import { createClient } from "@supabase/supabase-js";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resolveSession } from "@/modules/identity";
import { createIdentityRepository } from "@/modules/identity/infrastructure/identity-repository";
import { toSessionClaims } from "@/server/auth/claims";
import { createDatabase, type Database } from "@/shared/db/client";
import type { KyselyPlugin } from "kysely";
import { connect, createAuthUser, TEST_DATABASE_URL } from "./db";

vi.mock("server-only", () => ({}));

// Auth local de Supabase (npm run db:start). Clave publicable del entorno local, no es secreta.
const API = process.env.TEST_SUPABASE_URL ?? "http://127.0.0.1:54321";
const KEY = process.env.TEST_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
const auth = () => createClient(API, KEY, { auth: { persistSession: false } }).auth;

let admin: Client;
let db: Database;
const config = { demoEnabled: true, barberEmail: null };

beforeAll(async () => {
  admin = await connect();
  db = createDatabase(TEST_DATABASE_URL);
});
afterAll(async () => {
  await admin.query("delete from app.customer_links; delete from app.appointments; delete from app.demo_accounts; delete from app.user_activity; delete from app.guest_devices; delete from app.customers where role = 'guest'");
  await db.destroy();
  await admin.end();
});

async function claimsOf(token: string) {
  const { data, error } = await auth().getClaims(token);
  return error ? null : toSessionClaims(data?.claims);
}

describe("identidad con el Auth real local", () => {
  it("Colo (demo) entra con correo y contraseña y es barbero", async () => {
    const { data } = await auth().signInWithPassword({ email: "colo@example.com", password: "colo1234" });
    const userId = data.user!.id;
    await admin.query("insert into app.demo_accounts (auth_user_id, kind) values ($1, 'barber') on conflict do nothing", [userId]);
    const actor = await resolveSession({ identities: createIdentityRepository(db), config }, await claimsOf(data.session!.access_token), new Date());
    expect(actor).toEqual({ kind: "barber", userId, demo: true });
    const { rows } = await admin.query("select 1 from app.user_activity where auth_user_id = $1", [userId]);
    expect(rows).toHaveLength(1);
  });

  it("con la demo apagada, la misma sesión deja de valer (RF-24)", async () => {
    const { data } = await auth().signInWithPassword({ email: "colo@example.com", password: "colo1234" });
    const actor = await resolveSession({ identities: createIdentityRepository(db), config: { ...config, demoEnabled: false } }, await claimsOf(data.session!.access_token), new Date());
    expect(actor).toMatchObject({ kind: "none", reason: "demo_disabled" });
  });

  it("un token alterado no se acepta", async () => {
    const { data } = await auth().signInWithPassword({ email: "cliente1@example.com", password: "cliente1234" });
    const [h, p, s] = data.session!.access_token.split(".");
    const payload = JSON.parse(Buffer.from(p!, "base64url").toString());
    payload.email = "colo@example.com";
    const forged = `${h}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${s}`;
    expect(await claimsOf(forged)).toBeNull();
  });

  it("una contraseña equivocada no entra (RF-1b)", async () => {
    const { error } = await auth().signInWithPassword({ email: "colo@example.com", password: "mala" });
    expect(error?.code).toBe("invalid_credentials");
  });

  it("una sesión anónima con su dispositivo asociado es invitado", async () => {
    const { data } = await auth().signInAnonymously();
    const userId = data.user!.id;
    const { rows } = await admin.query("insert into app.customers (role, full_name, phone_e164) values ('guest', 'Lucas', '+5491177778888') returning id");
    await admin.query("insert into app.guest_devices (auth_user_id, customer_id) values ($1, $2)", [userId, rows[0].id]);
    const actor = await resolveSession({ identities: createIdentityRepository(db), config }, await claimsOf(data.session!.access_token), new Date());
    expect(actor).toEqual({ kind: "guest", userId, customerId: rows[0].id });
  });
});

describe("la identidad guardada se lee en una sola consulta", () => {
  const RUN = Date.now();
  /** Cuenta las consultas que se mandan a la base mientras se carga la identidad. */
  async function load(userId: string) {
    let queries = 0;
    const plugin: KyselyPlugin = {
      transformQuery: (a) => {
        queries++;
        return a.node;
      },
      transformResult: async (a) => a.result,
    };
    const stored = await createIdentityRepository(db.withPlugin(plugin)).load(userId);
    return { stored, queries };
  }

  it("alguien sin nada guardado: todo vacío", async () => {
    const userId = await createAuthUser(admin, { email: `id-nada-${RUN}@example.com` });
    expect(await load(userId)).toEqual({ stored: { demoAccount: null, guestDevice: null, holder: null, lastSeenAt: null }, queries: 1 });
  });

  it("invitado: el cliente de su dispositivo", async () => {
    const userId = await createAuthUser(admin, { email: `id-inv-${RUN}@example.com` });
    const { rows } = await admin.query("insert into app.customers (role, full_name, phone_e164) values ('guest', 'Invitado Identidad', $1) returning id", [`+54911${String(RUN).slice(-7)}0`]);
    await admin.query("insert into app.guest_devices (auth_user_id, customer_id) values ($1, $2)", [userId, rows[0].id]);
    expect(await load(userId)).toEqual({ stored: { demoAccount: null, guestDevice: { customerId: rows[0].id }, holder: null, lastSeenAt: null }, queries: 1 });
  });

  it("titular: con celular el perfil está completo, sin celular no; y trae la última actividad", async () => {
    const userId = await createAuthUser(admin, { email: `id-tit-${RUN}@example.com` });
    const { rows } = await admin.query("insert into app.customers (role, account_user_id, full_name) values ('holder', $1, 'Titular Identidad') returning id", [userId]);
    expect((await load(userId)).stored.holder).toEqual({ customerId: rows[0].id, profileComplete: false });
    await admin.query("update app.customers set phone_e164 = $2 where id = $1", [rows[0].id, `+54911${String(RUN).slice(-8)}`]);
    const seen = new Date("2026-12-20T12:00:00Z");
    await admin.query("insert into app.user_activity (auth_user_id, last_seen_at) values ($1, $2)", [userId, seen]);
    const r = await load(userId);
    expect(r.stored.holder).toEqual({ customerId: rows[0].id, profileComplete: true });
    expect(r.stored.lastSeenAt).toEqual(seen);
    expect(r.queries).toBe(1);
  });

  it("Colo (demo): es de tipo barbero y no tiene cliente", async () => {
    const { rows } = await admin.query("select auth_user_id from app.demo_accounts where kind = 'barber'");
    const r = await load(rows[0].auth_user_id);
    expect(r.stored.demoAccount).toEqual({ kind: "barber", customerId: null });
    expect(r.queries).toBe(1);
  });
});
