import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { purgeDemo } from "../../scripts/purge-demo.mts";
import { connect, createAuthUser, inRollback, TEST_DATABASE_URL } from "./db";

vi.mock("server-only", () => ({}));

// Spec 009, T2: reglas de beneficio, liquidación en el turno, detalle por beneficio y relleno de los Asistió anteriores
// (plan §2). Cada check que protege el dinero tiene acá la prueba que lo rechaza, con el NOMBRE del check.
const APP_URL = TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@");
const RUN = String(Date.now()).slice(-4);
const PRICE = 1_800_000;
let admin: Client;
let asApp: Client;
let user = "";
beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  asApp = await connect(APP_URL);
  user = await createAuthUser(admin, { email: `colo-009-${Date.now()}@example.com` });
});
afterAll(async () => {
  await admin.query("delete from auth.users where id = $1", [user]);
  await asApp.end();
  await admin.end();
});

/** Qué rechazó la sentencia: el nombre del check o del índice, o el código SQLSTATE si no es de un check; null si pasó. */
async function rejectedBy(c: Client, sql: string, params: unknown[] = []): Promise<string | null> {
  await c.query("savepoint t");
  try {
    await c.query(sql, params);
    await c.query("release savepoint t");
    return null;
  } catch (error) {
    await c.query("rollback to savepoint t");
    const e = error as { code?: string; constraint?: string };
    return e.constraint ?? e.code ?? "unknown";
  }
}

let seq = 0;
async function customer(c: Client, opts: { role?: string; by?: string; demo?: boolean } = {}) {
  seq += 1;
  const role = opts.role ?? "guest";
  // Un titular o una persona a cargo necesitan cuenta; los invitados, no.
  let account: string | null = null;
  if (role !== "guest") account = await createAuthUser(c, { email: `cliente-009-${RUN}-${seq}-${Date.now()}@example.com` });
  const phone = role === "dependent" ? null : `+5491179${RUN}${String(seq).padStart(2, "0")}`;
  const { rows } = await c.query(
    "insert into app.customers (role, registered_by, account_user_id, full_name, phone_e164, is_demo) values ($1, $2, $3, $4, $5, $6) returning id",
    [role, opts.by ?? "self", account, opts.demo ? "Prueba 009 (demo)" : "Prueba 009", phone, opts.demo ?? false],
  );
  return rows[0].id as string;
}

const day = (n: number) => `[2027-03-${String(n).padStart(2, "0")} 10:00-03, 2027-03-${String(n).padStart(2, "0")} 10:30-03)`;

type Row = {
  status?: string;
  service?: string;
  final?: number | null;
  discount?: number | null;
  counts?: boolean | null;
  birthdayYear?: number | null;
  marked?: boolean;
};
/** Inserta un turno con las columnas de la liquidación; por defecto, un Asistió sin descuento que cuenta. */
function appointment(c: Client, customerId: string, period: string, o: Row = {}) {
  const status = o.status ?? "attended";
  const attended = status === "attended";
  return c.query(
    `insert into app.appointments (customer_id, service_id, period, status, price_cents, marked_at, final_price_cents,
        discount_cents, counts_for_benefits, birthday_year)
     select $1, id, '${period}', '${status}', ${PRICE}, case when $2 then now() end, $3::int, $4::int, $5::boolean, $6::int
     from app.services where name = $7 returning id`,
    [
      customerId,
      o.marked ?? (attended || status === "no_show"),
      "final" in o ? o.final : attended ? PRICE : null,
      "discount" in o ? o.discount : attended ? 0 : null,
      "counts" in o ? o.counts : attended ? true : null,
      o.birthdayYear ?? null,
      o.service ?? "Corte",
    ],
  );
}
const tryAppointment = async (c: Client, customerId: string, period: string, o: Row = {}) => {
  await c.query("savepoint a");
  try {
    await appointment(c, customerId, period, o);
    await c.query("release savepoint a");
    return null;
  } catch (error) {
    await c.query("rollback to savepoint a");
    const e = error as { code?: string; constraint?: string };
    return e.constraint ?? e.code ?? "unknown";
  }
};

describe("benefit_rules (RF-1, RF-2)", () => {
  it("trae la semilla de los tres beneficios, activos (RF-1, S-12)", async () => {
    const { rows } = await admin.query(
      "select kind, n, percent, window_days from app.benefit_rules where deactivated_at is null order by kind, n",
    );
    expect(rows).toEqual([
      { kind: "birthday", n: null, percent: 15, window_days: 3 },
      { kind: "every_nth", n: 10, percent: 15, window_days: null },
      { kind: "nth_in_month", n: 4, percent: 10, window_days: null },
    ]);
  });

  it("rechaza las formas inválidas, cada una por su check", () =>
    inRollback(asApp, async () => {
      const ins = (kind: string, n: string, percent: string, window: string) =>
        rejectedBy(
          asApp,
          `insert into app.benefit_rules (kind, n, percent, window_days, deactivated_at) values ('${kind}', ${n}, ${percent}, ${window}, now())`,
        );
      expect(await ins("nth_in_month", "3", "10", "null")).toBeNull(); // forma válida (apagada: no choca con el índice)
      expect(await ins("birthday", "null", "15", "3")).toBeNull();
      expect(await ins("otro", "3", "10", "null")).toBe("benefit_rules_kind");
      expect(await ins("nth_in_month", "3", "0", "null")).toBe("benefit_rules_percent");
      expect(await ins("nth_in_month", "3", "101", "null")).toBe("benefit_rules_percent");
      expect(await ins("nth_in_month", "3", "null", "null")).toBe("23502");
      expect(await ins("nth_in_month", "0", "10", "null")).toBe("benefit_rules_n");
      expect(await ins("nth_in_month", "21", "10", "null")).toBe("benefit_rules_n");
      expect(await ins("birthday", "null", "15", "8")).toBe("benefit_rules_window_days");
      expect(await ins("birthday", "null", "15", "-1")).toBe("benefit_rules_window_days");
      // Forma por tipo: cumpleaños sin N y con ventana; los otros con N y sin ventana (RF-2).
      expect(await ins("birthday", "5", "15", "3")).toBe("benefit_rules_shape");
      expect(await ins("birthday", "null", "15", "null")).toBe("benefit_rules_shape");
      expect(await ins("nth_in_month", "null", "10", "null")).toBe("benefit_rules_shape");
      expect(await ins("every_nth", "10", "10", "3")).toBe("benefit_rules_shape");
    }));

  it("un solo beneficio activo por tipo y N; los apagados no cuentan (RF-2, RF-3)", () =>
    inRollback(asApp, async () => {
      const ins = (kind: string, n: string, window: string, off = false) =>
        rejectedBy(
          asApp,
          `insert into app.benefit_rules (kind, n, percent, window_days, deactivated_at) values ('${kind}', ${n}, 5, ${window}, ${off ? "now()" : "null"})`,
        );
      expect(await ins("nth_in_month", "4", "null")).toBe("benefit_rules_active_idx");
      expect(await ins("every_nth", "10", "null")).toBe("benefit_rules_active_idx");
      expect(await ins("birthday", "null", "2")).toBe("benefit_rules_active_idx");
      expect(await ins("nth_in_month", "4", "null", true)).toBeNull();
      expect(await ins("nth_in_month", "4", "null", true)).toBeNull(); // varios apagados iguales: sí
      expect(await ins("nth_in_month", "5", "null")).toBeNull(); // otro N del mismo tipo: sí
      expect(await ins("every_nth", "4", "null")).toBeNull(); // el mismo N en otro tipo: sí
      // Apagar libera el lugar y encender de nuevo lo vuelve a tomar.
      await asApp.query("update app.benefit_rules set deactivated_at = now() where kind = 'nth_in_month' and n = 4 and deactivated_at is null");
      expect(await ins("nth_in_month", "4", "null")).toBeNull();
      expect(
        await rejectedBy(asApp, "update app.benefit_rules set deactivated_at = null where kind = 'nth_in_month' and n = 4 and deactivated_at is not null"),
      ).toBe("benefit_rules_active_idx");
    }));

  it("app_server puede leer, crear y editar, pero no borrar (RF-3: no se borra)", () =>
    inRollback(asApp, async () => {
      expect(await rejectedBy(asApp, "update app.benefit_rules set percent = 12, updated_at = now() where kind = 'every_nth'")).toBeNull();
      expect(await rejectedBy(asApp, "delete from app.benefit_rules")).toBe("42501");
    }));
});

describe("liquidación en el turno (RF-11, RF-14, RF-18, RNF-3)", () => {
  it("appointments_settlement_detail: descuento y 'cuenta' van si y solo si es Asistió", () =>
    inRollback(admin, async () => {
      const c = await customer(admin);
      const detail = "appointments_settlement_detail";
      expect(await tryAppointment(admin, c, day(1), { discount: null })).toBe(detail);
      expect(await tryAppointment(admin, c, day(1), { counts: null })).toBe(detail);
      expect(await tryAppointment(admin, c, day(1), { status: "reserved", counts: true })).toBe(detail);
      expect(await tryAppointment(admin, c, day(1), { status: "no_show", counts: false })).toBe(detail);
      // Un descuento en un turno sin liquidar: lo rechazan dos checks (el de la cuenta, porque no hay final, y este); sale el primero por nombre.
      expect(await tryAppointment(admin, c, day(1), { status: "reserved", discount: 0 })).toBe("appointments_discount_amount");
      expect(await tryAppointment(admin, c, day(1), { status: "reserved" })).toBeNull();
      expect(await tryAppointment(admin, c, day(2), { status: "no_show" })).toBeNull();
      expect(await tryAppointment(admin, c, day(3))).toBeNull();
    }));

  it("appointments_discount_counts: un descuento solo en una visita que cuenta (RF-7, RF-18)", () =>
    inRollback(admin, async () => {
      const c = await customer(admin);
      const counts = "appointments_discount_counts";
      expect(await tryAppointment(admin, c, day(1), { discount: 180_000, final: PRICE - 180_000, counts: false })).toBe(counts);
      expect(await tryAppointment(admin, c, day(1), { discount: 180_000, final: PRICE - 180_000, counts: true })).toBeNull();
      // Sin descuento, la visita puede no contar (servicio que no suma, invitado).
      expect(await tryAppointment(admin, c, day(2), { discount: 0, counts: false })).toBeNull();
      // El check protege solo: con 'counts' nulo (si faltara el check de detalle) el descuento tampoco pasa.
      await admin.query("alter table app.appointments drop constraint appointments_settlement_detail");
      expect(await tryAppointment(admin, c, day(3), { discount: 180_000, final: PRICE - 180_000, counts: null })).toBe(counts);
    }));

  it("appointments_discount_amount: final = base − descuento, nunca negativo, con final explícito (RNF-3, RNF-08)", () =>
    inRollback(admin, async () => {
      const c = await customer(admin);
      const amount = "appointments_discount_amount";
      expect(await tryAppointment(admin, c, day(1), { discount: 180_000, final: PRICE - 180_000 + 1 })).toBe(amount);
      expect(await tryAppointment(admin, c, day(1), { discount: 180_000, final: PRICE - 180_000 - 1 })).toBe(amount);
      expect(await tryAppointment(admin, c, day(1), { discount: 0, final: PRICE - 1 })).toBe(amount);
      expect(await tryAppointment(admin, c, day(1), { discount: -100, final: PRICE + 100 })).toBe(amount);
      expect(await tryAppointment(admin, c, day(1), { discount: 180_000, final: PRICE - 180_000 })).toBeNull();
      // 100 % de descuento: se cobra $ 0 (caso 33).
      expect(await tryAppointment(admin, c, day(2), { discount: PRICE, final: 0 })).toBeNull();
      // `final_price_cents` nulo explícito: sin el check de la 008 (`appointments_settlement`) tampoco pasa un descuento sin final.
      await admin.query("alter table app.appointments drop constraint appointments_settlement");
      expect(await tryAppointment(admin, c, day(3), { discount: 0, final: null })).toBe(amount);
    }));

  it("appointments_birthday_year: solo en un Asistió que cuenta, entre 2020 y 2100", () =>
    inRollback(admin, async () => {
      const c = await customer(admin);
      const by = "appointments_birthday_year";
      const disc = { discount: 270_000, final: PRICE - 270_000 };
      expect(await tryAppointment(admin, c, day(1), { status: "reserved", birthdayYear: 2027 })).toBe(by);
      expect(await tryAppointment(admin, c, day(1), { status: "no_show", birthdayYear: 2027 })).toBe(by);
      expect(await tryAppointment(admin, c, day(1), { counts: false, birthdayYear: 2027 })).toBe(by);
      expect(await tryAppointment(admin, c, day(1), { ...disc, birthdayYear: 2019 })).toBe(by);
      expect(await tryAppointment(admin, c, day(1), { ...disc, birthdayYear: 2101 })).toBe(by);
      expect(await tryAppointment(admin, c, day(1), { ...disc, birthdayYear: 2027 })).toBeNull();
    }));

  it("el cumpleaños se da una sola vez por año: dos turnos del mismo año → 23505; Faltó lo libera (RF-20, RNF-1)", () =>
    inRollback(admin, async () => {
      const c = await customer(admin);
      const other = await customer(admin);
      const disc = { discount: 270_000, final: PRICE - 270_000, birthdayYear: 2027 };
      const id = (await appointment(admin, c, day(1), disc)).rows[0].id as string;
      const again = await rejectedBy(
        admin,
        `insert into app.appointments (customer_id, service_id, period, status, price_cents, marked_at, final_price_cents, discount_cents, counts_for_benefits, birthday_year)
         select $1, id, '${day(2)}', 'attended', ${PRICE}, now(), ${PRICE - 270_000}, 270000, true, 2027 from app.services where name = 'Corte'`,
        [c],
      );
      expect(again).toBe("appointments_birthday_year_idx");
      expect(await tryAppointment(admin, c, day(2), { ...disc, birthdayYear: 2028 })).toBeNull(); // otro año
      expect(await tryAppointment(admin, other, day(3), disc)).toBeNull(); // otra persona
      // Corregir a Faltó, en el mismo update, libera el año.
      await admin.query(
        `update app.appointments set status = 'no_show', final_price_cents = null, discount_cents = null, counts_for_benefits = null, birthday_year = null
         where id = $1`,
        [id],
      );
      expect(await tryAppointment(admin, c, day(4), disc)).toBeNull();
    }));
});

describe("settlement_discounts (RNF-8, RNF-9)", () => {
  const detail = (rule: string, o: { kind?: string; n?: string; percent?: string; amount?: string } = {}) => `
    insert into app.settlement_discounts (appointment_id, benefit_rule_id, kind, n, percent, amount_cents)
    select $1, id, '${o.kind ?? "nth_in_month"}', ${o.n ?? "4"}, ${o.percent ?? "10"}, ${o.amount ?? "180000"}
    from app.benefit_rules where ${rule} and deactivated_at is null`;
  const NTH = "kind = 'nth_in_month'";
  // Por defecto como app_server (lo que usa la aplicación); con `admin` para lo que app_server no puede (borrar un turno).
  const withTurn = async (fn: (appointmentId: string, c: Client) => Promise<void>, c: Client = asApp) =>
    inRollback(c, async () => {
      const who = await customer(c);
      const id = (await appointment(c, who, day(1), { discount: 180_000, final: PRICE - 180_000 })).rows[0].id as string;
      await fn(id, c);
    });

  it("rechaza las formas inválidas, cada una por su check", () =>
    withTurn(async (id, c) => {
      expect(await rejectedBy(c, detail(NTH), [id])).toBeNull();
      await c.query("delete from app.settlement_discounts where appointment_id = $1", [id]);
      expect(await rejectedBy(c, detail(NTH, { percent: "0" }), [id])).toBe("settlement_discounts_percent");
      expect(await rejectedBy(c, detail(NTH, { percent: "101" }), [id])).toBe("settlement_discounts_percent");
      expect(await rejectedBy(c, detail(NTH, { kind: "otro" }), [id])).toBe("settlement_discounts_kind");
      expect(await rejectedBy(c, detail(NTH, { amount: "0" }), [id])).toBe("settlement_discounts_amount");
      expect(await rejectedBy(c, detail(NTH, { amount: "-5" }), [id])).toBe("settlement_discounts_amount");
      expect(await rejectedBy(c, detail(NTH, { amount: "null" }), [id])).toBe("23502");
      // `n` coherente con el tipo: cumpleaños sin N; los otros con N entre 1 y 20.
      const n = "settlement_discounts_n_by_kind";
      expect(await rejectedBy(c, detail(NTH, { kind: "birthday", n: "4" }), [id])).toBe(n);
      expect(await rejectedBy(c, detail(NTH, { kind: "nth_in_month", n: "null" }), [id])).toBe(n);
      expect(await rejectedBy(c, detail(NTH, { kind: "every_nth", n: "null" }), [id])).toBe(n);
      expect(await rejectedBy(c, detail(NTH, { n: "0" }), [id])).toBe(n);
      expect(await rejectedBy(c, detail(NTH, { n: "21" }), [id])).toBe(n);
      expect(await rejectedBy(c, detail("kind = 'birthday'", { kind: "birthday", n: "null", percent: "15", amount: "270000" }), [id])).toBeNull();
    }));

  it("un beneficio por turno, regla existente, y app_server no edita el detalle (solo lee, crea y borra)", () =>
    withTurn(async (id, c) => {
      expect(await rejectedBy(c, detail(NTH), [id])).toBeNull();
      expect(await rejectedBy(c, detail(NTH), [id])).toBe("settlement_discounts_pkey");
      expect(await rejectedBy(c, "update app.settlement_discounts set percent = 11")).toBe("42501");
      expect(await rejectedBy(c, "delete from app.benefit_rules")).toBe("42501");
      expect(await rejectedBy(c, "delete from app.settlement_discounts where appointment_id = $1", [id])).toBeNull();
      expect(
        await rejectedBy(
          c,
          "insert into app.settlement_discounts (appointment_id, benefit_rule_id, kind, n, percent, amount_cents) values ($1, -1, 'nth_in_month', 4, 10, 1)",
          [id],
        ),
      ).toBe("settlement_discounts_benefit_rule_id_fkey");
    }));

  it("copia los valores del momento: editar o apagar la regla no cambia lo guardado; la regla usada no se borra (RNF-8)", () =>
    withTurn(async (id, c) => {
      await c.query(detail(NTH), [id]);
      await c.query("update app.benefit_rules set percent = 50, n = 7, deactivated_at = now() where kind = 'nth_in_month' and deactivated_at is null");
      const { rows } = await c.query("select kind, n, percent, amount_cents from app.settlement_discounts where appointment_id = $1", [id]);
      expect(rows).toEqual([{ kind: "nth_in_month", n: 4, percent: 10, amount_cents: 180_000 }]);
      expect(await rejectedBy(c, "delete from app.benefit_rules where kind = 'nth_in_month'")).toBe("settlement_discounts_benefit_rule_id_fkey");
    }, admin));

  it("se borra en cascada con el turno", () =>
    withTurn(async (id, c) => {
      await c.query(detail(NTH), [id]);
      await c.query("delete from app.appointments where id = $1", [id]);
      expect((await c.query("select 1 from app.settlement_discounts where appointment_id = $1", [id])).rowCount).toBe(0);
    }, admin));

  it("el esquema app no se expone: anon y authenticated no tocan las tablas nuevas", async () => {
    for (const table of ["benefit_rules", "settlement_discounts"]) {
      const { rows } = await admin.query(
        `select has_table_privilege('anon', 'app.${table}', 'select') as anon, has_table_privilege('authenticated', 'app.${table}', 'select') as auth,
                (select relrowsecurity from pg_class where oid = 'app.${table}'::regclass) as rls`,
      );
      expect(rows[0], table).toEqual({ anon: false, auth: false, rls: true });
    }
  });
});

describe("arrastres: auditoría, reloj y demo:purge", () => {
  it("settings_changes acepta el área 'beneficios' y sigue rechazando las desconocidas", () =>
    inRollback(asApp, async () => {
      const ins = (area: string) => rejectedBy(asApp, "insert into app.settings_changes (changed_by, area) values ($1, $2)", [user, area]);
      expect(await ins("beneficios")).toBeNull();
      expect(await ins("avisos")).toBeNull();
      expect(await ins("franjas")).toBeNull();
      expect(await ins("otra")).toBe("settings_changes_area_check");
    }));

  it("scheduled_runs acepta el trabajo 'birthday_week' y sigue rechazando los desconocidos", () =>
    inRollback(asApp, async () => {
      const ins = (job: string) => rejectedBy(asApp, "insert into app.scheduled_runs (job, day) values ($1, '2027-03-01')", [job]);
      expect(await ins("birthday_week")).toBeNull();
      expect(await ins("daily_summary")).toBeNull();
      expect(await ins("unreachable_tomorrow")).toBeNull();
      expect(await ins("otro")).toBe("scheduled_runs_job_check");
    }));

  it("demo:purge borra los turnos de prueba con descuento y su detalle (RF-38)", async () => {
    const demo = await customer(admin, { demo: true });
    let id = "";
    try {
      id = (await appointment(admin, demo, day(5), { discount: 180_000, final: PRICE - 180_000, birthdayYear: 2027 })).rows[0].id as string;
      await admin.query(
        `insert into app.settlement_discounts (appointment_id, benefit_rule_id, kind, n, percent, amount_cents)
         select $1, id, kind, n, percent, 180000 from app.benefit_rules where kind = 'nth_in_month' and deactivated_at is null`,
        [id],
      );
      await purgeDemo(admin);
      expect((await admin.query("select 1 from app.appointments where id = $1", [id])).rowCount).toBe(0);
      expect((await admin.query("select 1 from app.settlement_discounts where appointment_id = $1", [id])).rowCount).toBe(0);
    } finally {
      await admin.query("delete from app.appointments where customer_id = $1", [demo]);
      await admin.query("delete from app.customers where id = $1", [demo]);
    }
  });
});

describe("relleno de los Asistió anteriores (RF-39, S-17, riesgo R-12)", () => {
  const migration = readFileSync(new URL("../../supabase/migrations/20261230100000_loyalty.sql", import.meta.url), "utf8");
  const backfill = migration.split("-- backfill:start")[1]?.split("-- backfill:end")[0] ?? "";

  /** Deja la base como estaba antes de la migración: turnos Asistió con las columnas nuevas vacías y sin los checks nuevos. */
  const asBefore = async () => {
    for (const check of ["appointments_settlement_detail", "appointments_discount_counts", "appointments_discount_amount"]) {
      await admin.query(`alter table app.appointments drop constraint ${check}`);
    }
  };
  const old = (c: string, period: string, service = "Corte") =>
    admin.query(
      `insert into app.appointments (customer_id, service_id, period, status, price_cents, marked_at, final_price_cents)
       select $1, id, '${period}', 'attended', ${PRICE}, now(), ${PRICE} from app.services where name = $2 returning id`,
      [c, service],
    );
  const filled = async (id: string) =>
    (await admin.query("select discount_cents, counts_for_benefits, birthday_year from app.appointments where id = $1", [id])).rows[0];

  it("el relleno está marcado en la migración", () => {
    expect(backfill).toContain("update app.appointments");
  });

  it("deja descuento 0 y 'cuenta' según el servicio y el rol ACTUAL del cliente (el invitado que se registró solo no suma)", () =>
    inRollback(admin, async () => {
      await asBefore();
      const holder = await customer(admin, { role: "holder" });
      const selfGuest = await customer(admin, { role: "guest", by: "self" });
      const loadedByColo = await customer(admin, { role: "guest", by: "barber" });
      const t = {
        holder: (await old(holder, day(1))).rows[0].id,
        selfGuest: (await old(selfGuest, day(2))).rows[0].id,
        loadedByColo: (await old(loadedByColo, day(3))).rows[0].id,
        claritos: (await old(holder, day(4), "Claritos")).rows[0].id,
      };
      expect(await filled(t.holder)).toEqual({ discount_cents: null, counts_for_benefits: null, birthday_year: null });
      await admin.query(backfill);
      expect(await filled(t.holder)).toEqual({ discount_cents: 0, counts_for_benefits: true, birthday_year: null });
      expect(await filled(t.selfGuest)).toEqual({ discount_cents: 0, counts_for_benefits: false, birthday_year: null });
      expect(await filled(t.loadedByColo)).toEqual({ discount_cents: 0, counts_for_benefits: true, birthday_year: null });
      expect(await filled(t.claritos)).toEqual({ discount_cents: 0, counts_for_benefits: false, birthday_year: null });
    }));

  it("R-12, conducta documentada: el turno de un invitado que se vinculó y pasó a su titular cuenta, porque el cliente de HOY es el titular", () =>
    inRollback(admin, async () => {
      await asBefore();
      const holder = await customer(admin, { role: "holder" });
      const guestLinked = await customer(admin, { role: "guest", by: "self" });
      const turn = (await old(guestLinked, day(1))).rows[0].id as string;
      // Lo que hace la vinculación (005): el turno cambia de cliente.
      await admin.query("update app.appointments set customer_id = $1 where id = $2", [holder, turn]);
      await admin.query(backfill);
      expect((await filled(turn)).counts_for_benefits).toBe(true);
    }));

  it("no toca lo que no es Asistió ni lo que ya tiene liquidación", () =>
    inRollback(admin, async () => {
      await asBefore();
      const c = await customer(admin, { role: "holder" });
      const reserved = (await appointment(admin, c, day(1), { status: "reserved" })).rows[0].id as string;
      const turn = (await old(c, day(2))).rows[0].id as string;
      await admin.query("update app.appointments set discount_cents = 180000, counts_for_benefits = true where id = $1", [turn]);
      await admin.query(backfill);
      expect(await filled(reserved)).toEqual({ discount_cents: null, counts_for_benefits: null, birthday_year: null });
      expect((await filled(turn)).discount_cents).toBe(180_000);
    }));
});

describe("consulta previa al despliegue (R-12): solo lectura", () => {
  const query = readFileSync(new URL("../../specs/009-fidelizacion/t2-consulta-previa.sql", import.meta.url), "utf8");

  it("corre en una transacción de solo lectura y cuenta los Asistió, los de invitados, los de prueba y los movidos por una vinculación", async () => {
    const holder = await customer(admin, { role: "holder" });
    const guest = await customer(admin, { role: "guest", by: "self" });
    const linked = await customer(admin, { role: "guest", by: "self" });
    const demo = await customer(admin, { role: "guest", by: "self", demo: true });
    try {
      const before = await countsNow();
      await appointment(admin, holder, day(10));
      await appointment(admin, guest, day(11));
      await appointment(admin, demo, day(12));
      // El caso de R-12: un turno del invitado que se vinculó y pasó al titular (lo que hace `moveAppointments`, 005).
      const moved = (await appointment(admin, linked, day(13))).rows[0].id as string;
      await admin.query("update app.appointments set customer_id = $1 where id = $2", [holder, moved]);
      await admin.query(
        "insert into app.customer_links (manual_customer_id, target_customer_id, linked_at, linked_by, moved_appointment_ids, approved_at) values ($1, $2, now(), 'system', $3, now())",
        [linked, holder, [moved]],
      );
      const after = await countsNow();
      const delta = (k: keyof typeof after) => after[k] - before[k];
      expect(delta("total")).toBe(4);
      expect(delta("de_invitados")).toBe(2); // el del invitado y el de prueba; el movido ya es del titular
      expect(delta("de_invitados_que_no_sumaran")).toBe(2);
      expect(delta("de_prueba")).toBe(1);
      expect(delta("con_turno_movido")).toBe(1);
      expect(delta("con_precio_final_distinto")).toBe(0);
    } finally {
      await admin.query("delete from app.customer_links where manual_customer_id = $1", [linked]);
      await admin.query("delete from app.appointments where customer_id = any($1)", [[holder, guest, linked, demo]]);
      await admin.query("delete from app.customers where id = any($1)", [[holder, guest, linked, demo]]);
    }
  });

  async function countsNow() {
    await admin.query("begin read only");
    try {
      const { rows } = await admin.query(query);
      return Object.fromEntries(Object.entries(rows[0]).map(([k, v]) => [k, Number(v)])) as Record<
        "total" | "de_invitados" | "de_invitados_que_no_sumaran" | "de_prueba" | "con_turno_movido" | "con_precio_final_distinto",
        number
      >;
    } finally {
      await admin.query("rollback");
    }
  }

  it("es de solo lectura: ninguna sentencia que escriba", () => {
    expect(query).not.toMatch(/\b(insert|update|delete|drop|alter|truncate|create|grant)\b/i);
  });
});
