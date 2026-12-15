import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, createAuthUser, inRollback, sqlState, TEST_DATABASE_URL } from "./db";

// Spec 006, T2: bandeja de avisos y suscripciones de push (plan §1).
let admin: Client;
let asApp: Client;
beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  asApp = await connect(TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@"));
});
afterAll(async () => {
  await asApp.end();
  await admin.end();
});

const insertNotice = `insert into app.notifications (audience, recipient_user_id, kind, title, body, url, dedupe_key, created_at, push_status, next_attempt_at)
  values ($1, $2, 'test', 'Avisos activados', 'Así te vamos a avisar.', '/turnos', $3, now(), $4, $5)`;
const insertSub = `insert into app.push_subscriptions (auth_user_id, audience, endpoint, p256dh, auth_secret)
  values ($1, 'customer', $2, 'clave', 'secreto')`;

describe("avisos (spec 006)", () => {
  it("RF-42: un aviso de cliente tiene destinatario y uno de Colo no", () =>
    inRollback(admin, async () => {
      const user = await createAuthUser(admin, { email: "avisos-1@example.com" });
      expect(await sqlState(admin, insertNotice, ["customer", null, "k1", "skipped", null])).toBe("23514");
      expect(await sqlState(admin, insertNotice, ["barber", user, "k2", "skipped", null])).toBe("23514");
      expect(await sqlState(admin, insertNotice, ["customer", user, "k3", "skipped", null])).toBeNull();
      expect(await sqlState(admin, insertNotice, ["barber", null, "k4", "skipped", null])).toBeNull();
    }));

  it("RF-23: la clave del aviso no se repite; un pendiente siempre tiene cuándo intentar", () =>
    inRollback(admin, async () => {
      expect(await sqlState(admin, insertNotice, ["barber", null, "repetida", "skipped", null])).toBeNull();
      expect(await sqlState(admin, insertNotice, ["barber", null, "repetida", "skipped", null])).toBe("23505");
      expect(await sqlState(admin, insertNotice, ["barber", null, "pendiente", "pending", null])).toBe("23514");
      expect(await sqlState(admin, insertNotice, ["barber", null, "pendiente", "pending", new Date()])).toBeNull();
    }));

  it("los textos, la url y las acciones respetan sus límites", () =>
    inRollback(admin, async () => {
      const q = (title: string, url: string, actions: string[], kind = "test") =>
        sqlState(
          admin,
          `insert into app.notifications (audience, kind, title, body, url, actions, dedupe_key, created_at, push_status)
           values ('barber', $5, $1, 'Texto', $2, $3, $4, now(), 'skipped')`,
          [title, url, actions, `lim-${Math.random()}`, kind],
        );
      expect(await q("x".repeat(81), "/", [])).toBe("23514");
      expect(await q("Título", "https://otro.sitio", [])).toBe("23514");
      expect(await q("Título", "//otro.sitio", [])).toBe("23514");
      expect(await q("Título", "/", ["confirm", "cancel", "keep"])).toBe("23514");
      expect(await q("Título", "/", [], "Tipo Raro")).toBe("23514");
      expect(await q("Título", "/colo?dia=2026-12-18", ["confirm", "cancel"])).toBeNull();
    }));

  it("RF-12: el endpoint es único y tiene que ser https", () =>
    inRollback(admin, async () => {
      const a = await createAuthUser(admin, { email: "avisos-2@example.com" });
      const b = await createAuthUser(admin, { email: "avisos-3@example.com" });
      expect(await sqlState(admin, insertSub, [a, "http://push.example.com/1"])).toBe("23514");
      expect(await sqlState(admin, insertSub, [a, "https://push.example.com/1"])).toBeNull();
      expect(await sqlState(admin, insertSub, [b, "https://push.example.com/1"])).toBe("23505");
    }));

  it("RF-44: borrar un usuario de Auth borra sus suscripciones y sus avisos", () =>
    inRollback(admin, async () => {
      const user = await createAuthUser(admin, { email: "avisos-4@example.com" });
      await admin.query(insertSub, [user, "https://push.example.com/borrar"]);
      await admin.query(insertNotice, ["customer", user, "borrar", "skipped", null]);
      await admin.query("delete from auth.users where id = $1", [user]);
      const subs = await admin.query("select 1 from app.push_subscriptions where endpoint = 'https://push.example.com/borrar'");
      const notices = await admin.query("select 1 from app.notifications where dedupe_key = 'borrar'");
      expect(subs.rowCount).toBe(0);
      expect(notices.rowCount).toBe(0);
    }));

  it("permisos de app_server: lee, agrega, cambia y borra avisos y suscripciones; nada más", () =>
    inRollback(asApp, async () => {
      for (const table of ["app.notifications", "app.push_subscriptions"]) {
        expect(await sqlState(asApp, `select count(*) from ${table}`)).toBeNull();
        expect(await sqlState(asApp, `update ${table} set created_at = created_at where false`)).toBeNull();
        expect(await sqlState(asApp, `delete from ${table} where false`)).toBeNull();
        expect(await sqlState(asApp, `truncate ${table}`)).toBe("42501");
      }
      expect(await sqlState(asApp, insertNotice, ["barber", null, "app", "skipped", null])).toBeNull();
    }));

  it("anon y authenticated no ven las tablas", async () => {
    const { rows } = await admin.query(
      `select grantee, table_name from information_schema.role_table_grants
       where table_schema = 'app' and table_name in ('notifications', 'push_subscriptions')
         and grantee in ('anon', 'authenticated', 'public')`,
    );
    expect(rows).toEqual([]);
  });

  it("RF-45: la limpieza de avisos de más de 90 días está programada", async () => {
    const { rows } = await admin.query("select command from cron.job where jobname = 'avisos-retencion'");
    expect(rows).toHaveLength(1);
    expect(rows[0].command).toContain("app.notifications");
    expect(rows[0].command).toContain("90 days");
  });
});
