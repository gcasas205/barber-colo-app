import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createConductStore } from "@/modules/conduct/infrastructure/conduct-store";
import { createCustomersTx } from "@/modules/customers/infrastructure/customers-store";
import { forgetCustomer } from "@/modules/notifications";
import { createNotificationsStore } from "@/modules/notifications/infrastructure/notifications-store";
import { birthdayDeps, runBirthdayStep } from "@/server/birthday";
import { notifierFor } from "@/server/notifications";
import type { Database } from "@/shared/db/client";
import { connect, createAuthUser, TEST_DATABASE_URL } from "./db";
import { countingDatabase, queriesOf, type Counter } from "./count-statements";
import { addVisit, restoreBenefitSeed } from "./loyalty-fixtures";

vi.mock("server-only", () => ({}));

// Spec 009, T8 (RF-35 a RF-38, RNF-5): el aviso de cumpleaños y su paso del reloj contra la base, como `app_server`.
const APP_URL = TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@");
const RUN = String(Date.now()).slice(-6);
/** Las 10:00 del miércoles 10/3/2027 (hora de Buenos Aires). Un cumpleaños del 12/3 con 3 días de margen vale del 9 al 15/3. */
const at = (day: string, hhmm = "10:00") => new Date(`${day}T${hhmm}:00-03:00`);
const TEN = at("2027-03-10");

let admin: Client;
let counter: Counter;
let db: Database;
const users: string[] = [];
const customers: string[] = [];

let seq = 0;
async function holder(birthday: [number, number] | null, name = "Titular"): Promise<{ id: string; userId: string }> {
  seq += 1;
  const userId = await createAuthUser(admin, { email: `cumple-009t8-${RUN}-${seq}@example.com` });
  users.push(userId);
  const { rows } = await admin.query(
    `insert into app.customers (role, account_user_id, full_name, phone_e164, birth_day, birth_month)
     values ('holder', $1, $2, $3, $4, $5) returning id`,
    [userId, `${name} ${RUN}${seq}`, `+54912${String(seq).padStart(2, "0")}${RUN}`, birthday?.[0] ?? null, birthday?.[1] ?? null],
  );
  customers.push(rows[0].id as string);
  return { id: rows[0].id as string, userId };
}
async function dependent(userId: string, birthday: [number, number] | null, name = "Hijo"): Promise<string> {
  seq += 1;
  const { rows } = await admin.query(
    `insert into app.customers (role, account_user_id, full_name, birth_day, birth_month) values ('dependent', $1, $2, $3, $4) returning id`,
    [userId, `${name} ${RUN}${seq}`, birthday?.[0] ?? null, birthday?.[1] ?? null],
  );
  customers.push(rows[0].id as string);
  return rows[0].id as string;
}
const block = (id: string) => admin.query("insert into app.customer_blocks (customer_id) values ($1)", [id]);
const unblock = (id: string) => admin.query("update app.customer_blocks set unblocked_at = now() where customer_id = $1 and unblocked_at is null", [id]);
const noticesOf = async (ids: string[]) =>
  (
    await admin.query(
      `select n.customer_id, n.recipient_user_id, n.kind, n.title, n.body, n.url, n.dedupe_key, n.appointment_id, n.expires_at, n.push_status
       from app.notifications n where n.customer_id = any($1) and n.kind = 'birthday_week' order by n.customer_id`,
      [ids],
    )
  ).rows;
const noticeCount = async (ids: string[]) => (await noticesOf(ids)).length;
const clearRuns = () => admin.query("delete from app.scheduled_runs where job = 'birthday_week'");

beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  counter = countingDatabase(APP_URL);
  db = counter.db;
  await clearRuns();
});
afterEach(async () => {
  await restoreBenefitSeed(admin);
  await clearRuns();
});
afterAll(async () => {
  await admin.query("delete from app.notifications where customer_id = any($1)", [customers]);
  await admin.query("delete from app.appointments where customer_id = any($1)", [customers]);
  await admin.query("delete from app.customer_blocks where customer_id = any($1)", [customers]);
  await admin.query("delete from app.customers where id = any($1)", [customers]);
  await admin.query("delete from auth.users where id = any($1)", [users]);
  await clearRuns();
  await restoreBenefitSeed(admin);
  await counter.destroy();
  await admin.end();
});

describe("blockStates (Conducta): una consulta para todos, la misma forma que blockState", () => {
  it("propio, del titular y ninguno; un id que no es UUID o que no existe es 'sin bloqueo'; una sola sentencia", async () => {
    const a = await holder(null, "Bloqueada propia");
    const b = await holder(null, "Titular bloqueado");
    const bChild = await dependent(b.userId, null, "Hijo del bloqueado");
    const c = await holder(null, "Libre");
    const cChild = await dependent(c.userId, null, "Hija bloqueada");
    await block(a.id);
    await block(b.id);
    await block(cChild);
    const ids = [a.id, b.id, bChild, c.id, cChild, "no-es-uuid", "00000000-0000-4000-8000-000000000000"];
    const { result, statements } = await counter.measure((d) => createConductStore(d).blockStates(ids));
    expect(queriesOf(statements)).toHaveLength(1);
    expect(statements.filter((s) => /customer_blocks/.test(s))).toHaveLength(1);
    expect(Object.fromEntries(result)).toEqual({
      [a.id]: { blocked: true, holderBlocked: false },
      [b.id]: { blocked: true, holderBlocked: false },
      [bChild]: { blocked: false, holderBlocked: true },
      [c.id]: { blocked: false, holderBlocked: false },
      // La persona a cargo bloqueada: el titular no (el bloqueo de un hijo no alcanza al titular, P-16).
      [cChild]: { blocked: true, holderBlocked: false },
      "no-es-uuid": { blocked: false, holderBlocked: false },
      "00000000-0000-4000-8000-000000000000": { blocked: false, holderBlocked: false },
    });
    // La misma respuesta que `blockState` persona por persona (una regla, no dos).
    const store = createConductStore(db);
    for (const id of [a.id, bChild, c.id, cChild]) expect(result.get(id)).toEqual(await store.blockState(id));
  });

  it("sin ids no toca la base; un bloqueo levantado ya no cuenta", async () => {
    const a = await holder(null, "Levantado");
    await block(a.id);
    await unblock(a.id);
    const { result, statements } = await counter.measure(async (d) => [await createConductStore(d).blockStates([]), await createConductStore(d).blockStates([a.id])] as const);
    expect(result[0].size).toBe(0);
    expect(queriesOf(statements)).toHaveLength(1);
    expect(result[1].get(a.id)).toEqual({ blocked: false, holderBlocked: false });
  });
});

describe("birthdayCandidates (Clientes) contra la base", () => {
  it("trae a titulares y personas a cargo con su cumpleaños en los pares pedidos, y solo a ellos; una sola sentencia", async () => {
    const h = await holder([5, 6], "Candidata");
    const kid = await dependent(h.userId, [6, 6], "Hijo candidato");
    const wrongDay = await holder([7, 6], "Otro día");
    const none = await holder(null, "Sin fecha");
    const gone = await dependent(h.userId, null, "De baja");
    // Un cliente cargado por Colo: la app no le deja cargar cumpleaños, pero la base sí lo admitiría (SQL a mano): no es candidato (RF-37).
    seq += 1;
    const byColo = (
      await admin.query(
        `insert into app.customers (role, registered_by, full_name, phone_e164, birth_day, birth_month) values ('guest', 'barber', $1, $2, 5, 6) returning id`,
        [`Cargado por Colo ${RUN}${seq}`, `+54913${String(seq).padStart(2, "0")}${RUN}`],
      )
    ).rows[0].id as string;
    customers.push(byColo);
    const { result, statements } = await counter.measure((d) => createCustomersTx(d).birthdayCandidates([{ day: 5, month: 6 }, { day: 6, month: 6 }]));
    expect(queriesOf(statements)).toHaveLength(1);
    const mine = result.filter((c) => [h.id, kid, wrongDay.id, none.id, gone, byColo].includes(c.customerId));
    expect(mine.map((c) => c.customerId).sort()).toEqual([h.id, kid].sort());
    expect(mine.find((c) => c.customerId === kid)).toMatchObject({ fullName: expect.stringContaining("Hijo candidato"), birthday: { day: 6, month: 6 } });
    // Sin fechas no hay nada que buscar: ni siquiera pregunta a la base.
    const empty = await counter.measure((d) => createCustomersTx(d).birthdayCandidates([]));
    expect(empty.result).toEqual([]);
    expect(empty.statements).toEqual([]);
  });

  it("una persona vinculada a otra o dada de baja no es candidata aunque conserve la fecha (SQL a mano)", async () => {
    const h = await holder([8, 7], "Vinculada");
    const gone = await holder([8, 7], "De baja con fecha");
    const ok = await holder([8, 7], "Sigue");
    await admin.query("update app.customers set linked_to = $2 where id = $1", [h.id, ok.id]);
    await admin.query("update app.customers set anonymized_at = now() where id = $1", [gone.id]);
    const found = (await createCustomersTx(db).birthdayCandidates([{ day: 8, month: 7 }])).map((c) => c.customerId);
    expect(found).toContain(ok.id);
    expect(found).not.toContain(h.id);
    expect(found).not.toContain(gone.id);
  });
});

describe("paso del reloj de cumpleaños con la base (RF-35 a RF-38)", () => {
  it("a las 09:59 no toca la base (cero sentencias)", async () => {
    const { result, statements } = await counter.measure(() => runBirthdayStep(at("2027-03-10", "09:59"), () => birthdayDeps(db)));
    expect(result).toEqual({ sent: 0 });
    expect(statements).toEqual([]);
  });

  describe("a las 10:00", () => {
    let a: { id: string; userId: string };
    let aKid: string;
    let b: { id: string; userId: string };
    let bKid: string;
    let c: { id: string; userId: string };
    let cKid: string;
    let used: { id: string; userId: string };
    let outside: string;
    let noBirthday: string;
    let everyone: string[];

    beforeAll(async () => {
      a = await holder([12, 3], "Ana");
      aKid = await dependent(a.userId, [11, 3], "Tomás");
      b = await holder([12, 3], "Beto bloqueado");
      bKid = await dependent(b.userId, [12, 3], "Hijo de Beto");
      c = await holder([10, 3], "Carla");
      cKid = await dependent(c.userId, [9, 3], "Hija bloqueada");
      used = await holder([12, 3], "Uso ya el descuento");
      outside = (await holder([20, 3], "Cumple lejos")).id;
      noBirthday = (await holder(null, "Sin cumpleaños")).id;
      everyone = [a.id, aKid, b.id, bKid, c.id, cKid, used.id, outside, noBirthday];
      // Ya usó el descuento de este cumpleaños (turno del 9/3/2027 con el año 2027).
      await addVisit(admin, { customerId: used.id, start: at("2027-03-09"), birthdayYear: 2027, discountCents: 2700 });
    });

    // Cada prueba arranca igual: sin avisos ni reclamos, con Beto y la hija de Carla bloqueados.
    beforeEach(async () => {
      await admin.query("delete from app.notifications where customer_id = any($1)", [everyone]);
      await admin.query("delete from app.customer_blocks where customer_id = any($1)", [[b.id, cKid]]);
      await block(b.id);
      await block(cKid);
      await clearRuns();
    });

    it("avisa a quien tiene el cumpleaños en la ventana y no está bloqueado ni usó el descuento; el hijo avisa al titular nombrándolo", async () => {
      const { result, statements } = await counter.measure(() => runBirthdayStep(TEN, () => birthdayDeps(db)));
      expect(result).toEqual({ sent: 3 });
      const rows = await noticesOf(everyone);
      expect(rows.map((r) => r.customer_id).sort()).toEqual([a.id, aKid, c.id].sort());
      // Cada ventana termina 3 días después del cumpleaños: Ana (12/3) el lunes 15, su hijo (11/3) el domingo 14 y Carla (10/3) el sábado 13.
      const lastDay: Record<string, { expires: string; text: string }> = {
        [a.id]: { expires: "2027-03-16", text: "lunes 15" },
        [aKid]: { expires: "2027-03-15", text: "domingo 14" },
        [c.id]: { expires: "2027-03-14", text: "sábado 13" },
      };
      for (const r of rows) {
        expect(r).toMatchObject({ kind: "birthday_week", url: "/reservar", appointment_id: null, push_status: "skipped" });
        expect(r.dedupe_key).toBe(`birthday:${r.customer_id}:2027:${r.recipient_user_id}`);
        const last = lastDay[r.customer_id]!;
        // RF-35: vence a las 00:00 del día siguiente al último día; el texto sale del último día, nunca del vencimiento.
        expect(new Date(r.expires_at)).toEqual(at(last.expires, "00:00"));
        expect(r.body).toContain(`15 % de descuento hasta el ${last.text}`);
      }
      const byCustomer = Object.fromEntries(rows.map((r) => [r.customer_id, r]));
      // Todos llegan a la cuenta del titular; el de la persona a cargo la nombra (RF-35, P-16).
      expect(byCustomer[aKid]).toMatchObject({ recipient_user_id: a.userId });
      expect(byCustomer[aKid].title).toMatch(/^El cumpleaños de Tomás tiene descuento$/);
      expect(byCustomer[aKid].body).toMatch(/^El corte de Tomás tiene 15 % de descuento hasta el domingo 14\./);
      expect(byCustomer[a.id]).toMatchObject({ recipient_user_id: a.userId, title: "Tu cumpleaños tiene descuento" });
      // El 10/3 es el cumpleaños de Carla y el 9/3 el de su hija bloqueada: la hija no recibe, Carla sí.
      expect(byCustomer[c.id]).toBeDefined();

      // RNF-5 / plan §4.4: UNA consulta de bloqueos, UNA de candidatos y UNA de visitas para todos (no una por persona).
      expect(statements.filter((s) => /customer_blocks/.test(s))).toHaveLength(1);
      expect(statements.filter((s) => /birth_month/.test(s))).toHaveLength(1);
      expect(statements.filter((s) => /unnest/.test(s))).toHaveLength(1);
      expect(statements.filter((s) => /scheduled_runs/.test(s))).toHaveLength(1);
      expect(statements.filter((s) => /benefit_rules/.test(s))).toHaveLength(1);
      // El reclamo es el de este trabajo y este día (no el de otro aviso de día fijo).
      expect((await admin.query("select job, day::text from app.scheduled_runs where day = '2027-03-10' and job = 'birthday_week'")).rows).toEqual([{ job: "birthday_week", day: "2027-03-10" }]);
    });

    it("RF-35: dos corridas el mismo día dejan un solo aviso por persona, y la segunda cuesta una sola sentencia (el reclamo)", async () => {
      await runBirthdayStep(TEN, () => birthdayDeps(db));
      const before = await noticeCount(everyone);
      expect(before).toBe(3);
      const { result, statements } = await counter.measure(() => runBirthdayStep(at("2027-03-10", "10:01"), () => birthdayDeps(db)));
      expect(result).toEqual({ sent: 0 });
      expect(queriesOf(statements)).toHaveLength(1);
      expect(statements.filter((s) => /scheduled_runs/.test(s))).toHaveLength(1);
      expect(await noticeCount(everyone)).toBe(before);
    });

    it("al día siguiente, la misma ventana no duplica avisos (la clave del cumpleaños los frena)", async () => {
      await runBirthdayStep(TEN, () => birthdayDeps(db));
      expect(await runBirthdayStep(at("2027-03-11"), () => birthdayDeps(db))).toEqual({ sent: 0 });
      expect(await noticeCount(everyone)).toBe(3);
    });

    it("caso 37: si desbloquean a la persona mientras la ventana sigue abierta, el aviso sale en la revisión del día siguiente", async () => {
      await runBirthdayStep(TEN, () => birthdayDeps(db));
      expect(await noticeCount([b.id, bKid])).toBe(0);
      await unblock(b.id);
      expect(await runBirthdayStep(at("2027-03-11"), () => birthdayDeps(db))).toEqual({ sent: 2 });
      expect((await noticesOf([b.id, bKid])).map((r) => r.customer_id).sort()).toEqual([b.id, bKid].sort());
    });

    it("un reloj que estuvo caído avisa en cuanto corre (el 12/3, tercer día de la ventana), con el mismo último día", async () => {
      expect(await runBirthdayStep(at("2027-03-12", "11:30"), () => birthdayDeps(db))).toEqual({ sent: 3 });
      expect((await noticesOf([a.id]))[0]!.body).toContain("hasta el lunes 15");
      // Ya cerró la ventana: el 16/3 nadie recibe aviso de este cumpleaños.
      await clearRuns();
      await admin.query("delete from app.notifications where customer_id = any($1)", [everyone]);
      expect(await runBirthdayStep(at("2027-03-16"), () => birthdayDeps(db))).toEqual({ sent: 0 });
    });

    it("si la regla de cumpleaños está apagada no avisa (reclama el día y listo); al encenderla, el día siguiente sí", async () => {
      await admin.query("update app.benefit_rules set deactivated_at = now() where kind = 'birthday'");
      expect(await runBirthdayStep(TEN, () => birthdayDeps(db))).toEqual({ sent: 0 });
      expect(await noticeCount(everyone)).toBe(0);
      await admin.query("update app.benefit_rules set deactivated_at = null where kind = 'birthday'");
      // El mismo día ya está reclamado (una vez por día): no vuelve a mirar.
      expect(await runBirthdayStep(at("2027-03-10", "15:00"), () => birthdayDeps(db))).toEqual({ sent: 0 });
      expect(await runBirthdayStep(at("2027-03-11"), () => birthdayDeps(db))).toEqual({ sent: 3 });
    });

    it("un aviso que falla no frena a los demás: se registra con su código, sin datos personales, y el resto queda enviado", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const failFor = a.id;
      const deps = birthdayDeps(db, {
        notifier: (tx) => ({
          notify: async (input, now) => {
            if (input.recipient.to === "customer" && input.recipient.customerId === failFor) throw Object.assign(new Error("Ana nació el 12/3"), { code: "XX000" });
            return notifierFor(tx).notify(input, now);
          },
        }),
      });
      expect(await runBirthdayStep(TEN, () => deps)).toEqual({ sent: 2 });
      expect((await noticesOf(everyone)).map((r) => r.customer_id).sort()).toEqual([aKid, c.id].sort());
      expect(JSON.stringify(warn.mock.calls)).toContain("XX000");
      expect(JSON.stringify(warn.mock.calls)).not.toContain("Ana");
      warn.mockRestore();
    });

    it("RF-38: la baja de la persona (forgetCustomer) borra su aviso de cumpleaños, que no tiene turno; el de los demás queda", async () => {
      await runBirthdayStep(TEN, () => birthdayDeps(db));
      expect(await noticeCount([aKid])).toBe(1);
      await db.transaction().execute((trx) => forgetCustomer(createNotificationsStore(trx), aKid));
      expect(await noticeCount([aKid])).toBe(0);
      expect(await noticeCount([a.id, c.id])).toBe(2);
      await db.transaction().execute((trx) => forgetCustomer(createNotificationsStore(trx), a.id));
      expect(await noticeCount([a.id])).toBe(0);
    });
  });
});
