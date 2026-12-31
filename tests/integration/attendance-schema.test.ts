import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { customersStore } from "@/server/customers";
import { createDatabase, type Database } from "@/shared/db/client";
import { purgeDemo } from "../../scripts/purge-demo.mts";
import { connect, createAuthUser, inRollback, sqlState, TEST_DATABASE_URL } from "./db";

vi.mock("server-only", () => ({}));

// Spec 008, T2: Por aprobar ocupa el horario, liquidación y marca, cambio de servicio en el historial y bloqueos
// (plan §2).
const APP_URL = TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@");
const RUN = String(Date.now()).slice(-4);
let admin: Client;
let asApp: Client;
let db: Database;
let user = "";
beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  asApp = await connect(APP_URL);
  db = createDatabase(APP_URL);
  user = await createAuthUser(admin, { email: `colo-008-${Date.now()}@example.com` });
});
afterAll(async () => {
  await admin.query("delete from auth.users where id = $1", [user]);
  await asApp.end();
  await db.destroy();
  await admin.end();
});

async function guest(c: Client, n: number, demo = false) {
  const { rows } = await c.query(
    "insert into app.customers (role, full_name, phone_e164, is_demo) values ('guest', $3, $1, $2) returning id",
    [`+5491178${RUN}${String(n).padStart(2, "0")}`, demo, demo ? "Prueba 008 (demo)" : "Prueba 008"],
  );
  return rows[0].id as string;
}
const insert = (period: string, status: string, extra = "", values = "") =>
  `insert into app.appointments (customer_id, service_id, period, status, price_cents${extra})
   select $1, id, '${period}', '${status}', 1800000${values} from app.services where name = 'Corte' returning id`;
// Spec 009 (T2): un Asistió también lleva `discount_cents` y `counts_for_benefits`; sin descuento, el final es el precio base.
const attendedCols = (final: number, marked = true) =>
  [`${marked ? ", marked_at" : ""}, final_price_cents, discount_cents, counts_for_benefits`, `${marked ? ", now()" : ""}, ${final}, ${1800000 - final}, true`] as const;

describe("estados de la 008 en la base", () => {
  it("Por aprobar ocupa el horario (RF-11); Rechazado, Asistió y Faltó no", () =>
    inRollback(asApp, async () => {
      const c = await guest(asApp, 1);
      const p = "[2026-12-01 10:00-03, 2026-12-01 10:30-03)";
      const q = "[2026-12-01 11:00-03, 2026-12-01 11:30-03)";
      expect(await sqlState(asApp, insert(p, "pending_approval"), [c])).toBeNull();
      expect(await sqlState(asApp, insert(p, "reserved"), [c])).toBe("23P01");
      expect(await sqlState(asApp, insert(q, "rejected"), [c])).toBeNull();
      expect(await sqlState(asApp, insert(q, "no_show", ", marked_at", ", now()"), [c])).toBeNull();
      expect(await sqlState(asApp, insert(q, "attended", ...attendedCols(1800000)), [c])).toBeNull();
      expect(await sqlState(asApp, insert(q, "reserved"), [c])).toBeNull();
    }));

  it("liquidación si y solo si Asistió, sin pasar el precio base; marca si y solo si está marcado (RF-2, RF-5, RF-8)", () =>
    inRollback(asApp, async () => {
      const c = await guest(asApp, 2);
      const p = (h: number) => `[2026-12-02 ${h}:00-03, 2026-12-02 ${h}:30-03)`;
      expect(await sqlState(asApp, insert(p(10), "attended", ", marked_at", ", now()"), [c])).toBe("23514");
      expect(await sqlState(asApp, insert(p(10), "no_show", ", marked_at, final_price_cents", ", now(), 0"), [c])).toBe("23514");
      expect(await sqlState(asApp, insert(p(10), "attended", ...attendedCols(1800001)), [c])).toBe("23514");
      expect(await sqlState(asApp, insert(p(10), "attended", ...attendedCols(-1)), [c])).toBe("23514");
      expect(await sqlState(asApp, insert(p(10), "attended", ...attendedCols(1800000, false)), [c])).toBe("23514");
      expect(await sqlState(asApp, insert(p(10), "no_show"), [c])).toBe("23514");
      expect(await sqlState(asApp, insert(p(10), "reserved", ", marked_at", ", now()"), [c])).toBe("23514");
      expect(await sqlState(asApp, insert(p(11), "attended", ...attendedCols(0)), [c])).toBeNull();
    }));

  it("el cambio de servicio del historial va con los cuatro datos o sin ninguno (RF-3)", () =>
    inRollback(asApp, async () => {
      const c = await guest(asApp, 3);
      const turno = (await asApp.query(insert("[2026-12-03 10:00-03, 2026-12-03 10:30-03)", "reserved"), [c])).rows[0].id;
      const ids = (await asApp.query("select id from app.services order by id limit 2")).rows.map((r) => r.id);
      const ev = (cols: string, vals: unknown[]) =>
        sqlState(
          asApp,
          `insert into app.appointment_events (appointment_id, actor, actor_user_id, kind${cols})
           values ($1, 'barber', $2, 'attended'${vals.map((_, i) => `, $${i + 3}`).join("")})`,
          [turno, user, ...vals],
        );
      expect(await ev("", [])).toBeNull();
      expect(await ev(", from_service_id, to_service_id, from_price_cents, to_price_cents", [ids[0], ids[1], 1800000, 2000000])).toBeNull();
      expect(await ev(", from_service_id, to_service_id, from_price_cents", [ids[0], ids[1], 1800000])).toBe("23514");
      expect(await ev(", to_service_id", [ids[1]])).toBe("23514");
      // Marcar, aprobar y rechazar no llevan motivo (la regla del motivo de la 007).
      for (const kind of ["no_show", "approved", "rejected", "attendance_corrected"]) {
        const sql = `insert into app.appointment_events (appointment_id, actor, actor_user_id, kind) values ($1, 'barber', $2, '${kind}')`;
        expect(await sqlState(asApp, sql, [turno, user])).toBeNull();
      }
      const system = "insert into app.appointment_events (appointment_id, actor, kind) values ($1, 'system', 'rejected')";
      expect(await sqlState(asApp, system, [turno])).toBeNull();
    }));

  it("un solo bloqueo abierto por cliente, nota de 3 a 200 y app_server sin borrar (RF-18, RF-31)", () =>
    inRollback(asApp, async () => {
      const c = await guest(asApp, 4);
      const block = (note: string | null) =>
        sqlState(asApp, "insert into app.customer_blocks (customer_id, blocked_by_user_id, note) values ($1, $2, $3)", [c, user, note]);
      expect(await block("ok")).toBe("23514");
      expect(await block("x".repeat(201))).toBe("23514");
      expect(await block("No avisa nunca")).toBeNull();
      expect(await block(null)).toBe("23505");
      const unblock = "update app.customer_blocks set unblocked_at = now(), unblocked_by_user_id = $2 where customer_id = $1";
      expect(await sqlState(asApp, unblock, [c, user])).toBeNull();
      expect(await block(null)).toBeNull();
      expect(await sqlState(asApp, "delete from app.customer_blocks where customer_id = $1", [c])).toBe("42501");
    }));
});

describe("arrastres de los bloqueos (plan §2)", () => {
  it("la baja borra la nota del bloqueo (RNF-7) y demo:purge borra los bloqueos de prueba", async () => {
    const real = await guest(admin, 5);
    const demo = await guest(admin, 6, true);
    try {
      await admin.query("insert into app.customer_blocks (customer_id, note) values ($1, 'Nota privada'), ($2, 'Nota demo')", [real, demo]);
      await customersStore(db).transaction((tx) => tx.anonymize(real));
      expect((await admin.query("select note from app.customer_blocks where customer_id = $1", [real])).rows).toEqual([{ note: null }]);
      await purgeDemo(admin);
      expect((await admin.query("select 1 from app.customer_blocks where customer_id = $1", [demo])).rowCount).toBe(0);
    } finally {
      await admin.query("delete from app.customer_blocks where customer_id = any($1)", [[real, demo]]);
      await admin.query("delete from app.customers where id = any($1)", [[real, demo]]);
    }
  });
});
