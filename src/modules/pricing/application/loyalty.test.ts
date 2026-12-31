import { describe, expect, it } from "vitest";
import { localDate } from "@/shared/kernel";
import type { BenefitRule } from "../domain/benefits";
import { benefitsSnapshot, estimateFromSnapshot, estimateTurns, progressFromSnapshot, settleAttendance } from "./loyalty";
import { memoryLoyalty, SEED_RULE_IDS, seedBenefitRules, type MemoryVisit } from "./memory-loyalty";

/** Un instante en hora de Buenos Aires: at("2027-01-24", "10:00"). */
const at = (day: string, hhmm = "10:00") => new Date(`${day}T${hhmm}:00-03:00`);

// Ids con forma de UUID: el sistema deja afuera a quien no la tiene (invitado sin datos: "").
const LUCAS = "11111111-1111-4111-8111-111111111111";
const TOMI = "22222222-2222-4222-8222-222222222222"; // persona a cargo de Lucas
const ANA = "33333333-3333-4333-8333-333333333333"; // invitada que se registró sola
const COLO_LOAD = "44444444-4444-4444-8444-444444444444"; // cargado por Colo, sin cuenta
const OTRO = "55555555-5555-4555-8555-555555555555"; // otra cuenta

const CORTE = 1_800_000;
const COMPLETO = 2_000_000;
const CLARITOS = 7_000_000;

const visit = (customerId: string, day: string, extra: Partial<MemoryVisit> = {}): MemoryVisit => ({ customerId, start: at(day), ...extra });
const visitsOn = (customerId: string, ...days: string[]) => days.map((d) => visit(customerId, d));

const earner = (customerId: string, birthday: { day: number; month: number } | null = null) => ({ customerId, earns: true, birthday });
const guest = (customerId: string) => ({ customerId, earns: false, birthday: null });

const JAN_VISITS = ["2027-01-03", "2027-01-10", "2027-01-17"];
const DEC_VISITS = ["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22", "2026-12-23", "2026-12-24"];

const turn = (customerId: string, extra: Partial<Parameters<typeof settleAttendance>[1]> = {}) => ({
  customerId,
  countsForBenefits: true,
  basePriceCents: CORTE,
  start: at("2027-01-24"),
  now: at("2027-01-24", "10:30"),
  ...extra,
});

describe("settleAttendance (RF-11 a RF-19, RF-33)", () => {
  it("caso 1: el 4.º corte del mes tiene 10 % (18.000 − 1.800 = 16.200)", async () => {
    const m = memoryLoyalty({ profiles: [earner(LUCAS)], visits: visitsOn(LUCAS, ...JAN_VISITS) });
    expect(await settleAttendance(m.data, turn(LUCAS))).toEqual({
      baseCents: 1_800_000,
      discounts: [{ ruleId: SEED_RULE_IDS.month, kind: "nth_in_month", n: 4, percent: 10, amountCents: 180_000 }],
      discountCents: 180_000,
      finalCents: 1_620_000,
      countsForBenefits: true,
      birthdayYear: null,
      nextCut: [],
    });
  });

  it("lee las reglas y el perfil, y el resumen una sola vez con la llave del turno (RNF-4)", async () => {
    const m = memoryLoyalty({ profiles: [earner(LUCAS)], visits: visitsOn(LUCAS, ...JAN_VISITS) });
    await settleAttendance(m.data, turn(LUCAS));
    expect(m.calls.activeRules).toBe(1);
    expect(m.calls.profiles).toBe(1);
    expect(m.calls.profileIds).toEqual([[LUCAS]]);
    expect(m.calls.visitSummaries).toBe(1);
    expect(m.calls.summaryKeys).toEqual([[{ customerId: LUCAS, start: at("2027-01-24"), monthStart: at("2027-01-01", "00:00") }]]);
    expect(m.calls.currentMonthStarts).toEqual([at("2027-01-01", "00:00")]);
  });

  it("caso 2: el 5.º corte del mes no tiene descuento del mes (S-1)", async () => {
    const m = memoryLoyalty({ profiles: [earner(LUCAS)], visits: visitsOn(LUCAS, ...JAN_VISITS, "2027-01-20") });
    const s = await settleAttendance(m.data, turn(LUCAS, { start: at("2027-01-25") }));
    expect(s.discounts).toEqual([]);
    expect(s.finalCents).toBe(CORTE);
  });

  it("caso 3: con 9 visitas previas la décima tiene 15 % (18.000 − 2.700 = 15.300); la 11.ª no", async () => {
    // Las nueve van en meses distintos al del turno: solo cuenta el de cada N cortes.
    const spread = visitsOn(LUCAS, "2026-09-01", "2026-09-08", "2026-10-01", "2026-10-08", "2026-11-01", "2026-11-08", "2026-12-01", "2026-12-08", "2026-12-15");
    expect(spread).toHaveLength(9);
    const m = memoryLoyalty({ profiles: [earner(LUCAS)], visits: spread });
    const tenth = await settleAttendance(m.data, turn(LUCAS));
    expect(tenth.discounts).toEqual([{ ruleId: SEED_RULE_IDS.tenth, kind: "every_nth", n: 10, percent: 15, amountCents: 270_000 }]);
    expect(tenth.finalCents).toBe(1_530_000);
    const eleventh = memoryLoyalty({ profiles: [earner(LUCAS)], visits: [...spread, visit(LUCAS, "2027-01-02")] });
    expect((await settleAttendance(eleventh.data, turn(LUCAS))).discounts).toEqual([]);
  });

  it("caso 4: dos beneficios a la vez, 10 % + 15 % = 25 % (18.000 − 4.500 = 13.500)", async () => {
    const m = memoryLoyalty({ profiles: [earner(LUCAS)], visits: visitsOn(LUCAS, ...DEC_VISITS, ...JAN_VISITS) });
    const s = await settleAttendance(m.data, turn(LUCAS));
    expect(s.discounts.map((d) => [d.kind, d.percent, d.amountCents])).toEqual([
      ["nth_in_month", 10, 180_000],
      ["every_nth", 15, 270_000],
    ]);
    expect(s.discountCents).toBe(450_000);
    expect(s.finalCents).toBe(1_350_000);
  });

  it("caso 5: los tres a la vez en un Completo, 40 % (20.000 − 8.000 = 12.000), con el año del cumpleaños", async () => {
    const m = memoryLoyalty({ profiles: [earner(LUCAS, { day: 24, month: 1 })], visits: visitsOn(LUCAS, ...DEC_VISITS, ...JAN_VISITS) });
    const s = await settleAttendance(m.data, turn(LUCAS, { basePriceCents: COMPLETO }));
    expect(s.discounts.map((d) => [d.kind, d.amountCents])).toEqual([
      ["nth_in_month", 200_000],
      ["every_nth", 300_000],
      ["birthday", 300_000],
    ]);
    expect(s.discountCents).toBe(800_000);
    expect(s.finalCents).toBe(1_200_000);
    expect(s.birthdayYear).toBe(2027);
  });

  it("caso 14: el cumpleaños del 2/1 recibe el descuento el 31/12 y cuenta como el cumpleaños del año siguiente", async () => {
    const m = memoryLoyalty({ profiles: [earner(LUCAS, { day: 2, month: 1 })] });
    const s = await settleAttendance(m.data, turn(LUCAS, { start: at("2026-12-31"), now: at("2026-12-31", "10:30") }));
    expect(s.discounts.map((d) => d.kind)).toEqual(["birthday"]);
    expect(s.birthdayYear).toBe(2027);
  });

  it("no da el descuento de cumpleaños si ese año ya se usó (RF-14)", async () => {
    const used = visit(LUCAS, "2027-01-22", { discountCents: 270_000, birthdayYear: 2027 });
    const m = memoryLoyalty({ profiles: [earner(LUCAS, { day: 24, month: 1 })], visits: [used] });
    const s = await settleAttendance(m.data, turn(LUCAS));
    expect(s.discounts).toEqual([]);
    expect(s.birthdayYear).toBeNull();
  });

  it("caso 8: el primer corte de febrero tras tres de enero es el 1.º del mes, sin descuento del mes", async () => {
    const m = memoryLoyalty({ profiles: [earner(LUCAS)], visits: visitsOn(LUCAS, "2027-01-05", "2027-01-12", "2027-01-19") });
    const s = await settleAttendance(m.data, turn(LUCAS, { start: at("2027-02-03"), now: at("2027-02-03", "10:30") }));
    expect(s.discounts).toEqual([]);
    expect(m.calls.summaryKeys[0]?.[0]?.monthStart).toEqual(at("2027-02-01", "00:00"));
  });

  it("caso 9: un servicio que no suma (Claritos) no tiene descuento y no consulta las visitas", async () => {
    const m = memoryLoyalty({ profiles: [earner(LUCAS)], visits: visitsOn(LUCAS, ...JAN_VISITS) });
    const s = await settleAttendance(m.data, turn(LUCAS, { countsForBenefits: false, basePriceCents: CLARITOS }));
    expect(s).toEqual({ baseCents: CLARITOS, discounts: [], discountCents: 0, finalCents: CLARITOS, countsForBenefits: false, birthdayYear: null, nextCut: [] });
    expect(m.calls.visitSummaries).toBe(0);
  });

  it("caso 22: la persona a cargo lleva su propio conteo y su propio cumpleaños", async () => {
    const m = memoryLoyalty({
      profiles: [earner(LUCAS), earner(TOMI, { day: 24, month: 1 })],
      visits: visitsOn(LUCAS, ...JAN_VISITS),
    });
    const titular = await settleAttendance(m.data, turn(LUCAS));
    expect(titular.discounts.map((d) => d.kind)).toEqual(["nth_in_month"]);
    const hijo = await settleAttendance(m.data, turn(TOMI));
    expect(hijo.discounts.map((d) => [d.kind, d.amountCents])).toEqual([["birthday", 270_000]]);
    expect(m.calls.summaryKeys[1]?.map((k) => k.customerId)).toEqual([TOMI]);
  });

  it("caso 23: un invitado paga el precio base, sin descuento, sin visitas y sin consultar el resumen", async () => {
    const m = memoryLoyalty({ profiles: [guest(ANA)], visits: visitsOn(ANA, ...JAN_VISITS) });
    const s = await settleAttendance(m.data, turn(ANA));
    expect(s).toEqual({ baseCents: CORTE, discounts: [], discountCents: 0, finalCents: CORTE, countsForBenefits: false, birthdayYear: null, nextCut: [] });
    expect(m.calls.visitSummaries).toBe(0);
  });

  it("alguien que el almacén no conoce no acumula", async () => {
    const m = memoryLoyalty({ visits: visitsOn(LUCAS, ...JAN_VISITS) });
    const s = await settleAttendance(m.data, turn(LUCAS));
    expect(s.countsForBenefits).toBe(false);
    expect(s.discountCents).toBe(0);
  });

  it("caso 24: un cliente cargado por Colo, sin cuenta, acumula como uno con cuenta", async () => {
    const m = memoryLoyalty({ profiles: [earner(COLO_LOAD)], visits: visitsOn(COLO_LOAD, ...JAN_VISITS) });
    const s = await settleAttendance(m.data, turn(COLO_LOAD));
    expect(s.countsForBenefits).toBe(true);
    expect(s.discountCents).toBe(180_000);
  });

  it("sin reglas activas la visita cuenta igual, sin descuento y sin consultar el resumen (caso 28, RF-28)", async () => {
    const m = memoryLoyalty({ rules: [], profiles: [earner(LUCAS)], visits: visitsOn(LUCAS, ...JAN_VISITS) });
    const s = await settleAttendance(m.data, turn(LUCAS));
    expect(s).toEqual({ baseCents: CORTE, discounts: [], discountCents: 0, finalCents: CORTE, countsForBenefits: true, birthdayYear: null, nextCut: [] });
    expect(m.calls.visitSummaries).toBe(0);
  });

  it("un beneficio apagado no se aplica (caso 19)", async () => {
    const rules = seedBenefitRules().map((r) => (r.kind === "nth_in_month" ? { ...r, active: false } : r));
    const m = memoryLoyalty({ rules, profiles: [earner(LUCAS)], visits: visitsOn(LUCAS, ...JAN_VISITS) });
    expect((await settleAttendance(m.data, turn(LUCAS))).discounts).toEqual([]);
  });

  it("Faltó → Asistió con visitas posteriores: se liquida con las previas y no manda 'próximo corte' (RF-21, caso 38)", async () => {
    const m = memoryLoyalty({ profiles: [earner(LUCAS)], visits: visitsOn(LUCAS, ...JAN_VISITS, "2027-01-28") });
    const s = await settleAttendance(m.data, turn(LUCAS, { now: at("2027-01-29") }));
    expect(s.discountCents).toBe(180_000);
    expect(s.nextCut).toEqual([]);
  });

  describe("el aviso del próximo corte (RF-33, caso 26)", () => {
    it("la 3.ª visita del mes deja el 4.º con 10 %", async () => {
      const m = memoryLoyalty({ profiles: [earner(LUCAS)], visits: visitsOn(LUCAS, "2027-01-03", "2027-01-10") });
      const s = await settleAttendance(m.data, turn(LUCAS));
      expect(s.discountCents).toBe(0);
      expect(s.nextCut).toEqual([{ ruleId: SEED_RULE_IDS.month, kind: "nth_in_month", n: 4, percent: 10 }]);
    });

    it("con 8 visitas previas y 2 del mes, las dos condiciones a la vez", async () => {
      const m = memoryLoyalty({ profiles: [earner(LUCAS)], visits: visitsOn(LUCAS, ...DEC_VISITS, "2027-01-03", "2027-01-10") });
      const s = await settleAttendance(m.data, turn(LUCAS));
      expect(s.nextCut.map((a) => [a.kind, a.percent])).toEqual([
        ["nth_in_month", 10],
        ["every_nth", 15],
      ]);
    });

    it("si el turno de enero se marca en febrero, no hay aviso 'del mes' pero sí el de cada N cortes", async () => {
      const m = memoryLoyalty({ profiles: [earner(LUCAS)], visits: visitsOn(LUCAS, ...DEC_VISITS, "2027-01-03", "2027-01-10") });
      const s = await settleAttendance(m.data, turn(LUCAS, { now: at("2027-02-02") }));
      expect(s.nextCut.map((a) => a.kind)).toEqual(["every_nth"]);
    });
  });
});

describe("estimateTurns (RF-23)", () => {
  const profiles = [earner(LUCAS), guest(ANA), earner(OTRO)];
  const now = at("2027-01-24", "09:00");
  const t = (turnId: string, customerId: string, extra: Partial<Parameters<typeof estimateTurns>[1][number]> = {}) => ({
    turnId,
    customerId,
    countsForBenefits: true,
    basePriceCents: CORTE,
    start: at("2027-01-24"),
    ...extra,
  });

  it("estima el descuento de cada turno con las visitas previas a ese turno", async () => {
    const m = memoryLoyalty({ profiles, visits: visitsOn(LUCAS, ...JAN_VISITS) });
    const result = await estimateTurns(m.data, [t("t1", LUCAS)], now);
    expect(result.get("t1")).toEqual({
      baseCents: CORTE,
      discounts: [{ ruleId: SEED_RULE_IDS.month, kind: "nth_in_month", n: 4, percent: 10, amountCents: 180_000 }],
      discountCents: 180_000,
      finalCents: 1_620_000,
      counts: true,
    });
  });

  it("un turno a las 10:00 no ve la visita de las 11:00 del mismo día", async () => {
    const m = memoryLoyalty({ profiles, visits: [...visitsOn(LUCAS, "2027-01-03", "2027-01-10"), { customerId: LUCAS, start: at("2027-01-17", "11:00") }] });
    const result = await estimateTurns(m.data, [t("t1", LUCAS, { start: at("2027-01-17", "10:00") })], now);
    expect(result.get("t1")?.discountCents).toBe(0); // es la 3.ª del mes, no la 4.ª
  });

  it("hace las mismas 3 consultas sin importar cuántos turnos haya, solo con quien acumula y suma", async () => {
    const m = memoryLoyalty({ profiles, visits: visitsOn(LUCAS, ...JAN_VISITS) });
    const turns = [
      t("t1", LUCAS),
      t("t2", LUCAS, { start: at("2027-01-31") }),
      t("t3", ANA), // invitada
      t("t4", ""), // invitado sin datos
      t("t5", "c1"), // no es UUID
      t("t6", OTRO, { countsForBenefits: false, basePriceCents: CLARITOS }),
    ];
    const result = await estimateTurns(m.data, turns, now);
    expect([m.calls.activeRules, m.calls.profiles, m.calls.visitSummaries]).toEqual([1, 1, 1]);
    expect(m.calls.profileIds).toEqual([[LUCAS, ANA, OTRO]]); // sin "" ni "c1"
    expect(m.calls.summaryKeys[0]?.map((k) => k.customerId)).toEqual([LUCAS, LUCAS]); // OTRO no suma, ANA no acumula
    expect([...result.keys()].sort()).toEqual(["t1", "t2", "t6"]);
    expect(result.get("t6")).toEqual({ baseCents: CLARITOS, discounts: [], discountCents: 0, finalCents: CLARITOS, counts: false });
  });

  it("sin ninguna llave válida no toca la base", async () => {
    const m = memoryLoyalty({ profiles });
    const result = await estimateTurns(m.data, [t("t1", ""), t("t2", "c1")], now);
    expect(result.size).toBe(0);
    expect([m.calls.activeRules, m.calls.profiles, m.calls.visitSummaries]).toEqual([0, 0, 0]);
  });

  it("sin reglas activas no hay estimado (el precio es el base) y no se consultan perfiles ni visitas", async () => {
    const m = memoryLoyalty({ rules: [], profiles });
    expect((await estimateTurns(m.data, [t("t1", LUCAS)], now)).size).toBe(0);
    expect([m.calls.activeRules, m.calls.profiles, m.calls.visitSummaries]).toEqual([1, 0, 0]);
  });

  it("si nadie acumula, no consulta las visitas", async () => {
    const m = memoryLoyalty({ profiles });
    expect((await estimateTurns(m.data, [t("t1", ANA)], now)).size).toBe(0);
    expect(m.calls.visitSummaries).toBe(0);
  });

  it("un cliente cargado por Colo, sin cuenta, tiene estimado (caso 24)", async () => {
    const m = memoryLoyalty({ profiles: [earner(COLO_LOAD)], visits: visitsOn(COLO_LOAD, ...JAN_VISITS) });
    expect((await estimateTurns(m.data, [t("t1", COLO_LOAD)], now)).get("t1")?.discountCents).toBe(180_000);
  });
});

describe("benefitsSnapshot (RF-6 mitad cliente, RF-24, RF-27 a RF-29)", () => {
  const now = at("2027-01-24", "10:30");

  it("solo trae a las personas que se le pasaron: las de otra cuenta no aparecen ni se consultan (RF-6)", async () => {
    const m = memoryLoyalty({
      profiles: [earner(LUCAS), earner(TOMI), earner(OTRO)],
      visits: [...visitsOn(LUCAS, ...JAN_VISITS), ...visitsOn(OTRO, ...JAN_VISITS)],
    });
    const snapshot = await benefitsSnapshot(m.data, [earner(LUCAS), earner(TOMI)], now);
    expect(snapshot.people.map((p) => p.customerId)).toEqual([LUCAS, TOMI]);
    expect(JSON.stringify(snapshot)).not.toContain(OTRO);
    expect(m.calls.summaryKeys[0]?.map((k) => k.customerId)).toEqual([LUCAS, TOMI]);
  });

  it("2 consultas (reglas y resumen), con las llaves en el instante de ahora y el mes en curso", async () => {
    const m = memoryLoyalty({ profiles: [earner(LUCAS)], visits: visitsOn(LUCAS, ...JAN_VISITS) });
    const snapshot = await benefitsSnapshot(m.data, [earner(LUCAS, { day: 3, month: 2 })], now);
    expect([m.calls.activeRules, m.calls.profiles, m.calls.visitSummaries]).toEqual([1, 0, 1]);
    expect(m.calls.summaryKeys).toEqual([[{ customerId: LUCAS, start: now, monthStart: at("2027-01-01", "00:00") }]]);
    expect(snapshot.asOf).toBe(now.getTime());
    expect(snapshot.rules.map((r) => r.id)).toEqual(Object.values(SEED_RULE_IDS));
    expect(snapshot.people).toEqual([
      {
        customerId: LUCAS,
        earns: true,
        birthday: { day: 3, month: 2 },
        summary: { lifetimeBefore: 3, inMonthBefore: 3, lifetimeTotal: 3, inMonthNow: 3, birthdayYearsUsed: [], discounts: { count: 0, cents: 0 } },
      },
    ]);
  });

  it("no incluye ni consulta a quien no acumula ni a un id vacío o que no es UUID, y sin llaves no consulta las visitas", async () => {
    const m = memoryLoyalty({ profiles: [guest(ANA)] });
    const snapshot = await benefitsSnapshot(m.data, [guest(""), guest(ANA), earner(""), earner("c1")], now);
    expect(snapshot.people).toEqual([]);
    expect(snapshot.rules).toHaveLength(3); // un invitado igual necesita saber si hay beneficios (RF-31)
    expect([m.calls.activeRules, m.calls.visitSummaries]).toEqual([1, 0]);
  });

  it("si una persona viene repetida, aparece una sola vez", async () => {
    const m = memoryLoyalty({ profiles: [earner(LUCAS)] });
    const snapshot = await benefitsSnapshot(m.data, [earner(LUCAS), earner(LUCAS)], now);
    expect(snapshot.people).toHaveLength(1);
    expect(m.calls.summaryKeys[0]).toHaveLength(1);
  });

  it("sin reglas activas la foto no tiene reglas ni personas y no consulta las visitas (caso 28)", async () => {
    const m = memoryLoyalty({ rules: [] });
    const snapshot = await benefitsSnapshot(m.data, [earner(LUCAS)], now);
    expect(snapshot).toEqual({ asOf: now.getTime(), rules: [], people: [] });
    expect(m.calls.visitSummaries).toBe(0);
  });

  it("es serializable: pasa de la pantalla del servidor a la del cliente sin perder nada", async () => {
    const m = memoryLoyalty({ visits: visitsOn(LUCAS, ...JAN_VISITS) });
    const snapshot = await benefitsSnapshot(m.data, [earner(LUCAS, { day: 3, month: 2 })], now);
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
  });
});

describe("progressFromSnapshot (RF-27 a RF-30)", () => {
  const build = async (visits: MemoryVisit[], now: Date, birthday: { day: number; month: number } | null = null) => {
    const m = memoryLoyalty({ visits });
    return benefitsSnapshot(m.data, [earner(LUCAS, birthday)], now);
  };

  it("RF-27: '3 de 4 este mes' y '3 de 10', con el aviso de que falta una (RF-28) y el cumpleaños sin cargar", async () => {
    const snapshot = await build(visitsOn(LUCAS, ...JAN_VISITS), at("2027-01-24", "10:30"));
    expect(progressFromSnapshot(snapshot, LUCAS, at("2027-01-24", "10:30"))).toEqual([
      { kind: "nth_in_month", ruleId: SEED_RULE_IDS.month, n: 4, percent: 10, done: 3, state: "next_has_discount" },
      { kind: "every_nth", ruleId: SEED_RULE_IDS.tenth, n: 10, percent: 15, done: 3, state: "counting" },
      { kind: "birthday", ruleId: SEED_RULE_IDS.birthday, percent: 15, state: "no_birthday" },
    ]);
  });

  it("caso 8 y RF-30: pasada la medianoche del 1.º el mes da 0 sin pedir nada, y '7 de 10' no cambia", async () => {
    const visits = visitsOn(LUCAS, "2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22", "2027-01-05", "2027-01-12", "2027-01-19");
    const snapshot = await build(visits, at("2027-01-31", "23:30"));
    const done = (now: Date) => progressFromSnapshot(snapshot, LUCAS, now).map((p) => ("done" in p ? p.done : null));
    expect(done(at("2027-01-31", "23:59"))).toEqual([3, 7, null]);
    expect(done(at("2027-02-01", "00:00"))).toEqual([0, 7, null]);
    expect(done(at("2027-03-15"))).toEqual([0, 7, null]);
  });

  it("en el mismo mes que la foto, el mes no se toca", async () => {
    const snapshot = await build(visitsOn(LUCAS, ...JAN_VISITS), at("2027-01-10"));
    const p = progressFromSnapshot(snapshot, LUCAS, at("2027-01-31", "23:59"))[0];
    expect(p).toMatchObject({ kind: "nth_in_month", done: 3 });
  });

  it("el cumpleaños usa el 'ahora' de la pantalla: pasa de 'pronto' a 'disponible' sin volver al servidor", async () => {
    const snapshot = await build([], at("2027-02-04"), { day: 9, month: 2 });
    const birthday = (now: Date) => progressFromSnapshot(snapshot, LUCAS, now).find((p) => p.kind === "birthday");
    expect(birthday(at("2027-02-04"))).toMatchObject({ state: "upcoming", from: "2027-02-06", to: "2027-02-12" });
    expect(birthday(at("2027-02-06"))).toMatchObject({ state: "in_window", to: "2027-02-12" });
  });

  it("alguien que no está en la foto (invitado, otra cuenta) no tiene progreso", async () => {
    const snapshot = await build(visitsOn(LUCAS, ...JAN_VISITS), at("2027-01-24"));
    expect(progressFromSnapshot(snapshot, "", at("2027-01-24"))).toEqual([]);
    expect(progressFromSnapshot(snapshot, OTRO, at("2027-01-24"))).toEqual([]);
  });
});

describe("estimateFromSnapshot (RF-24)", () => {
  const now = at("2027-01-24", "10:30");
  const build = async (visits: MemoryVisit[], birthday: { day: number; month: number } | null = null) => {
    const m = memoryLoyalty({ visits });
    return benefitsSnapshot(m.data, [earner(LUCAS, birthday)], now);
  };
  const q = (date: string, extra: Partial<Parameters<typeof estimateFromSnapshot>[2]> = {}) => ({
    countsForBenefits: true,
    basePriceCents: CORTE,
    date: localDate(date),
    ...extra,
  });

  it("un día del mes en curso usa las visitas del mes: con 3 hechas, el próximo corte tiene 10 %", async () => {
    const snapshot = await build(visitsOn(LUCAS, ...JAN_VISITS));
    expect(estimateFromSnapshot(snapshot, LUCAS, q("2027-01-31"))).toEqual({
      baseCents: CORTE,
      discounts: [{ ruleId: SEED_RULE_IDS.month, kind: "nth_in_month", n: 4, percent: 10, amountCents: 180_000 }],
      discountCents: 180_000,
      finalCents: 1_620_000,
    });
  });

  it("un día de un mes posterior empieza el mes en 0 (caso 40: un cambio de mes cambia el estimado)", async () => {
    const snapshot = await build(visitsOn(LUCAS, ...JAN_VISITS));
    expect(estimateFromSnapshot(snapshot, LUCAS, q("2027-02-03"))?.discountCents).toBe(0);
  });

  it("cada N cortes usa el total, en cualquier día futuro", async () => {
    const snapshot = await build(visitsOn(LUCAS, "2026-09-01", "2026-09-08", "2026-10-01", "2026-10-08", "2026-11-01", "2026-11-08", "2026-12-01", "2026-12-08", "2026-12-15"));
    const estimate = estimateFromSnapshot(snapshot, LUCAS, q("2027-03-02"));
    expect(estimate?.discounts.map((d) => d.kind)).toEqual(["every_nth"]);
    expect(estimate?.finalCents).toBe(1_530_000);
  });

  it("usa el total de visitas de la foto, no las 'previas' de la llave de ahora (toda marca es anterior a un turno futuro)", async () => {
    const snapshot = await build([]);
    const person = snapshot.people[0];
    if (!person) throw new Error("la foto no trae a la persona");
    const forged = { ...snapshot, people: [{ ...person, summary: { ...person.summary, lifetimeBefore: 0, lifetimeTotal: 9 } }] };
    expect(estimateFromSnapshot(forged, LUCAS, q("2027-03-02"))?.discounts.map((d) => d.kind)).toEqual(["every_nth"]);
  });

  it("un servicio que no suma queda al precio base (caso 9)", async () => {
    const snapshot = await build(visitsOn(LUCAS, ...JAN_VISITS));
    expect(estimateFromSnapshot(snapshot, LUCAS, q("2027-01-31", { countsForBenefits: false, basePriceCents: CLARITOS }))).toEqual({
      baseCents: CLARITOS,
      discounts: [],
      discountCents: 0,
      finalCents: CLARITOS,
    });
  });

  it("el cumpleaños entra si el día está en la ventana y el año no se usó (RF-24: el mismo día para todos los horarios)", async () => {
    const snapshot = await build(visitsOn(LUCAS, ...JAN_VISITS), { day: 3, month: 2 });
    expect(estimateFromSnapshot(snapshot, LUCAS, q("2027-02-01"))?.discounts.map((d) => d.kind)).toEqual(["birthday"]);
    expect(estimateFromSnapshot(snapshot, LUCAS, q("2027-02-07"))?.discountCents).toBe(0);
    const used = await build([visit(LUCAS, "2027-01-30", { discountCents: 270_000, birthdayYear: 2027 })], { day: 3, month: 2 });
    expect(estimateFromSnapshot(used, LUCAS, q("2027-02-01"))?.discountCents).toBe(0);
  });

  it("alguien que no está en la foto no tiene estimado (null: se muestra el precio base)", async () => {
    const snapshot = await build(visitsOn(LUCAS, ...JAN_VISITS));
    expect(estimateFromSnapshot(snapshot, "", q("2027-01-31"))).toBeNull();
    expect(estimateFromSnapshot(snapshot, OTRO, q("2027-01-31"))).toBeNull();
  });
});

describe("el doble en memoria (lo usan los tests de T4a, T5a y T8)", () => {
  it("trae los tres beneficios iniciales activos (RF-1)", async () => {
    const { rules } = memoryLoyalty();
    expect((await rules.listActive()).map((r) => [r.kind, r.n, r.percent, r.windowDays])).toEqual([
      ["nth_in_month", 4, 10, null],
      ["every_nth", 10, 15, null],
      ["birthday", null, 15, 3],
    ]);
  });

  it("listAll deja primero los activos; listActive no trae los apagados", async () => {
    const { rules } = memoryLoyalty();
    await rules.setActive(SEED_RULE_IDS.month, false, at("2027-01-01"));
    expect((await rules.listAll()).map((r) => [r.id, r.active])).toEqual([
      [SEED_RULE_IDS.tenth, true],
      [SEED_RULE_IDS.birthday, true],
      [SEED_RULE_IDS.month, false],
    ]);
    expect((await rules.listActive()).map((r) => r.id)).toEqual([SEED_RULE_IDS.tenth, SEED_RULE_IDS.birthday]);
  });

  it("como el índice único de la base: dos activos con el mismo tipo y N dan DUPLICATE", async () => {
    const { rules } = memoryLoyalty();
    const draft = { kind: "nth_in_month", n: 4, percent: 5, windowDays: null } as const;
    expect(await rules.insert(draft, true, at("2027-01-01"))).toBe("DUPLICATE");
    const apagado = await rules.insert(draft, false, at("2027-01-01"));
    expect(apagado).not.toBe("DUPLICATE");
    expect(await rules.setActive(String(apagado), true, at("2027-01-02"))).toBe("DUPLICATE");
    expect(await rules.insert({ ...draft, n: 5 }, true, at("2027-01-01"))).not.toBe("DUPLICATE");
  });

  it("update cambia N, porcentaje y margen, no el tipo; avisa DUPLICATE y NOT_FOUND", async () => {
    const { rules } = memoryLoyalty();
    expect(await rules.update(SEED_RULE_IDS.month, { n: 3, percent: 12, windowDays: null }, at("2027-01-01"))).toBe("ok");
    expect((await rules.listAll()).find((r) => r.id === SEED_RULE_IDS.month)).toMatchObject({ kind: "nth_in_month", n: 3, percent: 12 });
    const otro = await rules.insert({ kind: "nth_in_month", n: 5, percent: 5, windowDays: null }, true, at("2027-01-01"));
    expect(await rules.update(String(otro), { n: 3, percent: 5, windowDays: null }, at("2027-01-01"))).toBe("DUPLICATE");
    expect(await rules.update("no-existe", { n: 1, percent: 1, windowDays: null }, at("2027-01-01"))).toBe("NOT_FOUND");
    expect(await rules.setActive("no-existe", true, at("2027-01-01"))).toBe("NOT_FOUND");
  });

  it("el resumen de visitas cuenta por persona, antes de cada turno, en el mes y los descuentos de todos los turnos", async () => {
    const { data } = memoryLoyalty({
      visits: [
        visit(LUCAS, "2026-12-31", { discountCents: 100, birthdayYear: 2026 }),
        { customerId: LUCAS, start: at("2027-01-31", "23:30") },
        { customerId: LUCAS, start: at("2027-02-01", "00:00"), discountCents: 50 },
        visit(OTRO, "2027-02-02"),
      ],
    });
    const key = { customerId: LUCAS, start: at("2027-02-01", "00:00"), monthStart: at("2027-02-01", "00:00") };
    expect(await data.visitSummaries([key], at("2027-02-01", "00:00"))).toEqual([
      { lifetimeBefore: 2, inMonthBefore: 0, lifetimeTotal: 3, inMonthNow: 1, birthdayYearsUsed: [2026], discounts: { count: 2, cents: 150 } },
    ]);
  });

  it("una regla creada en memoria se lee igual que una de la semilla", () => {
    const extra: BenefitRule = { id: "x", kind: "every_nth", n: 5, percent: 5, windowDays: null, active: true };
    expect(memoryLoyalty({ rules: [extra] }).state.rules).toEqual([extra]);
  });
});
