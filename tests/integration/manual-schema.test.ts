import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, inRollback, sqlState, TEST_DATABASE_URL } from "./db";

// Spec 005, T2: enlace del turno, vinculaciones e intentos de enlace (plan §1).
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

async function manual(db: Client, phone: string) {
  const { rows } = await db.query(
    "insert into app.customers (role, registered_by, full_name, phone_e164) values ('guest', 'barber', 'Prueba Manual', $1) returning id",
    [phone],
  );
  return rows[0].id as string;
}
const bytes = (n: number, fill: number) => Buffer.alloc(n, fill);
const insertWithLink = `insert into app.appointments (customer_id, service_id, period, status, price_cents, origin, link_nonce, link_token_hash)
  select $1, id, $2, 'reserved', 1800000, 'barber', $3, $4 from app.services where name = 'Corte' returning id`;

describe("turnos manuales y enlace (spec 005)", () => {
  it("RF-5: el turno guarda su origen; por defecto, del cliente", () =>
    inRollback(asApp, async () => {
      const c = await manual(asApp, "+5491178000001");
      const { rows } = await asApp.query(
        `insert into app.appointments (customer_id, service_id, period, status, price_cents)
         select $1, id, '[2026-12-10 10:00-03, 2026-12-10 10:30-03)', 'reserved', 1800000 from app.services where name = 'Corte' returning origin`,
        [c],
      );
      expect(rows[0].origin).toBe("customer");
    }));

  it("RNF-1: nonce y hash van juntos, con sus tamaños, y el hash no se repite", () =>
    inRollback(asApp, async () => {
      const c = await manual(asApp, "+5491178000002");
      expect(await sqlState(asApp, insertWithLink, [c, "[2026-12-10 11:00-03, 2026-12-10 11:30-03)", bytes(16, 1), null])).toBe("23514");
      expect(await sqlState(asApp, insertWithLink, [c, "[2026-12-10 11:00-03, 2026-12-10 11:30-03)", bytes(8, 1), bytes(32, 1)])).toBe("23514");
      expect(await sqlState(asApp, insertWithLink, [c, "[2026-12-10 11:00-03, 2026-12-10 11:30-03)", bytes(16, 1), bytes(32, 1)])).toBeNull();
      expect(await sqlState(asApp, insertWithLink, [c, "[2026-12-10 12:00-03, 2026-12-10 12:30-03)", bytes(16, 2), bytes(32, 1)])).toBe("23505");
      // Sin enlace (cliente con cuenta, o revocado) puede haber muchos.
      expect(await sqlState(asApp, insertWithLink, [c, "[2026-12-10 13:00-03, 2026-12-10 13:30-03)", null, null])).toBeNull();
      expect(await sqlState(asApp, insertWithLink, [c, "[2026-12-10 14:00-03, 2026-12-10 14:30-03)", null, null])).toBeNull();
    }));

  it("RF-20 a RF-22b: una sola vinculación abierta por cliente manual, nunca consigo mismo", () =>
    inRollback(asApp, async () => {
      const m = await manual(asApp, "+5491178000003");
      const t = await manual(asApp, "+5491178000004");
      const link = "insert into app.customer_links (manual_customer_id, target_customer_id, linked_at, linked_by) values ($1, $2, now(), 'system')";
      expect(await sqlState(asApp, link, [m, m])).toBe("23514");
      expect(await sqlState(asApp, link, [m, t])).toBeNull();
      expect(await sqlState(asApp, link, [m, t])).toBe("23505");
      await asApp.query("update app.customer_links set unlinked_at = now() where manual_customer_id = $1", [m]);
      expect(await sqlState(asApp, link, [m, t])).toBeNull(); // desvinculado, se puede volver a vincular
      // Si la vinculó Colo, queda quién.
      const byBarber = "insert into app.customer_links (manual_customer_id, target_customer_id, linked_at, linked_by) values ($1, $2, now(), 'barber')";
      expect(await sqlState(asApp, byBarber, [t, m])).toBe("23514");
    }));

  it("permisos mínimos: sin borrar vinculaciones; los intentos de enlace solo se agregan y se leen", () =>
    inRollback(asApp, async () => {
      expect(await sqlState(asApp, "delete from app.customer_links")).toBe("42501");
      expect(await sqlState(asApp, "insert into app.link_attempts (ip_hash) values ('abc')")).toBeNull();
      expect(await sqlState(asApp, "select count(*) from app.link_attempts where ip_hash = 'abc'")).toBeNull();
      expect(await sqlState(asApp, "update app.link_attempts set ip_hash = 'x'")).toBe("42501");
      expect(await sqlState(asApp, "delete from app.link_attempts")).toBe("42501");
    }));

  it("RF-15: la limpieza diaria de intentos está programada", async () => {
    const { rows } = await admin.query("select schedule, command from cron.job where jobname = 'enlaces-intentos-viejos'");
    expect(rows).toHaveLength(1);
    expect(rows[0].command).toContain("app.link_attempts");
  });
});
