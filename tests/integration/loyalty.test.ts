import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { correctAttendance, markAttended, markNoShow, type AppointmentsDeps } from "@/modules/appointments";
import type { Actor } from "@/modules/identity";
import { appointmentsDeps } from "@/server/appointments";
import { createDatabase, type Database } from "@/shared/db/client";
import { connect, createAuthUser, TEST_DATABASE_URL } from "./db";
import { countingDatabase, queriesOf, type Counter } from "./count-statements";
import { addVisit, restoreBenefitSeed } from "./loyalty-fixtures";

vi.mock("server-only", () => ({}));

// Spec 009, T4b: marcar y corregir con la liquidación de fidelización contra la base real, como `app_server`. Los turnos ya
// marcados se cargan por SQL (la app no deja cargar turnos en el pasado); los que se marcan se crean Reservado y se marcan con
// los casos de uso. Cada test termina comprobando que Σ del detalle = `discount_cents` y `final = base − descuento` (plan §2: no
// es un check de la base, lo prueba esta suite). Los tests que cambian precios, servicios o reglas lo dejan como estaba.
const APP_URL = TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@");
const RUN = String(Date.now()).slice(-6);
const CORTE = 1_800_000;
const COMPLETO = 2_000_000;
const CLARITOS = 7_000_000;
// Enero de 2027: el 1.º es viernes, así que los lunes son el 4, 11, 18 y 25.
const at = (day: string, hhmm = "10:00") => new Date(`${day}T${hhmm}:00-03:00`);
/** Diez minutos después del inicio del turno de las 10:00. */
const markAt = (day: string) => at(day, "10:10");
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

let admin: Client;
let counter: Counter;
let db: Database;
let colo: Actor;
const users: string[] = [];
const customers: string[] = [];

let seq = 0;
type PersonOpts = { role?: "holder" | "guest"; by?: "self" | "barber"; birthday?: [number, number] };
/** Titular con cuenta (acumula), cliente cargado por Colo (acumula) o invitado que se registró solo (no acumula, S-7). */
async function person(opts: PersonOpts = {}): Promise<string> {
  seq += 1;
  const role = opts.role ?? "holder";
  let account: string | null = null;
  if (role === "holder") {
    account = await createAuthUser(admin, { email: `cliente-009c-${RUN}-${seq}@example.com` });
    users.push(account);
  }
  const { rows } = await admin.query(
    `insert into app.customers (role, registered_by, account_user_id, full_name, phone_e164, birth_day, birth_month)
     values ($1, $2, $3, $4, $5, $6, $7) returning id`,
    [role, opts.by ?? "self", account, `Prueba 009c ${seq}`, `+54913${String(seq).padStart(2, "0")}${RUN}`, opts.birthday?.[0] ?? null, opts.birthday?.[1] ?? null],
  );
  customers.push(rows[0].id as string);
  return rows[0].id as string;
}

/** Un turno Reservado por SQL (en el pasado, como los de la 008). Devuelve su id. */
async function turno(customerId: string, day: string, hhmm = "10:00", service = "Corte"): Promise<string> {
  const { rows } = await admin.query(
    `insert into app.appointments (customer_id, service_id, period, status, price_cents, booked_at)
     select $1, id, tstzrange($2::timestamptz, $2::timestamptz + interval '30 minutes', '[)'), 'reserved', price_cents, $3
     from app.services where name = $4 returning id`,
    [customerId, at(day, hhmm), at("2026-12-01", "09:00"), service],
  );
  return rows[0].id as string;
}

/** `n` visitas Asistió anteriores a 2027, a lo sumo dos por mes (no tocan el "4.º del mes" de enero de 2027). */
async function earlier(customerId: string, n: number): Promise<void> {
  for (let i = 0; i < n; i += 1) {
    const month = String(1 + Math.floor(i / 2)).padStart(2, "0");
    await addVisit(admin, { customerId, start: at(`2026-${month}-${i % 2 ? "20" : "05"}`) });
  }
}
/** Visitas de enero de 2027 (los lunes anteriores al turno que se marca). */
async function january(customerId: string, days: string[]): Promise<void> {
  for (const d of days) await addVisit(admin, { customerId, start: at(`2027-01-${d}`) });
}

type Row = { status: string; price_cents: number; final_price_cents: number | null; discount_cents: number | null; counts_for_benefits: boolean | null; birthday_year: number | null };
const rowOf = async (id: string): Promise<Row> =>
  (await admin.query("select status, price_cents, final_price_cents, discount_cents, counts_for_benefits, birthday_year from app.appointments where id = $1", [id])).rows[0];
const detailOf = async (id: string) =>
  (await admin.query("select kind, n, percent, amount_cents from app.settlement_discounts where appointment_id = $1 order by benefit_rule_id", [id])).rows as {
    kind: string;
    n: number | null;
    percent: number;
    amount_cents: number;
  }[];

/** Σ del detalle = `discount_cents` y `final = base − descuento` en CADA turno Asistió de la prueba (plan §2, RNF-3, RNF-8). */
async function expectConsistent(): Promise<void> {
  const { rows } = await admin.query(
    `select a.id, a.status, a.price_cents, a.final_price_cents, a.discount_cents, coalesce(sum(d.amount_cents), 0)::int as detail,
            count(d.*)::int as detail_rows
     from app.appointments a left join app.settlement_discounts d on d.appointment_id = a.id
     where a.customer_id = any($1) group by a.id`,
    [customers],
  );
  for (const r of rows) {
    if (r.status === "attended") {
      expect(r.detail, `Σ del detalle del turno ${r.id}`).toBe(r.discount_cents);
      expect(r.final_price_cents, `final del turno ${r.id}`).toBe(r.price_cents - r.discount_cents);
    } else {
      expect(r.detail_rows, `un turno ${r.status} no lleva detalle (${r.id})`).toBe(0);
    }
  }
}

async function clean() {
  const mine = "(select id from app.appointments where customer_id = any($1))";
  await admin.query(`delete from app.notifications where appointment_id in ${mine} or customer_id = any($1)`, [customers]);
  await admin.query(`delete from app.appointment_events where appointment_id in ${mine}`, [customers]);
  await admin.query("delete from app.appointments where customer_id = any($1)", [customers]);
  await restoreBenefitSeed(admin);
  await admin.query(
    `update app.services set price_cents = case name when 'Corte' then 1800000 when 'Completo' then 2000000 else 7000000 end,
       counts_for_benefits = (name <> 'Claritos'), deactivated_at = null where name in ('Corte', 'Completo', 'Claritos')`,
  );
}

beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  counter = countingDatabase(APP_URL);
  db = counter.db;
  colo = { kind: "barber", userId: await createAuthUser(admin, { email: `colo-009c-${RUN}@example.com` }), demo: true };
  users.push(colo.userId);
});
afterEach(async () => {
  await expectConsistent();
  await clean();
});
afterAll(async () => {
  await clean();
  await admin.query("delete from app.customers where id = any($1)", [customers]);
  await admin.query("delete from auth.users where id = any($1)", [users]);
  await counter.destroy();
  await admin.end();
});

const deps = () => appointmentsDeps(db);
/** Marca Asistió diez minutos después del inicio real del turno. */
const attend = async (id: string, _day: string, opts: { serviceId?: string } = {}) => {
  const start = (await admin.query("select lower(period) as start from app.appointments where id = $1", [id])).rows[0].start as Date;
  const r = await markAttended(deps(), colo, id, opts, new Date(start.getTime() + 10 * 60_000));
  if (!r.ok) throw new Error(`no se pudo marcar: ${JSON.stringify(r.error)}`);
  if (r.value.status !== "attended") throw new Error("se esperaba Asistió");
  return r.value;
};
const money = (r: Row | undefined) => ({ final: r?.final_price_cents, discount: r?.discount_cents });

describe("liquidación al marcar, con la base real (casos 1 a 5)", () => {
  it("caso 1: el 4.º corte del mes (3 previas el 4, 11 y 18) paga $ 16.200, guarda el 10 % y el detalle copia los valores", async () => {
    const c = await person();
    await january(c, ["04", "11", "18"]);
    const id = await turno(c, "2027-01-25");
    const value = await attend(id, "2027-01-25");
    const [rule] = (await admin.query("select id from app.benefit_rules where kind = 'nth_in_month'")).rows;
    expect(value).toEqual({
      status: "attended",
      finalPriceCents: 1_620_000,
      serviceName: "Corte",
      discountCents: 180_000,
      discounts: [{ ruleId: String(rule.id), kind: "nth_in_month", n: 4, percent: 10, amountCents: 180_000 }],
    });
    expect(await rowOf(id)).toMatchObject({ status: "attended", price_cents: CORTE, final_price_cents: 1_620_000, discount_cents: 180_000, counts_for_benefits: true, birthday_year: null });
    expect(await detailOf(id)).toEqual([{ kind: "nth_in_month", n: 4, percent: 10, amount_cents: 180_000 }]);
  });

  it("la copia de valores: editar la regla después (10 % a 12 %) no cambia lo guardado del turno ya marcado", async () => {
    const c = await person();
    await january(c, ["04", "11", "18"]);
    const id = await turno(c, "2027-01-25");
    await attend(id, "2027-01-25");
    await admin.query("update app.benefit_rules set percent = 12 where kind = 'nth_in_month'");
    expect(await detailOf(id)).toEqual([{ kind: "nth_in_month", n: 4, percent: 10, amount_cents: 180_000 }]);
    expect(money(await rowOf(id))).toEqual({ final: 1_620_000, discount: 180_000 });
    // El estimado de un turno nuevo ya usa el 12 % (caso 19): otro cliente con tres previas.
    const d = await person();
    await january(d, ["04", "11", "18"]);
    const other = await turno(d, "2027-01-25", "11:00");
    expect(money(await rowOf(other))).toEqual({ final: null, discount: null });
    await attend(other, "2027-01-25");
    expect(money(await rowOf(other))).toEqual({ final: 1_584_000, discount: 216_000 });
  });

  it("caso 2: el 5.º corte del mes no tiene descuento del mes ($ 18.000) y la visita igual cuenta", async () => {
    const c = await person();
    await january(c, ["04", "11", "18", "20"]);
    const id = await turno(c, "2027-01-25");
    const value = await attend(id, "2027-01-25");
    expect(value).toMatchObject({ finalPriceCents: CORTE, discountCents: 0, discounts: [] });
    expect(await rowOf(id)).toMatchObject({ final_price_cents: CORTE, discount_cents: 0, counts_for_benefits: true, birthday_year: null });
    expect(await detailOf(id)).toEqual([]);
  });

  it("caso 3: con 9 visitas previas la décima paga $ 15.300 (15 %); la 11.ª no; la 20.ª vuelve a tener 15 %", async () => {
    const c = await person();
    await earlier(c, 9);
    const tenth = await turno(c, "2027-01-04");
    expect(await attend(tenth, "2027-01-04")).toMatchObject({ finalPriceCents: 1_530_000, discountCents: 270_000 });
    expect(await detailOf(tenth)).toEqual([{ kind: "every_nth", n: 10, percent: 15, amount_cents: 270_000 }]);
    const eleventh = await turno(c, "2027-01-11");
    expect(await attend(eleventh, "2027-01-11")).toMatchObject({ finalPriceCents: CORTE, discountCents: 0 });

    const d = await person();
    await earlier(d, 19);
    const twentieth = await turno(d, "2027-01-04", "11:00");
    expect(await attend(twentieth, "2027-01-04")).toMatchObject({ finalPriceCents: 1_530_000, discountCents: 270_000 });
  });

  it("caso 4: el 4.º del mes que además es el corte n.º 10 junta 10 % + 15 % = 25 % ($ 13.500), con dos filas de detalle", async () => {
    const c = await person();
    await earlier(c, 6);
    await january(c, ["04", "11", "18"]);
    const id = await turno(c, "2027-01-25");
    const value = await attend(id, "2027-01-25");
    expect(value).toMatchObject({ finalPriceCents: 1_350_000, discountCents: 450_000 });
    expect(value.discounts.map((d) => [d.kind, d.percent, d.amountCents])).toEqual([
      ["nth_in_month", 10, 180_000],
      ["every_nth", 15, 270_000],
    ]);
    expect(await detailOf(id)).toEqual([
      { kind: "nth_in_month", n: 4, percent: 10, amount_cents: 180_000 },
      { kind: "every_nth", n: 10, percent: 15, amount_cents: 270_000 },
    ]);
  });

  it("caso 5: los tres a la vez en un Completo (10 + 15 + 15 = 40 %) pagan $ 12.000 y el año del cumpleaños queda gastado", async () => {
    const c = await person({ birthday: [25, 1] });
    await earlier(c, 6);
    await january(c, ["04", "11", "18"]);
    const id = await turno(c, "2027-01-25", "10:00", "Completo");
    const value = await attend(id, "2027-01-25");
    expect(value).toMatchObject({ serviceName: "Completo", finalPriceCents: 1_200_000, discountCents: 800_000 });
    expect(await rowOf(id)).toMatchObject({ price_cents: COMPLETO, final_price_cents: 1_200_000, discount_cents: 800_000, counts_for_benefits: true, birthday_year: 2027 });
    expect((await detailOf(id)).map((d) => [d.kind, d.amount_cents])).toEqual([
      ["nth_in_month", 200_000],
      ["every_nth", 300_000],
      ["birthday", 300_000],
    ]);
  });

  it("el aviso 'próximo corte' sale en la misma transacción: la 3.ª visita de enero avisa al titular con una sola fila por turno", async () => {
    const c = await person();
    await january(c, ["04", "11"]);
    const id = await turno(c, "2027-01-18");
    const value = await attend(id, "2027-01-18");
    expect(value.discountCents).toBe(0);
    const notices = await admin.query("select kind, appointment_id, customer_id from app.notifications where appointment_id = $1", [id]);
    expect(notices.rows).toEqual([{ kind: "benefit_next_cut", appointment_id: id, customer_id: c }]);
    // Corregir a Faltó y volver a Asistió no repite el aviso (la clave es del turno).
    await correctAttendance(deps(), colo, id, "no_show", {}, at("2027-01-18", "11:00"));
    await correctAttendance(deps(), colo, id, "attended", {}, at("2027-01-18", "11:05"));
    const again = await admin.query("select kind from app.notifications where appointment_id = $1 and kind = 'benefit_next_cut'", [id]);
    expect(again.rowCount).toBe(1);
  });
});

describe("el `settle` del servidor (mapeo Precios → Turnos)", () => {
  it("Precios devuelve baseCents/finalCents y Turnos los recibe como basePriceCents/finalPriceCents, sin tocar la base (solo lee)", async () => {
    const c = await person();
    await january(c, ["04", "11", "18"]);
    const settlement = await appointmentsDeps(db).transaction((tx) =>
      tx.settle({ customerId: c, countsForBenefits: true, basePriceCents: CORTE, start: at("2027-01-25"), now: markAt("2027-01-25") }),
    );
    expect(settlement).toMatchObject({
      basePriceCents: CORTE,
      discountCents: 180_000,
      finalPriceCents: 1_620_000,
      countsForBenefits: true,
      birthdayYear: null,
      nextCut: [],
    });
    expect(settlement.discounts.map((d) => [d.kind, d.n, d.percent, d.amountCents])).toEqual([["nth_in_month", 4, 10, 180_000]]);
    expect("baseCents" in settlement || "finalCents" in settlement).toBe(false);
  });
});

describe("quién acumula y qué servicios suman (casos 9, 23 y 24)", () => {
  it("caso 9: Claritos no suma, no descuenta y no mueve las barras; Corte → Claritos en el sillón se liquida como Claritos", async () => {
    const c = await person();
    await january(c, ["04", "11", "18"]);
    const claritos = await turno(c, "2027-01-25", "10:00", "Claritos");
    expect(await attend(claritos, "2027-01-25")).toMatchObject({ serviceName: "Claritos", finalPriceCents: CLARITOS, discountCents: 0 });
    expect(await rowOf(claritos)).toMatchObject({ price_cents: CLARITOS, final_price_cents: CLARITOS, discount_cents: 0, counts_for_benefits: false });

    const corte = await turno(c, "2027-01-25", "12:00", "Corte");
    const claritosId = String((await admin.query("select id from app.services where name = 'Claritos'")).rows[0].id);
    expect(await attend(corte, "2027-01-25", { serviceId: claritosId })).toMatchObject({ serviceName: "Claritos", finalPriceCents: CLARITOS, discountCents: 0 });
    expect(await rowOf(corte)).toMatchObject({ price_cents: CLARITOS, final_price_cents: CLARITOS, discount_cents: 0, counts_for_benefits: false });
    // Las dos no sumaron: la siguiente Corte sigue siendo la 4.º del mes (10 %).
    const next = await turno(c, "2027-01-25", "14:00");
    expect(await attend(next, "2027-01-25")).toMatchObject({ finalPriceCents: 1_620_000, discountCents: 180_000 });
  });

  it("caso 9: Claritos → Corte en el sillón se liquida como Corte con el precio de hoy, sí cuenta y es la 4.ª (10 %)", async () => {
    const c = await person();
    await january(c, ["04", "11", "18"]);
    const id = await turno(c, "2027-01-25", "10:00", "Claritos");
    const corteId = String((await admin.query("select id from app.services where name = 'Corte'")).rows[0].id);
    expect(await attend(id, "2027-01-25", { serviceId: corteId })).toMatchObject({ serviceName: "Corte", finalPriceCents: 1_620_000, discountCents: 180_000 });
    expect(await rowOf(id)).toMatchObject({ price_cents: CORTE, final_price_cents: 1_620_000, discount_cents: 180_000, counts_for_benefits: true });
  });

  it("caso 23: el invitado que se registró solo no acumula (Corte a $ 18.000, la visita no cuenta); caso 24: el cargado por Colo sí", async () => {
    const guest = await person({ role: "guest", by: "self" });
    const manual = await person({ role: "guest", by: "barber" });
    for (const c of [guest, manual]) await earlier(c, 9);
    // Las visitas anteriores del invitado se cargan como no contadas (así las dejaría la liquidación).
    await admin.query("update app.appointments set counts_for_benefits = false, discount_cents = 0 where customer_id = $1", [guest]);
    const g = await turno(guest, "2027-01-04");
    const m = await turno(manual, "2027-01-04", "11:00");
    expect(await attend(g, "2027-01-04")).toMatchObject({ finalPriceCents: CORTE, discountCents: 0 });
    expect(await rowOf(g)).toMatchObject({ counts_for_benefits: false, discount_cents: 0 });
    expect(await attend(m, "2027-01-04")).toMatchObject({ finalPriceCents: 1_530_000, discountCents: 270_000 });
    expect(await rowOf(m)).toMatchObject({ counts_for_benefits: true, discount_cents: 270_000 });
  });

  it("sin beneficios activos (caso 28) el precio final es el base y la visita cuenta igual", async () => {
    await admin.query("update app.benefit_rules set deactivated_at = now()");
    const c = await person();
    await january(c, ["04", "11", "18"]);
    const id = await turno(c, "2027-01-25");
    expect(await attend(id, "2027-01-25")).toMatchObject({ finalPriceCents: CORTE, discountCents: 0, discounts: [] });
    expect(await rowOf(id)).toMatchObject({ counts_for_benefits: true, discount_cents: 0 });
    // Al reencender (la semilla vuelve en `clean`), un turno nuevo sí tiene su descuento.
  });
});

describe("precio y servicio del momento (casos 25 y 34)", () => {
  it("caso 25: un cambio de precio después de reservar no se nota (precio de la reserva); en el sillón cuenta el precio de hoy del servicio nuevo", async () => {
    const c = await person();
    const id = await turno(c, "2027-01-04");
    const other = await turno(c, "2027-01-11");
    await admin.query("update app.services set price_cents = 2100000 where name = 'Corte'");
    await admin.query("update app.services set price_cents = 2500000 where name = 'Completo'");
    expect(await attend(id, "2027-01-04")).toMatchObject({ finalPriceCents: CORTE, discountCents: 0 });
    expect(await rowOf(id)).toMatchObject({ price_cents: CORTE, final_price_cents: CORTE });
    const completoId = String((await admin.query("select id from app.services where name = 'Completo'")).rows[0].id);
    expect(await attend(other, "2027-01-11", { serviceId: completoId })).toMatchObject({ serviceName: "Completo", finalPriceCents: 2_500_000, discountCents: 0 });
    expect(await rowOf(other)).toMatchObject({ price_cents: 2_500_000, final_price_cents: 2_500_000, discount_cents: 0 });
  });

  it("caso 34: un servicio desactivado después de reservar se liquida con ese servicio y la opción 'suma' de ese momento", async () => {
    const c = await person();
    await january(c, ["04", "11", "18"]);
    const id = await turno(c, "2027-01-25", "10:00", "Completo");
    await admin.query("update app.services set deactivated_at = now() where name = 'Completo'");
    expect(await attend(id, "2027-01-25")).toMatchObject({ serviceName: "Completo", finalPriceCents: 1_800_000, discountCents: 200_000 });
    expect(await rowOf(id)).toMatchObject({ price_cents: COMPLETO, final_price_cents: 1_800_000, counts_for_benefits: true });

    // Si ahora el servicio no suma, el turno siguiente de ese servicio no cuenta ni descuenta.
    const d = await person();
    await january(d, ["04", "11", "18"]);
    await admin.query("update app.services set counts_for_benefits = false where name = 'Completo'");
    const second = await turno(d, "2027-01-25", "11:00", "Completo");
    expect(await attend(second, "2027-01-25")).toMatchObject({ finalPriceCents: COMPLETO, discountCents: 0 });
    expect(await rowOf(second)).toMatchObject({ counts_for_benefits: false });
  });
});

describe("cumpleaños, una vez por año (casos 16 y 17, R-3)", () => {
  it("caso 16: de dos turnos en la ventana solo el primero marcado recibe el 15 %; corregirlo a Faltó libera el año para el siguiente y el otro no cambia", async () => {
    const c = await person({ birthday: [25, 1] });
    const first = await turno(c, "2027-01-24");
    const second = await turno(c, "2027-01-25");
    const third = await turno(c, "2027-01-26");
    expect(await attend(first, "2027-01-24")).toMatchObject({ discountCents: 270_000, finalPriceCents: 1_530_000 });
    expect(await rowOf(first)).toMatchObject({ birthday_year: 2027, discount_cents: 270_000 });
    expect(await attend(second, "2027-01-25")).toMatchObject({ discountCents: 0, finalPriceCents: CORTE });
    expect(await rowOf(second)).toMatchObject({ birthday_year: null, discount_cents: 0 });

    // Corregir el primero a Faltó: borra el detalle y libera el año (RF-20).
    expect(await correctAttendance(deps(), colo, first, "no_show", {}, at("2027-01-26", "09:00"))).toMatchObject({ ok: true });
    expect(await rowOf(first)).toEqual({ status: "no_show", price_cents: CORTE, final_price_cents: null, discount_cents: null, counts_for_benefits: null, birthday_year: null });
    expect(await detailOf(first)).toEqual([]);
    // El otro, ya liquidado, no se recalcula (RF-22); uno que se marque después sí recibe el descuento.
    expect(money(await rowOf(second))).toEqual({ final: CORTE, discount: 0 });
    expect(await attend(third, "2027-01-26")).toMatchObject({ discountCents: 270_000 });
    expect(await rowOf(third)).toMatchObject({ birthday_year: 2027 });
  });

  it("R-3: dos marcas a la vez con el cumpleaños sin usar: la segunda falla limpio (23505) y al reintentar el año ya figura usado", async () => {
    const c = await person({ birthday: [25, 1] });
    const a = await turno(c, "2027-01-24");
    const b = await turno(c, "2027-01-25");
    // Las dos calculan antes de que cualquiera guarde (cada una ve el año sin usar): una barrera entre `settle` y `setMark`.
    let arrived = 0;
    let release!: () => void;
    const both = new Promise<void>((resolve) => (release = resolve));
    const gated = (base: AppointmentsDeps): AppointmentsDeps => ({
      ...base,
      transaction: (fn) =>
        base.transaction((tx) =>
          fn({
            ...tx,
            settle: async (q) => {
              const s = await tx.settle(q);
              arrived += 1;
              if (arrived === 2) release();
              await both;
              return s;
            },
          }),
        ),
    });
    const other = createDatabase(APP_URL);
    try {
      const results = await Promise.allSettled([
        markAttended(gated(appointmentsDeps(db)), colo, a, {}, markAt("2027-01-24")),
        markAttended(gated(appointmentsDeps(other)), colo, b, {}, markAt("2027-01-25")),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect((failed.reason as { code?: string }).code).toBe("23505");
      const [winner, loser] = results[0]!.status === "fulfilled" ? [a, b] : [b, a];
      expect(await rowOf(winner)).toMatchObject({ status: "attended", birthday_year: 2027, discount_cents: 270_000 });
      // El que falló quedó como estaba (la transacción volvió atrás: sin marca, sin evento, sin detalle).
      expect(await rowOf(loser)).toMatchObject({ status: "reserved", final_price_cents: null, discount_cents: null, birthday_year: null });
      expect(await detailOf(loser)).toEqual([]);
      const events = await admin.query("select 1 from app.appointment_events where appointment_id = $1", [loser]);
      expect(events.rowCount).toBe(0);
      // Al reintentar, el año figura usado: sale sin descuento de cumpleaños.
      const retry = await markAttended(deps(), colo, loser, {}, markAt("2027-01-25"));
      expect(retry).toMatchObject({ ok: true, value: { discountCents: 0, finalPriceCents: CORTE } });
      expect(await rowOf(loser)).toMatchObject({ status: "attended", birthday_year: null, discount_cents: 0 });
    } finally {
      await other.destroy();
    }
  });

  it("caso 17: sin cumpleaños cargado no hay descuento; si lo carga antes de marcar sale; lo ya marcado no se recalcula", async () => {
    const c = await person();
    const early = await turno(c, "2027-01-24");
    const late = await turno(c, "2027-01-25");
    expect(await attend(early, "2027-01-24")).toMatchObject({ discountCents: 0 });
    await admin.query("update app.customers set birth_day = 25, birth_month = 1 where id = $1", [c]);
    expect(await attend(late, "2027-01-25")).toMatchObject({ discountCents: 270_000, finalPriceCents: 1_530_000 });
    expect(await rowOf(late)).toMatchObject({ birthday_year: 2027 });
    expect(money(await rowOf(early))).toEqual({ final: CORTE, discount: 0 });
  });
});

describe("correcciones (casos 10 y 11)", () => {
  it("caso 10: corregir el 4.º corte a Faltó borra liquidación y detalle; volver a Asistió tiene otra vez el 10 %", async () => {
    const c = await person();
    await january(c, ["04", "11", "18"]);
    const id = await turno(c, "2027-01-25");
    await attend(id, "2027-01-25");
    expect(await detailOf(id)).toHaveLength(1);
    expect(await correctAttendance(deps(), colo, id, "no_show", {}, at("2027-01-25", "11:00"))).toMatchObject({ ok: true, value: { status: "no_show" } });
    expect(await rowOf(id)).toMatchObject({ status: "no_show", final_price_cents: null, discount_cents: null, counts_for_benefits: null, birthday_year: null });
    expect(await detailOf(id)).toEqual([]);
    const back = await correctAttendance(deps(), colo, id, "attended", {}, at("2027-01-25", "11:05"));
    expect(back).toMatchObject({ ok: true, value: { status: "attended", finalPriceCents: 1_620_000, discountCents: 180_000 } });
    expect(await detailOf(id)).toEqual([{ kind: "nth_in_month", n: 4, percent: 10, amount_cents: 180_000 }]);
  });

  it("caso 11: corregir a Faltó la 3.ª visita después de marcar la 4.ª con 10 % no toca a la 4.ª (RF-22)", async () => {
    const c = await person();
    await january(c, ["04", "11"]);
    const third = await turno(c, "2027-01-18");
    const fourth = await turno(c, "2027-01-25");
    await attend(third, "2027-01-18");
    await attend(fourth, "2027-01-25");
    expect(money(await rowOf(fourth))).toEqual({ final: 1_620_000, discount: 180_000 });
    await correctAttendance(deps(), colo, third, "no_show", {}, at("2027-01-25", "12:00"));
    expect(money(await rowOf(fourth))).toEqual({ final: 1_620_000, discount: 180_000 });
    expect(await detailOf(fourth)).toHaveLength(1);
  });

  it("Faltó → Asistió de una visita vieja se liquida con las visitas previas a ese turno y no con las posteriores (caso 38)", async () => {
    const c = await person();
    await january(c, ["04"]);
    const old = await turno(c, "2027-01-11");
    await markNoShow(deps(), colo, old, markAt("2027-01-11"));
    // Dos visitas posteriores ya marcadas, el mismo día (la corrección entra en las 48 h de la primera marca).
    for (const hhmm of ["12:00", "14:00"]) await addVisit(admin, { customerId: c, start: at("2027-01-11", hhmm) });
    const back = await correctAttendance(deps(), colo, old, "attended", {}, at("2027-01-11", "18:00"));
    expect(back).toMatchObject({ ok: true, value: { status: "attended", discountCents: 0, finalPriceCents: CORTE } });
    // Ya hay visitas posteriores: no hay aviso de "próximo corte" para ese turno.
    const notices = await admin.query("select 1 from app.notifications where appointment_id = $1 and kind = 'benefit_next_cut'", [old]);
    expect(notices.rowCount).toBe(0);
  });
});

describe("RF-4: marcar espera a una edición de Ajustes en curso", () => {
  it("con la fila de ajustes bloqueada (for update) marcar espera; al soltarla, sigue y guarda", async () => {
    const c = await person();
    const id = await turno(c, "2027-01-25");
    await admin.query("begin");
    await admin.query("select 1 from app.schedule_settings where id = 1 for update");
    let settled = false;
    const pending = markAttended(deps(), colo, id, {}, markAt("2027-01-25")).then((r) => {
      settled = true;
      return r;
    });
    try {
      await wait(600);
      expect(settled).toBe(false);
      expect((await rowOf(id)).status).toBe("reserved");
    } finally {
      await admin.query("rollback");
    }
    expect((await pending).ok).toBe(true);
    expect((await rowOf(id)).status).toBe("attended");
  });
});

describe("presupuesto de sentencias al marcar (plan §5; las mide el ayudante de T3b)", () => {
  const measured = (fn: (d: AppointmentsDeps) => Promise<unknown>) => counter.measure((d) => fn(appointmentsDeps(d)));

  it("Asistió sin descuento (persona que acumula): 10 sentencias, con el orden begin → bloqueo de ajustes → turno … → commit", async () => {
    const c = await person();
    const id = await turno(c, "2027-01-04");
    const { statements } = await measured((d) => markAttended(d, colo, id, {}, markAt("2027-01-04")));
    expect(statements[0]).toMatch(/^begin/i);
    expect(statements[1]).toMatch(/schedule_settings[\s\S]*for share/i);
    expect(statements[2]).toMatch(/for update/i); // el turno
    expect(statements.at(-1)).toMatch(/^commit/i);
    expect(statements).toHaveLength(10);
    expect(queriesOf(statements)).toHaveLength(8);
  });

  it("Asistió con descuento: 11 sentencias (suma el insert del detalle)", async () => {
    const c = await person();
    await earlier(c, 9);
    const id = await turno(c, "2027-01-04");
    const { statements } = await measured((d) => markAttended(d, colo, id, {}, markAt("2027-01-04")));
    expect(statements.filter((s) => /insert into "app"\."settlement_discounts"/i.test(s))).toHaveLength(1);
    expect(statements).toHaveLength(11);
  });

  it("Asistió que avisa el próximo corte (3.ª visita del mes): 15 (el aviso suma 5: savepoint, destinatario, suscripciones, insert y release)", async () => {
    const c = await person();
    await january(c, ["04", "11"]);
    const id = await turno(c, "2027-01-18");
    const { statements } = await measured((d) => markAttended(d, colo, id, {}, markAt("2027-01-18")));
    expect(statements).toHaveLength(15);
    expect(statements.filter((s) => /insert into "app"\."notifications"/i.test(s))).toHaveLength(1);
  });

  it("Faltó: 12 (la liquidación no pide nada; lo que cuesta es el aviso de la falta y el borrado del detalle va en el update)", async () => {
    const c = await person();
    const id = await turno(c, "2027-01-04");
    const { statements } = await measured((d) => markNoShow(d, colo, id, markAt("2027-01-04")));
    expect(statements).toHaveLength(12);
    expect(statements.some((s) => /benefit_rules/.test(s))).toBe(false);
  });

  it("Asistió de un invitado que no acumula: 9 (no pide el resumen de visitas)", async () => {
    const g = await person({ role: "guest", by: "self" });
    const id = await turno(g, "2027-01-04");
    const { statements } = await measured((d) => markAttended(d, colo, id, {}, markAt("2027-01-04")));
    expect(statements).toHaveLength(9);
  });

  it("corregir a Faltó una visita con descuento: el borrado del detalle va en el mismo update (no suma sentencias propias)", async () => {
    const c = await person();
    await earlier(c, 9);
    const id = await turno(c, "2027-01-04");
    await attend(id, "2027-01-04");
    const { statements } = await measured((d) => correctAttendance(d, colo, id, "no_show", {}, at("2027-01-04", "11:00")));
    expect(statements.filter((s) => /delete from "app"\."settlement_discounts"|delete from app\.settlement_discounts/i.test(s)).length).toBe(1);
    expect(statements.filter((s) => /^(with .*)?update "app"\."appointments"/i.test(s))).toHaveLength(1);
    // Un Faltó no pide reglas, perfil ni resumen: nada de fidelización.
    expect(statements.some((s) => /benefit_rules/.test(s))).toBe(false);
  });
});
