import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { markAttended } from "@/modules/appointments";
import { createAppointmentsStore } from "@/modules/appointments/infrastructure/appointments-store";
import type { Actor } from "@/modules/identity";
import type { LoyaltyData } from "@/modules/pricing";
import { agendaEstimates, attendedPrice } from "@/app/colo/agenda-data";
import { toFileView } from "@/app/colo/clientes/file-view";
import { appointmentsDeps } from "@/server/appointments";
import { getCustomerFile } from "@/server/customer-file";
import { loyaltyData } from "@/server/loyalty";
import type { Database } from "@/shared/db/client";
import { connect, createAuthUser, TEST_DATABASE_URL } from "./db";
import { countingDatabase, type Counter } from "./count-statements";
import { addVisit, restoreBenefitSeed } from "./loyalty-fixtures";

vi.mock("server-only", () => ({}));

// Spec 009, T7: lo que la agenda y la ficha de Colo piden a la base para mostrar el estimado, los descuentos y las barras, y su presupuesto
// de sentencias (plan §5: agenda 3, ficha 3). Como `app_server`; los turnos ya marcados se cargan por SQL (la app no deja cargar turnos en el
// pasado). Enero de 2027: el 1.º es viernes, así que los lunes son el 4, 11, 18 y 25.
const APP_URL = TEST_DATABASE_URL.replace("postgres:postgres@", "app_server:local-test-only@");
const RUN = String(Date.now()).slice(-6);
const CORTE = 1_800_000;
const at = (day: string, hhmm = "10:00") => new Date(`${day}T${hhmm}:00-03:00`);
const NOW = at("2027-01-25", "09:00");

let admin: Client;
let counter: Counter;
let db: Database;
let colo: Actor;
const users: string[] = [];
const customers: string[] = [];

let seq = 0;
async function person(opts: { role?: "holder" | "guest"; by?: "self" | "barber" } = {}): Promise<string> {
  seq += 1;
  const role = opts.role ?? "holder";
  let account: string | null = null;
  if (role === "holder") {
    account = await createAuthUser(admin, { email: `cliente-009t7-${RUN}-${seq}@example.com` });
    users.push(account);
  }
  const { rows } = await admin.query(
    `insert into app.customers (role, registered_by, account_user_id, full_name, phone_e164) values ($1, $2, $3, $4, $5) returning id`,
    [role, opts.by ?? "self", account, `Prueba 009t7 ${seq}`, `+54914${String(seq).padStart(2, "0")}${RUN}`],
  );
  customers.push(rows[0].id as string);
  return rows[0].id as string;
}

async function turno(customerId: string, day: string, hhmm: string, service = "Corte"): Promise<string> {
  const { rows } = await admin.query(
    `insert into app.appointments (customer_id, service_id, period, status, price_cents, booked_at)
     select $1, id, tstzrange($2::timestamptz, $2::timestamptz + interval '30 minutes', '[)'), 'reserved', price_cents, $3
     from app.services where name = $4 returning id`,
    [customerId, at(day, hhmm), at("2027-01-01", "09:00"), service],
  );
  return rows[0].id as string;
}

const agendaOf = (day: string) => createAppointmentsStore(db).agenda({ start: at(day, "00:00"), end: at(`${day.slice(0, 8)}${String(Number(day.slice(8)) + 1).padStart(2, "0")}`, "00:00") });
const january = async (customerId: string, days: string[]) => {
  for (const d of days) await addVisit(admin, { customerId, start: at(`2027-01-${d}`) });
};

beforeAll(async () => {
  admin = await connect();
  await admin.query("alter role app_server password 'local-test-only'");
  counter = countingDatabase(APP_URL);
  db = counter.db;
  colo = { kind: "barber", userId: await createAuthUser(admin, { email: `colo-009t7-${RUN}@example.com` }), demo: true };
  users.push(colo.userId);
});
afterEach(async () => {
  const mine = "(select id from app.appointments where customer_id = any($1))";
  await admin.query(`delete from app.notifications where appointment_id in ${mine} or customer_id = any($1)`, [customers]);
  await admin.query(`delete from app.appointment_events where appointment_id in ${mine}`, [customers]);
  await admin.query("delete from app.appointments where customer_id = any($1)", [customers]);
  await restoreBenefitSeed(admin);
});
afterAll(async () => {
  await admin.query("delete from app.customers where id = any($1)", [customers]);
  await admin.query("delete from auth.users where id = any($1)", [users]);
  await restoreBenefitSeed(admin);
  await counter.destroy();
  await admin.end();
});

describe("agenda de Colo: el estimado de los turnos activos (RF-23)", () => {
  it("el 4.º corte del mes sale con 10 %, 'estimado', y cuesta 3 sentencias sin importar cuántos turnos haya", async () => {
    const holder = await person();
    await january(holder, ["04", "11", "18"]);
    const fourth = await turno(holder, "2027-01-25", "10:00");
    const guest = await person({ role: "guest", by: "self" }); // un invitado que se registró solo no acumula (S-7)
    const noSum = await turno(holder, "2027-01-25", "11:00", "Claritos"); // un servicio que no suma
    const invited = await turno(guest, "2027-01-25", "12:00");

    const items = await agendaOf("2027-01-25");
    const { result, statements } = await counter.measure((d) => agendaEstimates(items, NOW, loyaltyData(d)));
    expect([...result.keys()]).toEqual([fourth]);
    expect(result.get(fourth)).toEqual({
      baseCents: CORTE,
      finalCents: 1_620_000,
      totalPercent: 10,
      estimated: true,
      discounts: [{ label: "4.º corte del mes", percent: 10, amountCents: 180_000 }],
    });
    expect(result.has(noSum)).toBe(false);
    expect(result.has(invited)).toBe(false);
    expect(statements).toHaveLength(3); // reglas, perfiles y resumen de visitas

    // Con muchos más turnos, las mismas 3.
    const many = Array.from({ length: 30 }, () => items[0]!);
    expect((await counter.measure((d) => agendaEstimates(many, NOW, loyaltyData(d)))).statements).toHaveLength(3);
  });

  it("un día sin turnos activos (todo ya marcado o cancelado) no toca la base", async () => {
    const holder = await person();
    await january(holder, ["04", "11"]);
    const items = await agendaOf("2027-01-11");
    expect(items.map((i) => i.status)).toEqual(["attended"]);
    const { result, statements } = await counter.measure((d) => agendaEstimates(items, NOW, loyaltyData(d)));
    expect(result.size).toBe(0);
    expect(statements).toEqual([]);
  });

  it("sin beneficios activos no hay estimado y solo se leen las reglas (1 sentencia: ni perfiles ni visitas)", async () => {
    const holder = await person();
    await january(holder, ["04", "11", "18"]);
    await turno(holder, "2027-01-25", "10:00");
    await admin.query("update app.benefit_rules set deactivated_at = now()");
    const items = await agendaOf("2027-01-25");
    const { result, statements } = await counter.measure((d) => agendaEstimates(items, NOW, loyaltyData(d)));
    expect(result.size).toBe(0);
    expect(statements).toHaveLength(1);
  });

  it("si falla la lectura, la agenda se ve igual con el precio base: sin estimados y solo se registra el código del error", async () => {
    const holder = await person();
    await january(holder, ["04", "11", "18"]);
    await turno(holder, "2027-01-25", "10:00");
    const items = await agendaOf("2027-01-25");
    // Una base que corta la conexión en cuanto se la toca.
    const cut = async (): Promise<never> => {
      throw Object.assign(new Error(`se cortó: ${holder}`), { code: "ECONNRESET" });
    };
    const broken: LoyaltyData = { activeRules: cut, visitSummaries: cut, profiles: cut };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect((await agendaEstimates(items, NOW, broken)).size).toBe(0);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.at(-1)).toBe("ECONNRESET"); // solo el código: ni el mensaje ni datos de la persona
    } finally {
      warn.mockRestore();
    }
  });

  it("RF-26: un turno Asistió con descuento (marcado de verdad) trae base, descuento y final en la agenda, y no es 'estimado'", async () => {
    const holder = await person();
    await january(holder, ["04", "11", "18"]);
    const id = await turno(holder, "2027-01-25", "10:00");
    expect(await markAttended(appointmentsDeps(db), colo, id, {}, at("2027-01-25", "10:10"))).toMatchObject({ ok: true });
    const item = (await agendaOf("2027-01-25")).find((i) => i.id === id)!;
    expect(attendedPrice(item)).toEqual({
      baseCents: CORTE,
      finalCents: 1_620_000,
      totalPercent: 10,
      estimated: false,
      discounts: [{ label: "4.º corte del mes", percent: 10, amountCents: 180_000 }],
    });
    // Un turno Asistió sin descuento no muestra desglose.
    const first = await person();
    const plain = await turno(first, "2027-01-25", "11:00");
    await markAttended(appointmentsDeps(db), colo, plain, {}, at("2027-01-25", "11:10"));
    expect(attendedPrice((await agendaOf("2027-01-25")).find((i) => i.id === plain)!)).toBeNull();
  });
});

describe("ficha del cliente: beneficios y descuentos otorgados (RF-26, RF-32)", () => {
  it("trae la foto de la persona y los descuentos de TODOS sus turnos; cuesta 3 sentencias más que antes (perfil, reglas, resumen)", async () => {
    const holder = await person();
    await january(holder, ["04", "11", "18"]);
    const id = await turno(holder, "2027-01-25", "10:00");
    await markAttended(appointmentsDeps(db), colo, id, {}, at("2027-01-25", "10:10"));
    // Un descuento viejo, de otro año: también cuenta en el total (no es solo el historial reciente).
    await addVisit(admin, { customerId: holder, start: at("2026-03-02"), discountCents: 270_000 });

    const { result, statements } = await counter.measure((d) => getCustomerFile(colo, holder, NOW, d));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.benefits?.discounts).toEqual({ count: 2, cents: 180_000 + 270_000 });
    expect(result.value.benefits?.snapshot.people.map((p) => p.customerId)).toEqual([holder]);
    // 11 en total: las 8 de la 008 (begin, contacto, historial, habilitación, turnos sin marcar, commit, cliente, bloqueo) y las 3 de esta tarea.
    expect(statements).toHaveLength(11);
    // Las tres sentencias de fidelización, una de cada una.
    expect(statements.filter((s) => /benefit_rules/.test(s))).toHaveLength(1);
    expect(statements.filter((s) => /unnest/i.test(s))).toHaveLength(1);
    expect(statements.filter((s) => /registered_by/.test(s) && /from "app"\."customers"/.test(s) && !/unnest/i.test(s))).toHaveLength(1);

    // La vista: el turno marcado muestra su descuento; el total sale de la consulta agregada.
    const view = toFileView(result.value);
    expect(view.items.find((i) => i.id === id)?.price).toMatchObject({ baseCents: CORTE, finalCents: 1_620_000, estimated: false });
    expect(view.items.find((i) => i.finalPriceCents === CORTE - 270_000)?.price).toBeNull(); // sin detalle guardado: no hay renglones que mostrar
  });

  it("un invitado que se registró solo no acumula: sin sección, y no pregunta el resumen de visitas (2 sentencias de fidelización)", async () => {
    const guest = await person({ role: "guest", by: "self" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { result, statements } = await counter.measure((d) => getCustomerFile(colo, guest, NOW, d));
    expect(warn).not.toHaveBeenCalled(); // no es un error: simplemente no suma
    warn.mockRestore();
    expect(result).toMatchObject({ ok: true, value: { benefits: null } });
    expect(statements.filter((s) => /unnest/i.test(s))).toHaveLength(0);
    expect(statements.filter((s) => /benefit_rules/.test(s))).toHaveLength(1);
  });

  it("sin beneficios activos no hay sección y no se pregunta el resumen", async () => {
    const holder = await person();
    await admin.query("update app.benefit_rules set deactivated_at = now()");
    const { result, statements } = await counter.measure((d) => getCustomerFile(colo, holder, NOW, d));
    expect(result).toMatchObject({ ok: true, value: { benefits: null } });
    expect(statements.filter((s) => /unnest/i.test(s))).toHaveLength(0);
  });
});
