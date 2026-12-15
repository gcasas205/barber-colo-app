import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAppointmentsStore } from "@/modules/appointments/infrastructure/appointments-store";
import { createDatabase, type Database } from "@/shared/db/client";
import { connect, createAuthUser, inRollback, sqlState, TEST_DATABASE_URL } from "./db";

// Spec 007, T2: estados SinConfirmar y Liberado, marcas del proceso de confirmación, horas de los avisos y
// tablas del reloj (plan §2).
const APP_URL = TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@");
let admin: Client;
let asApp: Client;
let db: Database;
let user = "";
beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  asApp = await connect(APP_URL);
  db = createDatabase(APP_URL);
  user = await createAuthUser(admin, { email: `colo-007-${Date.now()}@example.com` });
});
afterAll(async () => {
  await admin.query("delete from auth.users where id = $1", [user]);
  await asApp.end();
  await db.destroy();
  await admin.end();
});

async function guest(c: Client, phone: string) {
  const { rows } = await c.query("insert into app.customers (role, full_name, phone_e164) values ('guest', 'Prueba 007', $1) returning id", [phone]);
  return rows[0].id as string;
}
const insert = (period: string, status: string) =>
  `insert into app.appointments (customer_id, service_id, period, status, price_cents)
   select $1, id, '${period}', '${status}', 1800000 from app.services where name = 'Corte' returning id`;
const event = (actor: string, kind: string, user: string | null, reason: string | null) =>
  sqlState(asApp, `insert into app.appointment_events (appointment_id, actor, actor_user_id, kind, reason) values ($1, '${actor}', $2, '${kind}', $3)`, [
    turno,
    user,
    reason,
  ]);
let turno = "";

describe("estados de la 007 en la base", () => {
  it("SinConfirmar ocupa el horario (choca) y Liberado no", () =>
    inRollback(asApp, async () => {
      const c = await guest(asApp, "+5491177070001");
      expect(await sqlState(asApp, insert("[2026-12-01 10:00-03, 2026-12-01 10:30-03)", "unconfirmed"), [c])).toBeNull();
      expect(await sqlState(asApp, insert("[2026-12-01 10:00-03, 2026-12-01 10:30-03)", "reserved"), [c])).toBe("23P01");
      expect(await sqlState(asApp, insert("[2026-12-01 11:00-03, 2026-12-01 11:30-03)", "released"), [c])).toBeNull();
      expect(await sqlState(asApp, insert("[2026-12-01 11:00-03, 2026-12-01 11:30-03)", "reserved"), [c])).toBeNull();
    }));

  it("un turno nuevo tiene momento de referencia y las marcas vacías", () =>
    inRollback(asApp, async () => {
      const c = await guest(asApp, "+5491177070002");
      const { rows } = await asApp.query(insert("[2026-12-02 10:00-03, 2026-12-02 10:30-03)", "reserved").replace("returning id", "returning *"), [c]);
      expect(rows[0].slot_set_at).toBeInstanceOf(Date);
      expect([rows[0].reminder_sent_at, rows[0].confirmation_requested_at, rows[0].late_confirmed_at]).toEqual([null, null, null]);
    }));

  it("Mantener y Liberar no llevan motivo; cancelar y mover de Colo sí; el sistema no tiene usuario", () =>
    inRollback(asApp, async () => {
      const c = await guest(asApp, "+5491177070003");
      turno = (await asApp.query(insert("[2026-12-03 10:00-03, 2026-12-03 10:30-03)", "reserved"), [c])).rows[0].id;
      const colo = user;
      expect(await event("barber", "kept", colo, null)).toBeNull();
      expect(await event("barber", "released", colo, null)).toBeNull();
      expect(await event("barber", "cancelled", colo, null)).toBe("23514");
      expect(await event("barber", "rescheduled", colo, null)).toBe("23514");
      expect(await event("system", "expired", null, null)).toBeNull();
      expect(await event("system", "expired", colo, null)).toBe("23514");
    }));
});

describe("horas de los avisos en Ajustes (RF-26)", () => {
  it("por defecto 20:00 y 08:00, en pasos de 15 min de 00:00 a 23:45", () =>
    inRollback(asApp, async () => {
      const { rows } = await asApp.query("select reminder_minute, daily_summary_minute from app.schedule_settings");
      expect(rows).toEqual([{ reminder_minute: 1200, daily_summary_minute: 480 }]);
      const set = (col: string, v: number) => sqlState(asApp, `update app.schedule_settings set ${col} = $1`, [v]);
      for (const col of ["reminder_minute", "daily_summary_minute"]) {
        expect(await set(col, 0)).toBeNull();
        expect(await set(col, 1425)).toBeNull();
        expect(await set(col, 1440)).toBe("23514");
        expect(await set(col, 1201)).toBe("23514");
        expect(await set(col, -15)).toBe("23514");
      }
    }));

  it("la auditoría acepta el área 'avisos'", () =>
    inRollback(asApp, async () => {
      const u = user;
      expect(await sqlState(asApp, "insert into app.settings_changes (changed_by, area) values ($1, 'avisos')", [u])).toBeNull();
      expect(await sqlState(asApp, "insert into app.settings_changes (changed_by, area) values ($1, 'otra')", [u])).toBe("23514");
    }));
});

describe("tablas del reloj (RF-27, RF-29)", () => {
  it("scheduled_runs: una vez por trabajo y día, sin borrar", () =>
    inRollback(asApp, async () => {
      const run = "insert into app.scheduled_runs (job, day) values ('daily_summary', '2026-12-03') on conflict do nothing returning day";
      expect((await asApp.query(run)).rowCount).toBe(1);
      expect((await asApp.query(run)).rowCount).toBe(0);
      expect(await sqlState(asApp, "insert into app.scheduled_runs (job, day) values ('otro', '2026-12-03')")).toBe("23514");
      expect(await sqlState(asApp, "delete from app.scheduled_runs")).toBe("42501");
    }));

  it("system_status: una fila que la app actualiza, sin insertar ni borrar", () =>
    inRollback(asApp, async () => {
      expect((await asApp.query("update app.system_status set last_tick_at = now()")).rowCount).toBe(1);
      expect(await sqlState(asApp, "insert into app.system_status (id) values (2)")).toBe("42501");
      expect(await sqlState(asApp, "delete from app.system_status")).toBe("42501");
    }));

  it("borra a diario lo de más de 30 días", async () => {
    const { rows } = await admin.query("select schedule from cron.job where jobname = 'avisos-dia-fijo-viejos'");
    expect(rows).toEqual([{ schedule: "53 6 * * *" }]);
  });
});

describe("mover un turno (RF-21)", () => {
  it("pone el nuevo momento de referencia y limpia las marcas", async () => {
    const c = await guest(admin, "+5491177070004");
    const id = (await admin.query(insert("[2026-12-04 10:00-03, 2026-12-04 10:30-03)", "unconfirmed"), [c])).rows[0].id as string;
    try {
      await admin.query("update app.appointments set reminder_sent_at = now(), confirmation_requested_at = now(), late_confirmed_at = now() where id = $1", [id]);
      const at = new Date("2026-12-04T09:10:00-03:00");
      const period = { start: new Date("2026-12-04T18:00:00-03:00"), end: new Date("2026-12-04T18:30:00-03:00") };
      expect(await db.transaction().execute((tx) => createAppointmentsStore(tx).move(id, period, "reserved", 1, at))).toBe("ok");
      const { rows } = await admin.query("select status, slot_set_at, reminder_sent_at, confirmation_requested_at, late_confirmed_at from app.appointments where id = $1", [id]);
      expect(rows[0]).toEqual({ status: "reserved", slot_set_at: at, reminder_sent_at: null, confirmation_requested_at: null, late_confirmed_at: null });
    } finally {
      await admin.query("delete from app.appointments where id = $1; ", [id]);
      await admin.query("delete from app.customers where id = $1", [c]);
    }
  });
});
