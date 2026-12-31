import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/identity";
import { listBenefits, saveBenefit, setBenefitActive } from "@/modules/pricing";
import { benefitsAdminDeps } from "@/server/settings";
import { createDatabase, type Database } from "@/shared/db/client";
import { connect, createAuthUser, TEST_DATABASE_URL } from "./db";
import { countingDatabase, queriesOf, type Counter } from "./count-statements";
import { addVisit, restoreBenefitSeed } from "./loyalty-fixtures";

vi.mock("server-only", () => ({}));

// Spec 009, T5a: los casos de uso de beneficios de Ajustes con la base real, como `app_server`. Cada test deja los beneficios en
// su semilla (`restoreBenefitSeed`, también si falla). La auditoría y los clientes de prueba se borran al final.
const APP_URL = TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@");
const RUN = String(Date.now()).slice(-6);
const NOW = new Date("2027-01-10T15:00:00Z");
const CORTE = 1_800_000;
const draft = (kind: "nth_in_month" | "every_nth" | "birthday", n: number | null, percent: number, windowDays: number | null = null) => ({
  kind,
  n,
  percent,
  windowDays,
});
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

let admin: Client;
let counter: Counter;
let db: Database;
let colo: Actor & { kind: "barber" };
const customers: string[] = [];
const users: string[] = [];

beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  counter = countingDatabase(APP_URL);
  db = counter.db;
  const userId = await createAuthUser(admin, { email: `colo-009-t5a-${RUN}@example.com` });
  users.push(userId);
  colo = { kind: "barber", userId, demo: true };
});
// Cada test parte de una auditoría vacía (los tests miran el registro completo de Colo) y deja los beneficios en la semilla.
afterEach(async () => {
  await admin.query("delete from app.settings_changes where changed_by = $1 and area = 'beneficios'", [colo.userId]);
  await restoreBenefitSeed(admin);
});
afterAll(async () => {
  await admin.query("delete from app.appointments where customer_id = any($1)", [customers]);
  await admin.query("delete from app.customers where id = any($1)", [customers]);
  await admin.query("delete from app.settings_changes where changed_by = any($1)", [users]);
  await admin.query("delete from auth.users where id = any($1)", [users]);
  await restoreBenefitSeed(admin);
  await counter.destroy();
  await admin.end();
});

const shape = (r: { kind: string; n: number | null; percent: number; windowDays: number | null; active: boolean }) => ({
  kind: r.kind,
  n: r.n,
  percent: r.percent,
  windowDays: r.windowDays,
  active: r.active,
});
const activeSum = async () => Number((await admin.query("select coalesce(sum(percent), 0)::int as total from app.benefit_rules where deactivated_at is null")).rows[0].total);
const audits = async () =>
  (await admin.query("select area, detail from app.settings_changes where changed_by = $1 and area = 'beneficios' order by id", [colo.userId])).rows as {
    area: string;
    detail: { accion: string; antes: Record<string, unknown> | null; despues: Record<string, unknown> };
  }[];
const seedId = async (kind: string) => String((await admin.query("select min(id) as id from app.benefit_rules where kind = $1", [kind])).rows[0].id);

describe("listBenefits: leer no bloquea (plan 4.3)", () => {
  it("devuelve los tres iniciales con UNA sentencia: sin begin ni commit y sin for update", async () => {
    const { result, statements } = await counter.measure((d) => listBenefits(benefitsAdminDeps(d), colo));
    expect(result.ok && result.value.map(shape)).toEqual([
      { kind: "nth_in_month", n: 4, percent: 10, windowDays: null, active: true },
      { kind: "every_nth", n: 10, percent: 15, windowDays: null, active: true },
      { kind: "birthday", n: null, percent: 15, windowDays: 3, active: true },
    ]);
    expect(statements).toHaveLength(1);
    expect(queriesOf(statements)).toEqual(statements);
    expect(statements[0]).not.toMatch(/for (update|share)/i);
  });

  it("no espera a una reserva ni a una marca en curso (alguien tiene bloqueada la fila de ajustes)", async () => {
    for (const lock of ["for update", "for share"]) {
      await admin.query("begin");
      try {
        await admin.query(`select 1 from app.schedule_settings where id = 1 ${lock}`);
        const read = await Promise.race([listBenefits(benefitsAdminDeps(db), colo).then(() => "leyó"), wait(1500).then(() => "esperó")]);
        expect(read).toBe("leyó");
      } finally {
        await admin.query("rollback");
      }
    }
  });
});

describe("saveBenefit y setBenefitActive: bloquean la fila de ajustes (RF-4)", () => {
  it("la transacción empieza bloqueando schedule_settings y termina con commit", async () => {
    const { result, statements } = await counter.measure((d) => saveBenefit(benefitsAdminDeps(d), colo, draft("every_nth", 5, 5), NOW));
    expect(result.ok).toBe(true);
    expect(statements[0]).toMatch(/^begin/i);
    expect(statements[1]).toMatch(/schedule_settings[\s\S]*for update/i);
    expect(statements.at(-1)).toMatch(/^commit/i);
    const off = await counter.measure(async (d) => setBenefitActive(benefitsAdminDeps(d), colo, await seedId("every_nth"), false, NOW));
    expect(off.result.ok).toBe(true);
    expect(off.statements[1]).toMatch(/schedule_settings[\s\S]*for update/i);
  });

  it("espera a quien tiene la fila de ajustes (otra edición de Ajustes o una marca) y sigue cuando la suelta", async () => {
    await admin.query("begin");
    await admin.query("select 1 from app.schedule_settings where id = 1 for update");
    let settled = false;
    const pending = saveBenefit(benefitsAdminDeps(db), colo, draft("every_nth", 5, 5), NOW).then((r) => {
      settled = true;
      return r;
    });
    try {
      await wait(600);
      expect(settled).toBe(false);
    } finally {
      await admin.query("rollback");
    }
    expect((await pending).ok).toBe(true);
  });
});

describe("caso 21: dos guardados a la vez no pasan de 100 %", () => {
  it("con 40 % activos, dos altas de 35 % desde dos conexiones: una entra y la otra ve la suma del momento (110 %)", async () => {
    const other = createDatabase(APP_URL);
    try {
      const results = await Promise.all([
        saveBenefit(benefitsAdminDeps(db), colo, draft("every_nth", 5, 35), NOW),
        saveBenefit(benefitsAdminDeps(other), colo, draft("nth_in_month", 2, 35), NOW),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok).map((r) => (r.ok ? null : r.error))).toEqual([{ code: "TOTAL_OVER_100", total: 110 }]);
      expect(await activeSum()).toBe(75);
    } finally {
      await other.destroy();
    }
  });

  it("dos encendidos a la vez: de dos apagados de 35 % con 40 % activos solo se enciende uno", async () => {
    const ids = [] as string[];
    for (const [kind, n] of [["every_nth", 5], ["nth_in_month", 2]] as const) {
      const { rows } = await admin.query(`insert into app.benefit_rules (kind, n, percent, deactivated_at) values ($1, $2, 35, now()) returning id`, [kind, n]);
      ids.push(String(rows[0].id));
    }
    const other = createDatabase(APP_URL);
    try {
      const results = await Promise.all([
        setBenefitActive(benefitsAdminDeps(db), colo, ids[0]!, true, NOW),
        setBenefitActive(benefitsAdminDeps(other), colo, ids[1]!, true, NOW),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok).map((r) => (r.ok ? null : r.error))).toEqual([{ code: "TOTAL_OVER_100", total: 110 }]);
      expect(await activeSum()).toBe(75);
    } finally {
      await other.destroy();
    }
  });
});

describe("guardar, encender y apagar contra la base (RF-2, RF-3, RF-5)", () => {
  it("alta, edición, apagado y encendido: se guardan, no se borra nada y cada cambio queda auditado con antes y después", async () => {
    const deps = benefitsAdminDeps(db);
    const created = await saveBenefit(deps, colo, draft("every_nth", 5, 8), NOW);
    expect(created.ok).toBe(true);
    const id = created.ok ? created.value.id : "";
    expect(id).toMatch(/^\d+$/);
    expect((await saveBenefit(deps, colo, { id, ...draft("every_nth", 6, 9) }, NOW)).ok).toBe(true);
    expect((await setBenefitActive(deps, colo, id, false, NOW)).ok).toBe(true);
    expect((await setBenefitActive(deps, colo, id, true, NOW)).ok).toBe(true);

    const all = await listBenefits(deps, colo);
    expect(all.ok && all.value.find((r) => r.id === id)).toEqual({ id, kind: "every_nth", n: 6, percent: 9, windowDays: null, active: true });
    expect(all.ok && all.value).toHaveLength(4);

    const log = await audits();
    expect(log.map((a) => a.detail.accion)).toEqual(["alta", "edicion", "apagado", "encendido"]);
    expect(log.every((a) => a.area === "beneficios")).toBe(true);
    expect(log[0]!.detail.antes).toBeNull();
    expect(log[0]!.detail.despues).toEqual({ id, kind: "every_nth", n: 5, percent: 8, windowDays: null, active: true });
    expect(log[1]!.detail.antes).toMatchObject({ n: 5, percent: 8 });
    expect(log[1]!.detail.despues).toMatchObject({ n: 6, percent: 9 });
    expect(log[2]!.detail).toMatchObject({ antes: { active: true }, despues: { active: false } });
    expect(log[3]!.detail).toMatchObject({ antes: { active: false }, despues: { active: true } });
  });

  it("un apagado sigue en la tabla (no se borra) y deactivated_at queda puesto", async () => {
    const id = await seedId("birthday");
    expect((await setBenefitActive(benefitsAdminDeps(db), colo, id, false, NOW)).ok).toBe(true);
    const { rows } = await admin.query("select deactivated_at from app.benefit_rules where id = $1", [id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].deactivated_at).toEqual(NOW);
  });

  it("los errores de RF-2 no guardan ni auditan: suma pasada de 100 %, duplicado, tipo cambiado e id inexistente", async () => {
    const deps = benefitsAdminDeps(db);
    const monthId = await seedId("nth_in_month");
    expect(await saveBenefit(deps, colo, draft("every_nth", 5, 70), NOW)).toEqual({ ok: false, error: { code: "TOTAL_OVER_100", total: 110 } });
    expect(await saveBenefit(deps, colo, draft("nth_in_month", 4, 1), NOW)).toEqual({ ok: false, error: { code: "DUPLICATE" } });
    expect(await saveBenefit(deps, colo, { id: monthId, ...draft("every_nth", 4, 10) }, NOW)).toEqual({ ok: false, error: { code: "KIND_CHANGE" } });
    expect(await saveBenefit(deps, colo, { id: "999999", ...draft("every_nth", 5, 5) }, NOW)).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await saveBenefit(deps, colo, { id: "no-es-un-id", ...draft("every_nth", 5, 5) }, NOW)).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await setBenefitActive(deps, colo, "999999", false, NOW)).toEqual({ ok: false, error: "NOT_FOUND" });
    expect((await admin.query("select count(*)::int as n from app.benefit_rules")).rows[0].n).toBe(3);
    expect(await audits()).toEqual([]);
  });

  it("encender revalida contra la base: un apagado de 70 % no se enciende con 40 % activos", async () => {
    const deps = benefitsAdminDeps(db);
    const off = await admin.query(`insert into app.benefit_rules (kind, n, percent, deactivated_at) values ('every_nth', 7, 70, now()) returning id`);
    expect(await setBenefitActive(deps, colo, String(off.rows[0].id), true, NOW)).toEqual({ ok: false, error: { code: "TOTAL_OVER_100", total: 110 } });
    expect(await activeSum()).toBe(40);
  });
});

describe("editar una regla no cambia lo ya liquidado (RF-4)", () => {
  it("los descuentos guardados de un turno marcado siguen con los valores del momento", async () => {
    const { rows } = await admin.query(
      `insert into app.customers (role, registered_by, full_name, phone_e164) values ('guest', 'barber', $1, $2) returning id`,
      [`Prueba 009 T5a ${RUN}`, `+54911${RUN}01`],
    );
    const customerId = rows[0].id as string;
    customers.push(customerId);
    const appointmentId = await addVisit(admin, { customerId, start: new Date("2027-01-24T13:00:00Z"), discountCents: 180_000 });
    const monthId = await seedId("nth_in_month");
    await admin.query(
      `insert into app.settlement_discounts (appointment_id, benefit_rule_id, kind, n, percent, amount_cents) values ($1, $2, 'nth_in_month', 4, 10, 180000)`,
      [appointmentId, monthId],
    );
    const saved = () => admin.query("select kind, n, percent, amount_cents from app.settlement_discounts where appointment_id = $1", [appointmentId]);
    const before = (await saved()).rows;
    expect(before).toEqual([{ kind: "nth_in_month", n: 4, percent: 10, amount_cents: 180_000 }]);

    const deps = benefitsAdminDeps(db);
    expect((await saveBenefit(deps, colo, { id: monthId, ...draft("nth_in_month", 3, 20) }, NOW)).ok).toBe(true);
    expect((await setBenefitActive(deps, colo, monthId, false, NOW)).ok).toBe(true);

    expect((await saved()).rows).toEqual(before);
    const turno = await admin.query("select price_cents, discount_cents, final_price_cents from app.appointments where id = $1", [appointmentId]);
    expect(turno.rows).toEqual([{ price_cents: CORTE, discount_cents: 180_000, final_price_cents: CORTE - 180_000 }]);
  });
});

describe("RF-6: solo el barbero", () => {
  it("un cliente, un invitado y quien no tiene sesión no listan ni cambian nada, y no dejan auditoría", async () => {
    const deps = benefitsAdminDeps(db);
    const actors: Actor[] = [
      { kind: "customer", userId: colo.userId, customerId: null, profileComplete: true, demo: false },
      { kind: "guest", userId: colo.userId, customerId: null },
      { kind: "none", reason: "no_session" },
    ];
    const monthId = await seedId("nth_in_month");
    for (const actor of actors) {
      expect(await listBenefits(deps, actor)).toEqual({ ok: false, error: "NOT_ALLOWED" });
      expect(await saveBenefit(deps, actor, draft("every_nth", 5, 5), NOW)).toEqual({ ok: false, error: "NOT_ALLOWED" });
      expect(await saveBenefit(deps, actor, { id: monthId, ...draft("nth_in_month", 4, 50) }, NOW)).toEqual({ ok: false, error: "NOT_ALLOWED" });
      expect(await setBenefitActive(deps, actor, monthId, false, NOW)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    }
    const rows = (await admin.query("select kind, n, percent, deactivated_at from app.benefit_rules order by id")).rows;
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.deactivated_at === null)).toBe(true);
    expect(await audits()).toEqual([]);
  });
});
