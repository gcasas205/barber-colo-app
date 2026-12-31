import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createCustomersTx } from "@/modules/customers/infrastructure/customers-store";
import { createAppointmentsStore } from "@/modules/appointments/infrastructure/appointments-store";
import {
  benefitsSnapshot,
  estimateTurns,
  monthStartOf,
  progressFromSnapshot,
  settleAttendance,
  type BenefitRule,
  type VisitKey,
} from "@/modules/pricing";
import { createBenefitRulesStore } from "@/modules/pricing/infrastructure/benefit-rules-store";
import { loyaltyData, loyaltyDataFor } from "@/server/loyalty";
import type { Database } from "@/shared/db/client";
import { instantAt, localDateOf } from "@/shared/kernel";
import { connect, createAuthUser, TEST_DATABASE_URL } from "./db";
import { countingDatabase, queriesOf, type Counter } from "./count-statements";
import { addVisit, restoreBenefitSeed, SEED_BENEFITS } from "./loyalty-fixtures";

vi.mock("server-only", () => ({}));

// Spec 009, T3b: las lecturas reales de fidelización (reglas, visitas, perfiles) contra la base, como `app_server`, y el presupuesto
// de sentencias por pantalla (plan §5). Los turnos Asistió se cargan por SQL.
const APP_URL = TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@");
const RUN = String(Date.now()).slice(-6);
const CORTE = 1_800_000;
/** Un instante en hora de Buenos Aires. */
const at = (day: string, hhmm = "10:00") => new Date(`${day}T${hhmm}:00-03:00`);
const NOW = at("2027-02-10", "12:00");
/** Las 00:00 locales del 1.º del mes de `d` (lo calcula el kernel, nunca SQL con zona). */
const monthStart = (d: Date) => instantAt(monthStartOf(localDateOf(d)), 0);
const keyAt = (customerId: string, start: Date): VisitKey => ({ customerId, start, monthStart: monthStart(start) });
const NOT_A_UUID = "no-es-un-uuid";

let admin: Client;
let counter: Counter;
let db: Database;
const users: string[] = [];
const customers: string[] = [];

let seq = 0;
/** Un cliente con la forma que pide la base: titular (con cuenta), persona a cargo (de una cuenta), o sin cuenta. */
async function person(opts: { role: "holder" | "dependent" | "guest"; by?: "self" | "barber"; account?: string; birthday?: [number, number] }): Promise<string> {
  seq += 1;
  let account: string | null = opts.account ?? null;
  if (opts.role === "holder") {
    account = await createAuthUser(admin, { email: `cliente-009b-${RUN}-${seq}@example.com` });
    users.push(account);
  }
  const phone = opts.role === "dependent" ? null : `+54911${String(seq).padStart(2, "0")}${RUN}`;
  const { rows } = await admin.query(
    `insert into app.customers (role, registered_by, account_user_id, full_name, phone_e164, birth_day, birth_month)
     values ($1, $2, $3, $4, $5, $6, $7) returning id`,
    [opts.role, opts.by ?? "self", account, `Prueba 009b ${seq}`, phone, opts.birthday?.[0] ?? null, opts.birthday?.[1] ?? null],
  );
  customers.push(rows[0].id as string);
  return rows[0].id as string;
}

beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  counter = countingDatabase(APP_URL);
  db = counter.db;
});
afterEach(() => restoreBenefitSeed(admin));
afterAll(async () => {
  await admin.query("delete from app.appointments where customer_id = any($1)", [customers]);
  await admin.query("delete from app.customers where id = any($1)", [customers]);
  await admin.query("delete from auth.users where id = any($1)", [users]);
  await restoreBenefitSeed(admin);
  await counter.destroy();
  await admin.end();
});

const shape = ({ kind, n, percent, windowDays, active }: BenefitRule) => ({ kind, n, percent, windowDays, active });
const SEED_SHAPES = [
  { kind: "nth_in_month", n: 4, percent: 10, windowDays: null, active: true },
  { kind: "every_nth", n: 10, percent: 15, windowDays: null, active: true },
  { kind: "birthday", n: null, percent: 15, windowDays: 3, active: true },
];
/** Las escrituras van en una transacción (`guarded` usa un savepoint), como las abre Ajustes. */
const writing = <T>(fn: (store: ReturnType<typeof createBenefitRulesStore>) => Promise<T>) => db.transaction().execute((tx) => fn(createBenefitRulesStore(tx)));
const draft = (kind: BenefitRule["kind"], n: number | null, percent: number, windowDays: number | null = null) => ({ kind, n, percent, windowDays });

describe("BenefitRulesStore real (benefit_rules)", () => {
  it("la semilla: listActive trae los tres iniciales, con ids de texto", async () => {
    const rules = await createBenefitRulesStore(db).listActive();
    expect(rules.map(shape)).toEqual(SEED_SHAPES);
    for (const r of rules) expect(r.id).toMatch(/^\d+$/);
  });

  it("listAll: los activos primero, después los apagados; listActive no trae los apagados", async () => {
    const [month] = await createBenefitRulesStore(db).listActive();
    expect(await writing((store) => store.setActive(month!.id, false, NOW))).toBe("ok");
    const store = createBenefitRulesStore(db);
    const all = await store.listAll();
    expect(all.map((r) => [r.kind, r.active])).toEqual([
      ["every_nth", true],
      ["birthday", true],
      ["nth_in_month", false],
    ]);
    expect((await store.listActive()).map((r) => r.id)).toEqual(all.filter((r) => r.active).map((r) => r.id));
  });

  it("insert: devuelve el id; un activo igual a otro es DUPLICATE; apagado se puede repetir y al encenderlo choca", async () => {
    const out = await writing(async (store) => {
      const id = await store.insert(draft("nth_in_month", 5, 7), true, NOW);
      const duplicate = await store.insert(draft("nth_in_month", 5, 9), true, NOW);
      const off = await store.insert(draft("nth_in_month", 5, 9), false, NOW);
      const turnOn = await store.setActive(String(off), true, NOW);
      // Un solo de cumpleaños activo (N es nulo y no choca consigo mismo: coalesce en el índice).
      const birthday = await store.insert(draft("birthday", null, 5, 2), true, NOW);
      return { id, duplicate, off, turnOn, birthday };
    });
    expect(out.id).toMatch(/^\d+$/);
    expect(out.duplicate).toBe("DUPLICATE");
    expect(out.off).toMatch(/^\d+$/);
    expect(out.turnOn).toBe("DUPLICATE");
    expect(out.birthday).toBe("DUPLICATE");
    expect((await createBenefitRulesStore(db).listAll()).find((r) => r.id === String(out.off))?.active).toBe(false);
  });

  it("DUPLICATE no aborta la transacción: el siguiente insert de la misma transacción anda y se confirma (guarded, 23505)", async () => {
    const out = await writing(async (store) => {
      const duplicate = await store.insert(draft("every_nth", 10, 5), true, NOW);
      const next = await store.insert(draft("every_nth", 11, 5), true, NOW);
      return { duplicate, next };
    });
    expect(out.duplicate).toBe("DUPLICATE");
    expect(out.next).toMatch(/^\d+$/);
    expect((await createBenefitRulesStore(db).listAll()).map((r) => r.n)).toContain(11);
  });

  it("update: cambia número, porcentaje y margen sin tocar el tipo; en un activo, un número ocupado es DUPLICATE; NOT_FOUND si no existe", async () => {
    const [month, , birthday] = await createBenefitRulesStore(db).listActive();
    const out = await writing(async (store) => {
      const first = await store.update(month!.id, { n: 3, percent: 12, windowDays: null }, NOW);
      const second = await store.update(birthday!.id, { n: null, percent: 20, windowDays: 5 }, NOW);
      const created = await store.insert(draft("every_nth", 12, 5), true, NOW);
      const clash = await store.update(String(created), { n: 10, percent: 5, windowDays: null }, NOW);
      const missing = await store.update("999999", { n: 1, percent: 1, windowDays: null }, NOW);
      const invalid = await store.update("abc", { n: 1, percent: 1, windowDays: null }, NOW);
      return { first, second, clash, missing, invalid };
    });
    expect(out).toEqual({ first: "ok", second: "ok", clash: "DUPLICATE", missing: "NOT_FOUND", invalid: "NOT_FOUND" });
    expect((await createBenefitRulesStore(db).listAll()).map(shape)).toEqual([
      { kind: "nth_in_month", n: 3, percent: 12, windowDays: null, active: true },
      { kind: "every_nth", n: 10, percent: 15, windowDays: null, active: true },
      { kind: "birthday", n: null, percent: 20, windowDays: 5, active: true },
      { kind: "every_nth", n: 12, percent: 5, windowDays: null, active: true },
    ]);
  });

  it("setActive: apaga (deactivated_at) y enciende; apagar uno apagado no cambia cuándo se apagó; NOT_FOUND si no existe", async () => {
    const [month] = await createBenefitRulesStore(db).listActive();
    expect(await writing((store) => store.setActive(month!.id, false, at("2027-02-01")))).toBe("ok");
    const first = (await admin.query("select deactivated_at, updated_at from app.benefit_rules where id = $1", [month!.id])).rows[0];
    expect(new Date(first.deactivated_at)).toEqual(at("2027-02-01"));
    expect(new Date(first.updated_at)).toEqual(at("2027-02-01"));
    expect(await writing((store) => store.setActive(month!.id, false, at("2027-02-09")))).toBe("ok");
    const second = (await admin.query("select deactivated_at from app.benefit_rules where id = $1", [month!.id])).rows[0];
    expect(new Date(second.deactivated_at)).toEqual(at("2027-02-01"));
    expect(await writing((store) => store.setActive(month!.id, true, NOW))).toBe("ok");
    expect((await createBenefitRulesStore(db).listActive()).map((r) => r.kind)).toEqual(["nth_in_month", "every_nth", "birthday"]);
    expect(await writing((store) => store.setActive("999999", true, NOW))).toBe("NOT_FOUND");
    expect(await writing((store) => store.setActive("abc", false, NOW))).toBe("NOT_FOUND");
  });

  it("restoreBenefitSeed deja los tres iniciales, activos y con sus valores, sin las reglas que creó el test", async () => {
    const [month, tenth, birthday] = await createBenefitRulesStore(db).listActive();
    const before = (await admin.query("select id, kind from app.benefit_rules order by id")).rows;
    await writing(async (store) => {
      await store.update(month!.id, { n: 2, percent: 50, windowDays: null }, NOW);
      await store.setActive(tenth!.id, false, NOW);
      await store.update(birthday!.id, { n: null, percent: 1, windowDays: 0 }, NOW);
      await store.insert(draft("nth_in_month", 4, 30), false, NOW);
      await store.insert(draft("every_nth", 7, 30), true, NOW);
    });
    await restoreBenefitSeed(admin);
    expect((await createBenefitRulesStore(db).listAll()).map(shape)).toEqual(SEED_SHAPES);
    expect((await admin.query("select id, kind from app.benefit_rules order by id")).rows).toEqual(before);
    expect(SEED_BENEFITS).toHaveLength(3);
  });
});

describe("visitSummaries real (RF-7 a RF-10, RF-32)", () => {
  it("cuenta las visitas en el borde del mes local: 23:30 del 31/1 es de enero y 00:00 del 1/2 es de febrero", async () => {
    const c = await person({ role: "holder" });
    await addVisit(admin, { customerId: c, start: at("2027-01-31", "23:30") });
    await addVisit(admin, { customerId: c, start: at("2027-02-01", "00:00") });
    const store = createAppointmentsStore(db);
    const [future] = await store.visitSummaries([keyAt(c, at("2027-02-10"))], monthStart(NOW));
    expect(future).toMatchObject({ lifetimeBefore: 2, inMonthBefore: 1, lifetimeTotal: 2, inMonthNow: 1 });
    // El turno de las 00:00 del 1.º es del mes nuevo: para sí mismo no hay visitas previas del mes ni de la vida (la suya no cuenta).
    const [first] = await store.visitSummaries([keyAt(c, at("2027-02-01", "00:00"))], monthStart(NOW));
    expect(first).toMatchObject({ lifetimeBefore: 1, inMonthBefore: 0 });
    const [january] = await store.visitSummaries([keyAt(c, at("2027-01-31", "23:30"))], monthStart(NOW));
    expect(january).toMatchObject({ lifetimeBefore: 0, inMonthBefore: 0 });
    // Con "hoy" en marzo, el mes en curso no tiene visitas.
    const [march] = await store.visitSummaries([keyAt(c, at("2027-02-10"))], monthStart(at("2027-03-05")));
    expect(march).toMatchObject({ lifetimeTotal: 2, inMonthNow: 0 });
  });

  it("solo cuenta Asistió que suman: ni Faltó, ni las que no cuentan, ni los turnos de otra persona", async () => {
    const c = await person({ role: "holder" });
    const other = await person({ role: "holder" });
    await addVisit(admin, { customerId: c, start: at("2027-02-02") });
    await addVisit(admin, { customerId: c, start: at("2027-02-03"), counts: false });
    await addVisit(admin, { customerId: c, start: at("2027-02-04"), status: "no_show" });
    await addVisit(admin, { customerId: other, start: at("2027-02-05") });
    await addVisit(admin, { customerId: other, start: at("2027-02-06") });
    const [s] = await createAppointmentsStore(db).visitSummaries([keyAt(c, at("2027-02-10"))], monthStart(NOW));
    expect(s).toMatchObject({ lifetimeBefore: 1, inMonthBefore: 1, lifetimeTotal: 1, inMonthNow: 1 });
  });

  it("las visitas posteriores al turno suman al total pero no a las previas (visita corregida a una fecha vieja)", async () => {
    const c = await person({ role: "holder" });
    await addVisit(admin, { customerId: c, start: at("2027-02-02") });
    await addVisit(admin, { customerId: c, start: at("2027-02-20") });
    const [s] = await createAppointmentsStore(db).visitSummaries([keyAt(c, at("2027-02-10"))], monthStart(NOW));
    expect(s).toMatchObject({ lifetimeBefore: 1, inMonthBefore: 1, lifetimeTotal: 2, inMonthNow: 2 });
  });

  it("birthdayYearsUsed y descuentos otorgados (cantidad y monto) de todos los turnos de la persona", async () => {
    const c = await person({ role: "holder" });
    await addVisit(admin, { customerId: c, start: at("2026-12-30"), discountCents: 270_000, birthdayYear: 2026 });
    await addVisit(admin, { customerId: c, start: at("2027-02-05"), discountCents: 180_000 });
    await addVisit(admin, { customerId: c, start: at("2027-02-06") });
    const [s] = await createAppointmentsStore(db).visitSummaries([keyAt(c, at("2027-02-10"))], monthStart(NOW));
    expect(s?.birthdayYearsUsed).toEqual([2026]);
    expect(s?.discounts).toEqual({ count: 2, cents: 450_000 });
    expect(s?.lifetimeTotal).toBe(3);
  });

  it("RF-32: los descuentos otorgados salen de TODOS los turnos, no de los 200 del historial", async () => {
    const c = await person({ role: "holder" });
    await admin.query(
      `insert into app.appointments (customer_id, service_id, period, status, price_cents, booked_at, marked_at, final_price_cents, discount_cents, counts_for_benefits)
       select $1, s.id, tstzrange(t, t + interval '30 minutes', '[)'), 'attended', s.price_cents, t - interval '3 days', t + interval '30 minutes',
              s.price_cents - 100, 100, true
       from app.services s, generate_series('2025-01-01 10:00-03'::timestamptz, '2025-01-01 10:00-03'::timestamptz + interval '229 days', interval '1 day') t
       where s.name = 'Corte'`,
      [c],
    );
    const [s] = await createAppointmentsStore(db).visitSummaries([keyAt(c, at("2027-02-10"))], monthStart(NOW));
    expect(s?.discounts).toEqual({ count: 230, cents: 23_000 });
    expect(s?.lifetimeTotal).toBe(230);
  });

  it("devuelve un resumen por llave, en el mismo orden, aunque se repita la persona; en una sola sentencia", async () => {
    const a = await person({ role: "holder" });
    const b = await person({ role: "holder" });
    await addVisit(admin, { customerId: a, start: at("2027-02-02") });
    await addVisit(admin, { customerId: a, start: at("2027-02-04") });
    await addVisit(admin, { customerId: b, start: at("2027-02-03") });
    const keys = [keyAt(a, at("2027-02-03")), keyAt(b, at("2027-02-10")), keyAt(a, at("2027-02-10"))];
    const { result, statements } = await counter.measure((d) => createAppointmentsStore(d).visitSummaries(keys, monthStart(NOW)));
    expect(result.map((s) => [s.lifetimeBefore, s.lifetimeTotal])).toEqual([
      [1, 2],
      [1, 1],
      [2, 2],
    ]);
    expect(statements).toHaveLength(1);
  });

  it("ignora las llaves que no son UUID (resumen en cero) sin romper la consulta; si no queda ninguna, no toca la base", async () => {
    const c = await person({ role: "holder" });
    await addVisit(admin, { customerId: c, start: at("2027-02-02") });
    const zero = { lifetimeBefore: 0, inMonthBefore: 0, lifetimeTotal: 0, inMonthNow: 0, birthdayYearsUsed: [], discounts: { count: 0, cents: 0 } };
    const mixed = await counter.measure((d) =>
      createAppointmentsStore(d).visitSummaries([keyAt("", at("2027-02-10")), keyAt(c, at("2027-02-10")), keyAt(NOT_A_UUID, at("2027-02-10"))], monthStart(NOW)),
    );
    expect(mixed.result[0]).toEqual(zero);
    expect(mixed.result[1]).toMatchObject({ lifetimeTotal: 1 });
    expect(mixed.result[2]).toEqual(zero);
    expect(mixed.statements).toHaveLength(1);
    const none = await counter.measure((d) => createAppointmentsStore(d).visitSummaries([keyAt("", at("2027-02-10"))], monthStart(NOW)));
    expect(none.result).toEqual([zero]);
    expect(none.statements).toHaveLength(0);
    expect(await createAppointmentsStore(db).visitSummaries([], monthStart(NOW))).toEqual([]);
  });

  it("con una persona vinculada (005): los turnos del cliente sin cuenta, ya movidos al titular, cuentan en su resumen", async () => {
    const holder = await person({ role: "holder" });
    const manual = await person({ role: "guest", by: "barber" });
    await addVisit(admin, { customerId: holder, start: at("2027-02-01", "12:00") });
    for (const day of ["2027-01-10", "2027-01-20", "2027-02-02"]) await addVisit(admin, { customerId: manual, start: at(day), discountCents: day === "2027-02-02" ? 180_000 : 0 });
    const store = createAppointmentsStore(db);
    const key = keyAt(holder, at("2027-02-10"));
    expect((await store.visitSummaries([key], monthStart(NOW)))[0]).toMatchObject({ lifetimeTotal: 1 });
    const moved = await createCustomersTx(db).moveAppointments(manual, holder);
    expect(moved).toHaveLength(3);
    const [s] = await store.visitSummaries([key], monthStart(NOW));
    expect(s).toMatchObject({ lifetimeBefore: 4, inMonthBefore: 2, lifetimeTotal: 4, inMonthNow: 2 });
    expect(s?.discounts).toEqual({ count: 1, cents: 180_000 });
    // Y el cliente que quedó sin turnos ya no suma nada.
    expect((await store.visitSummaries([keyAt(manual, at("2027-02-10"))], monthStart(NOW)))[0]).toMatchObject({ lifetimeTotal: 0 });
  });
});

describe("agenda, historial y turno: lo que lee base() (T3b)", () => {
  it("customerHistory y agenda traen el descuento y el detalle por beneficio; el turno trae si el servicio suma", async () => {
    const c = await person({ role: "holder" });
    // Un turno con dos beneficios a la vez (4.º corte del mes y corte n.º 10): 10 % + 15 % de $ 18.000 = $ 4.500.
    const attended = await addVisit(admin, { customerId: c, start: at("2027-02-05"), discountCents: 450_000 });
    const [rule, tenth] = await createBenefitRulesStore(db).listActive();
    await admin.query(
      `insert into app.settlement_discounts (appointment_id, benefit_rule_id, kind, n, percent, amount_cents)
       values ($1, $2, 'every_nth', 10, 15, 270000), ($1, $3, 'nth_in_month', 4, 10, 180000)`,
      [attended, tenth!.id, rule!.id],
    );
    const plain = await addVisit(admin, { customerId: c, start: at("2027-02-06") });
    const store = createAppointmentsStore(db);
    const history = await store.customerHistory(c, 50);
    const withDiscount = history.find((h) => h.id === attended);
    expect(withDiscount).toMatchObject({
      priceCents: CORTE,
      finalPriceCents: 1_350_000,
      discountCents: 450_000,
      // Por id de regla: el 4.º corte del mes (la regla 1) antes que el corte n.º 10.
      discounts: [
        { ruleId: rule!.id, kind: "nth_in_month", n: 4, percent: 10, amountCents: 180_000 },
        { ruleId: tenth!.id, kind: "every_nth", n: 10, percent: 15, amountCents: 270_000 },
      ],
    });
    expect(history.find((h) => h.id === plain)).toMatchObject({ discountCents: 0, discounts: [] });

    const day = await store.agenda({ start: at("2027-02-05", "00:00"), end: at("2027-02-07", "00:00") });
    expect(day.find((a) => a.id === attended)).toMatchObject({
      discountCents: 450_000,
      serviceCountsForBenefits: true,
      discounts: [
        { ruleId: rule!.id, kind: "nth_in_month", n: 4, percent: 10, amountCents: 180_000 },
        { ruleId: tenth!.id, kind: "every_nth", n: 10, percent: 15, amountCents: 270_000 },
      ],
    });
    // Un turno sin marcar no tiene liquidación: el descuento es null y no hay detalle.
    await admin.query("delete from app.appointments where id = any($1)", [[attended, plain]]);
    const open = (
      await admin.query(
        `insert into app.appointments (customer_id, service_id, period, status, price_cents, booked_at)
         select $1, id, tstzrange($2::timestamptz, $2::timestamptz + interval '120 minutes', '[)'), 'reserved', price_cents, $2::timestamptz - interval '1 day'
         from app.services where name = 'Claritos' returning id`,
        [c, at("2027-02-08")],
      )
    ).rows[0].id as string;
    const reserved = (await store.agenda({ start: at("2027-02-08", "00:00"), end: at("2027-02-09", "00:00") })).find((a) => a.id === open);
    expect(reserved).toMatchObject({ discountCents: null, discounts: [], serviceCountsForBenefits: false });
  });
});

describe("profiles real (loyaltyProfiles)", () => {
  it("una consulta: acumula todo menos el invitado que se registró solo; trae el cumpleaños; no trae a quien no existe ni ids inválidos", async () => {
    const holder = await person({ role: "holder", birthday: [8, 1] });
    const dependent = await person({ role: "dependent", account: (await admin.query("select account_user_id from app.customers where id = $1", [holder])).rows[0].account_user_id, birthday: [29, 2] });
    const selfGuest = await person({ role: "guest", by: "self" });
    const byColo = await person({ role: "guest", by: "barber" });
    const ids = [holder, dependent, selfGuest, byColo, holder, "00000000-0000-4000-8000-00000000dead", NOT_A_UUID, ""];
    const { result, statements } = await counter.measure((d) => loyaltyData(d).profiles(ids));
    expect(statements).toHaveLength(1);
    const byId = new Map(result.map((p) => [p.customerId, p]));
    expect(result).toHaveLength(4);
    expect([...byId.keys()].sort()).toEqual([holder, dependent, selfGuest, byColo].sort());
    expect(byId.get(holder)).toEqual({ customerId: holder, earns: true, birthday: { day: 8, month: 1 } });
    expect(byId.get(dependent)).toEqual({ customerId: dependent, earns: true, birthday: { day: 29, month: 2 } });
    expect(byId.get(selfGuest)).toEqual({ customerId: selfGuest, earns: false, birthday: null });
    expect(byId.get(byColo)).toEqual({ customerId: byColo, earns: true, birthday: null });
    // Sin ids que preguntar, no toca la base.
    const none = await counter.measure((d) => loyaltyData(d).profiles([NOT_A_UUID, ""]));
    expect(none.result).toEqual([]);
    expect(none.statements).toHaveLength(0);
  });

  it("una persona dada de baja (anonimizada) existe y acumula según su rol, sin cumpleaños", async () => {
    const holder = await person({ role: "holder" });
    const dependent = await person({
      role: "dependent",
      account: (await admin.query("select account_user_id from app.customers where id = $1", [holder])).rows[0].account_user_id,
      birthday: [1, 3],
    });
    await admin.query(
      "update app.customers set full_name = 'Cliente dado de baja', birth_day = null, birth_month = null, anonymized_at = now() where id = $1",
      [dependent],
    );
    expect(await loyaltyData(db).profiles([dependent])).toEqual([{ customerId: dependent, earns: true, birthday: null }]);
  });
});

describe("RF-6, mitad cliente: la foto de una cuenta no trae a nadie de otra", () => {
  it("con dos cuentas con visitas, la foto de A tiene solo a A y a su persona a cargo, con sus números", async () => {
    const a = await person({ role: "holder", birthday: [8, 1] });
    const accountA = (await admin.query("select account_user_id from app.customers where id = $1", [a])).rows[0].account_user_id as string;
    const a2 = await person({ role: "dependent", account: accountA });
    const b = await person({ role: "holder" });
    for (const d of ["2027-02-01", "2027-02-02", "2027-02-03"]) await addVisit(admin, { customerId: a, start: at(d) });
    await addVisit(admin, { customerId: a2, start: at("2027-02-04") });
    for (const d of ["2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-02-02"]) await addVisit(admin, { customerId: b, start: at(d) });

    const data = loyaltyData(db);
    const snapshot = await benefitsSnapshot(
      data,
      [
        { customerId: a, earns: true, birthday: { day: 8, month: 1 } },
        { customerId: a2, earns: true, birthday: null },
        { customerId: "", earns: false, birthday: null },
      ],
      NOW,
    );
    expect(snapshot.people.map((p) => p.customerId)).toEqual([a, a2]);
    expect(snapshot.people.map((p) => p.summary.lifetimeTotal)).toEqual([3, 1]);
    expect(JSON.stringify(snapshot)).not.toContain(b);
    // Pedir el progreso de B con la foto de A no devuelve nada: B no está en la foto.
    expect(progressFromSnapshot(snapshot, b, NOW)).toEqual([]);
    expect(progressFromSnapshot(snapshot, a, NOW).length).toBeGreaterThan(0);

    // Y la foto de B tiene solo a B.
    const other = await benefitsSnapshot(data, [{ customerId: b, earns: true, birthday: null }], NOW);
    expect(other.people.map((p) => [p.customerId, p.summary.lifetimeTotal])).toEqual([[b, 5]]);
  });
});

describe("presupuesto de sentencias por pantalla (plan §5, RNF-4: el pool tiene UNA conexión)", () => {
  /** Cuenta con dos personas (titular y a cargo) con visitas, más un invitado sin datos. */
  async function account() {
    const holder = await person({ role: "holder", birthday: [8, 1] });
    const accountId = (await admin.query("select account_user_id from app.customers where id = $1", [holder])).rows[0].account_user_id as string;
    const dependent = await person({ role: "dependent", account: accountId });
    await addVisit(admin, { customerId: holder, start: at("2027-02-02") });
    await addVisit(admin, { customerId: dependent, start: at("2027-02-03") });
    return { holder, dependent };
  }
  const people = (p: { holder: string; dependent: string }) => [
    { customerId: p.holder, earns: true, birthday: { day: 8, month: 1 } },
    { customerId: p.dependent, earns: true, birthday: null },
  ];

  it("Inicio: 2 sentencias (reglas y resumen de todas las personas), sin transacción", async () => {
    const p = await account();
    const { result, statements } = await counter.measure((d) => benefitsSnapshot(loyaltyData(d), [...people(p), { customerId: "", earns: false, birthday: null }], NOW));
    expect(result.people).toHaveLength(2);
    expect(statements).toHaveLength(2);
    expect(statements.filter((s) => /\b(begin|commit)\b/i.test(s))).toEqual([]);
  });

  it("Inicio de un invitado: 1 sentencia (solo las reglas, para saber si mostrar la nota)", async () => {
    const { result, statements } = await counter.measure((d) => benefitsSnapshot(loyaltyData(d), [{ customerId: "", earns: false, birthday: null }], NOW));
    expect(result.rules).toHaveLength(3);
    expect(result.people).toEqual([]);
    expect(statements).toHaveLength(1);
  });

  it("Reservar: 2 sentencias, las mismas que Inicio", async () => {
    const p = await account();
    const { statements } = await counter.measure((d) => benefitsSnapshot(loyaltyData(d), people(p), NOW));
    expect(statements).toHaveLength(2);
  });

  it("agenda de Colo: 3 sentencias (reglas, perfiles y resumen) sin importar cuántos turnos haya", async () => {
    const p = await account();
    const manual = await person({ role: "guest", by: "barber" });
    const turn = (turnId: string, customerId: string, hhmm: string, countsForBenefits = true) => ({
      turnId,
      customerId,
      countsForBenefits,
      basePriceCents: CORTE,
      start: at("2027-02-11", hhmm),
    });
    const turns = [turn("t1", p.holder, "10:00"), turn("t2", p.dependent, "11:00"), turn("t3", manual, "12:00"), turn("t4", p.holder, "13:00"), turn("t5", p.dependent, "14:00", false)];
    const { result, statements } = await counter.measure((d) => estimateTurns(loyaltyData(d), turns, NOW));
    expect([...result.keys()].sort()).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    expect(statements).toHaveLength(3);
    // Con muchos más turnos, las mismas 3.
    const many = Array.from({ length: 40 }, (_, i) => turn(`m${i}`, [p.holder, p.dependent, manual][i % 3]!, "10:00"));
    expect((await counter.measure((d) => estimateTurns(loyaltyData(d), many, NOW))).statements).toHaveLength(3);
  });

  it("ficha de un cliente: 3 sentencias (reglas, resumen con los descuentos otorgados y perfil)", async () => {
    const p = await account();
    const { result, statements } = await counter.measure(async (d) => {
      const data = loyaltyData(d);
      const [profile] = await data.profiles([p.holder]);
      return benefitsSnapshot(data, profile ? [profile] : [], NOW);
    });
    expect(result.people.map((x) => x.customerId)).toEqual([p.holder]);
    expect(result.people[0]?.summary.discounts).toEqual({ count: 0, cents: 0 });
    expect(statements).toHaveLength(3);
  });

  it("Ajustes: 1 sentencia por read (listAll), sin transacción ni bloqueo", async () => {
    const { result, statements } = await counter.measure((d) => createBenefitRulesStore(d).listAll());
    expect(result).toHaveLength(3);
    expect(statements).toHaveLength(1);
    expect(statements[0]).not.toMatch(/for (update|share)/i);
    // Una lectura no espera a quien tiene bloqueada la fila de ajustes (una edición de Ajustes en curso).
    await admin.query("begin");
    try {
      await admin.query("select 1 from app.schedule_settings where id = 1 for update");
      const read = await Promise.race([
        createBenefitRulesStore(db).listAll().then(() => "leyó"),
        new Promise<string>((resolve) => setTimeout(() => resolve("esperó"), 1500)),
      ]);
      expect(read).toBe("leyó");
    } finally {
      await admin.query("rollback");
    }
  });

  it("marcar Asistió: la liquidación suma 3 sentencias dentro de la transacción (reglas, perfil, resumen); un invitado, 2", async () => {
    const p = await account();
    const manual = await person({ role: "guest", by: "self" });
    const q = (customerId: string) => ({ customerId, countsForBenefits: true, basePriceCents: CORTE, start: at("2027-02-11"), now: at("2027-02-11", "10:30") });
    const mine = await counter.measure((d) => d.transaction().execute((tx) => settleAttendance(loyaltyDataFor(tx), q(p.holder))));
    expect(queriesOf(mine.statements)).toHaveLength(3);
    expect(mine.statements).toHaveLength(5); // begin, las 3 y commit
    expect(mine.statements[0]).toMatch(/^begin/i);
    expect(mine.statements.at(-1)).toMatch(/^commit/i);
    const guest = await counter.measure((d) => d.transaction().execute((tx) => settleAttendance(loyaltyDataFor(tx), q(manual))));
    expect(queriesOf(guest.statements)).toHaveLength(2);
  });

  it("el ayudante ve también begin, commit y savepoint (lo que cuesta de verdad una transacción)", async () => {
    const { statements } = await counter.measure((d) =>
      d.transaction().execute(async (tx) => {
        await createBenefitRulesStore(tx).insert(draft("every_nth", 10, 5), true, NOW); // choca: savepoint, error, rollback to savepoint
      }),
    );
    // (Las escrituras del almacén cuestan 2 sentencias más, el savepoint de `guarded`: solo las usa Ajustes, no las pantallas.)
    expect(statements.map((s) => s.split(/\s+/)[0]?.toLowerCase())).toEqual(["begin", "savepoint", "insert", "rollback", "commit"]);
    expect(queriesOf(statements)).toHaveLength(1);
  });
});
