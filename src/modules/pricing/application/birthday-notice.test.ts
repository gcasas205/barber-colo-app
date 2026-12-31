import { describe, expect, it } from "vitest";
import { localDateOf, localDate, type LocalDate } from "@/shared/kernel";
import type { BenefitRule } from "../domain/benefits";
import type { MonthDay } from "../domain/birthday";
import { birthdayPairsInWindow } from "../domain/birthday";
import { runBirthdayNotices, type BirthdayCandidate, type BirthdayNoticeDeps, type BirthdayNotice } from "./birthday-notice";
import { memoryLoyalty, seedBenefitRules } from "./memory-loyalty";

// Spec 009, T8 (RF-35 a RF-37, RNF-5): el aviso de cumpleaños, con dobles en memoria de cada lectura.
const NOW = new Date("2027-03-10T10:00:00-03:00");
const DAY = localDateOf(NOW);

const person = (customerId: string, fullName: string, birthday: MonthDay): BirthdayCandidate => ({ customerId, fullName, birthday });

type Setup = {
  people?: BirthdayCandidate[];
  blocked?: string[];
  rules?: BenefitRule[];
  visits?: { customerId: string; start: Date; birthdayYear: number }[];
  claimed?: string[];
  /** Si está, la consulta de candidatos devuelve esto sin mirar los pares (una base que devolvió de más). */
  everyone?: BirthdayCandidate[];
  notifyResult?: "queued" | "duplicate" | "no_recipient";
};

/** Un mundo en memoria: los candidatos son los de `people` cuyo par (día, mes) está en lo que se pide, como hace la base. */
function world(s: Setup = {}) {
  const loyalty = memoryLoyalty({ rules: s.rules ?? seedBenefitRules(), visits: s.visits ?? [] });
  const claimed = new Set(s.claimed ?? []);
  const sent: { input: BirthdayNotice; now: Date }[] = [];
  const calls = { transactions: 0, claim: [] as LocalDate[], candidates: [] as MonthDay[][], blocked: [] as string[][], notified: 0 };
  const deps: BirthdayNoticeDeps = {
    transaction: async (fn) => {
      calls.transactions++;
      return fn({
        claimRun: async (day) => {
          calls.claim.push(day);
          if (claimed.has(day)) return false;
          claimed.add(day);
          return true;
        },
        activeRules: () => loyalty.data.activeRules(),
        candidates: async (pairs) => {
          calls.candidates.push(pairs);
          if (s.everyone) return s.everyone;
          return (s.people ?? []).filter((p) => pairs.some((q) => q.day === p.birthday.day && q.month === p.birthday.month));
        },
        blockedAmong: async (ids) => {
          calls.blocked.push(ids);
          return new Set(ids.filter((id) => (s.blocked ?? []).includes(id)));
        },
        visitSummaries: (keys, month) => loyalty.data.visitSummaries(keys, month),
        notify: async (input, now) => {
          calls.notified++;
          sent.push({ input, now });
          return s.notifyResult ?? "queued";
        },
      });
    },
  };
  return { deps, sent, calls, loyalty, claimed };
}

const rulesWith = (windowDays: number | null, active = true): BenefitRule[] => [
  ...seedBenefitRules().filter((r) => r.kind !== "birthday"),
  { id: "9", kind: "birthday", n: null, percent: 15, windowDays: windowDays ?? 3, active },
];

describe("runBirthdayNotices: a quién avisa y qué dice (RF-35)", () => {
  it("avisa a quien tiene el cumpleaños en la ventana, sin turno, con clave por cliente y año, y vence a las 00:00 del día siguiente al último", async () => {
    // Cumple el 12/3, margen 3: ventana del 9 al 15/3; hoy es el 10/3.
    const w = world({ people: [person("ana", "Ana Gómez", { day: 12, month: 3 })] });
    expect(await runBirthdayNotices(w.deps, { day: DAY, now: NOW })).toEqual({ sent: 1 });
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]!.now).toBe(NOW);
    expect(w.sent[0]!.input).toEqual({
      kind: "birthday_week",
      recipient: { to: "customer", customerId: "ana", appointmentId: null },
      appointmentId: null,
      data: { personName: "Ana Gómez", percent: 15, windowEnd: "2027-03-15" },
      url: "/reservar",
      dedupeKey: "birthday:ana:2027",
      expiresAt: new Date("2027-03-16T00:00:00-03:00"),
    });
  });

  it("el último día no se deriva del instante de vencimiento: windowEnd es el último día inclusive (el 15), no el 16", async () => {
    const w = world({ people: [person("ana", "Ana Gómez", { day: 12, month: 3 })] });
    await runBirthdayNotices(w.deps, { day: DAY, now: NOW });
    const { data, expiresAt } = w.sent[0]!.input;
    expect(data.windowEnd).toBe("2027-03-15");
    expect(localDateOf(new Date(expiresAt.getTime() - 1))).toBe(data.windowEnd);
    expect(localDateOf(expiresAt)).toBe("2027-03-16");
  });

  it("usa el margen de la regla activa, no uno fijo: con 0 días, solo el día del cumpleaños", async () => {
    const people = [person("hoy", "Hoy Cumple", { day: 10, month: 3 }), person("pronto", "Pronto", { day: 11, month: 3 })];
    const w = world({ people, rules: rulesWith(0) });
    expect(await runBirthdayNotices(w.deps, { day: DAY, now: NOW })).toEqual({ sent: 1 });
    expect(w.sent.map((s) => s.input.recipient)).toEqual([{ to: "customer", customerId: "hoy", appointmentId: null }]);
    expect(w.sent[0]!.input.data.windowEnd).toBe("2027-03-10");
    // Pide solo el par del día (margen 0).
    expect(w.calls.candidates).toEqual([[{ day: 10, month: 3 }]]);
  });

  it("pide los pares de la ventana de hoy con el margen de la regla (la lógica pura de T1)", async () => {
    const w = world({ people: [person("ana", "Ana", { day: 12, month: 3 })] });
    await runBirthdayNotices(w.deps, { day: DAY, now: NOW });
    expect(w.calls.candidates).toEqual([birthdayPairsInWindow(DAY, 3)]);
  });

  it("la persona a cargo avisa a su titular nombrándola: el aviso va a la persona (el directorio resuelve al titular) con su nombre", async () => {
    const w = world({ people: [person("hijo", "Tomás Gómez", { day: 10, month: 3 })] });
    await runBirthdayNotices(w.deps, { day: DAY, now: NOW });
    expect(w.sent[0]!.input.recipient).toEqual({ to: "customer", customerId: "hijo", appointmentId: null });
    expect(w.sent[0]!.input.data.personName).toBe("Tomás Gómez");
    expect(w.sent[0]!.input.dedupeKey).toBe("birthday:hijo:2027");
  });

  it("29/2 en un año que no es bisiesto cuenta como 28/2: el 1/3 de 2027 avisa y el aviso vale hasta el 3/3", async () => {
    const day = localDate("2027-03-01");
    const w = world({ people: [person("bi", "Bisiesta", { day: 29, month: 2 })] });
    expect(await runBirthdayNotices(w.deps, { day, now: new Date("2027-03-01T10:00:00-03:00") })).toEqual({ sent: 1 });
    expect(w.sent[0]!.input.data.windowEnd).toBe("2027-03-03");
    expect(w.sent[0]!.input.dedupeKey).toBe("birthday:bi:2027");
  });

  it("cruce de año: el 31/12 avisa del cumpleaños del 2/1 y la clave es la del año siguiente", async () => {
    const now = new Date("2026-12-31T10:00:00-03:00");
    const w = world({ people: [person("ene", "Enero", { day: 2, month: 1 })] });
    expect(await runBirthdayNotices(w.deps, { day: localDateOf(now), now })).toEqual({ sent: 1 });
    expect(w.sent[0]!.input.dedupeKey).toBe("birthday:ene:2027");
    expect(w.sent[0]!.input.data.windowEnd).toBe("2027-01-05");
    expect(w.sent[0]!.input.expiresAt).toEqual(new Date("2027-01-06T00:00:00-03:00"));
  });

  it("el porcentaje del aviso es el de la regla de cumpleaños activa", async () => {
    const rules = rulesWith(3).map((r) => (r.kind === "birthday" ? { ...r, percent: 25 } : r));
    const w = world({ people: [person("ana", "Ana", { day: 12, month: 3 })], rules });
    await runBirthdayNotices(w.deps, { day: DAY, now: NOW });
    expect(w.sent[0]!.input.data.percent).toBe(25);
  });

  it("cuenta como enviados solo los avisos nuevos (uno repetido o sin destinatario no suma)", async () => {
    const people = [person("a", "A", { day: 12, month: 3 }), person("b", "B", { day: 12, month: 3 })];
    expect(await runBirthdayNotices(world({ people, notifyResult: "duplicate" }).deps, { day: DAY, now: NOW })).toEqual({ sent: 0 });
    expect(await runBirthdayNotices(world({ people, notifyResult: "no_recipient" }).deps, { day: DAY, now: NOW })).toEqual({ sent: 0 });
    expect(await runBirthdayNotices(world({ people }).deps, { day: DAY, now: NOW })).toEqual({ sent: 2 });
  });
});

describe("runBirthdayNotices: a quién no avisa (RF-36, RF-37, S-15)", () => {
  it("sin regla de cumpleaños activa (apagada o inexistente): no avisa y ni pregunta por candidatos", async () => {
    const people = [person("ana", "Ana", { day: 12, month: 3 })];
    const off = world({ people, rules: rulesWith(3, false) });
    expect(await runBirthdayNotices(off.deps, { day: DAY, now: NOW })).toEqual({ sent: 0 });
    expect(off.calls.candidates).toEqual([]);
    const none = world({ people, rules: seedBenefitRules().filter((r) => r.kind !== "birthday") });
    expect(await runBirthdayNotices(none.deps, { day: DAY, now: NOW })).toEqual({ sent: 0 });
    expect(none.calls.candidates).toEqual([]);
    expect(none.sent).toEqual([]);
  });

  it("no avisa a quien ya usó el descuento de ese cumpleaños, pero sí si el que usó fue el de otro año", async () => {
    const people = [person("usado", "Usado", { day: 12, month: 3 }), person("otro", "Otro año", { day: 12, month: 3 })];
    const visits = [
      { customerId: "usado", start: new Date("2027-03-09T10:00:00-03:00"), birthdayYear: 2027 },
      { customerId: "otro", start: new Date("2026-03-12T10:00:00-03:00"), birthdayYear: 2026 },
    ];
    const w = world({ people, visits });
    expect(await runBirthdayNotices(w.deps, { day: DAY, now: NOW })).toEqual({ sent: 1 });
    expect(w.sent.map((s) => s.input.dedupeKey)).toEqual(["birthday:otro:2027"]);
  });

  it("el año usado es el del cumpleaños, no el del turno: con el cumpleaños del 2/1 usado en 2027, el 31/12/2026 no avisa", async () => {
    const now = new Date("2026-12-31T10:00:00-03:00");
    const visits = [{ customerId: "ene", start: new Date("2026-12-30T10:00:00-03:00"), birthdayYear: 2027 }];
    const w = world({ people: [person("ene", "Enero", { day: 2, month: 1 })], visits });
    expect(await runBirthdayNotices(w.deps, { day: localDateOf(now), now })).toEqual({ sent: 0 });
  });

  it("caso 37: no avisa a una persona bloqueada (propia o de su titular) y sí a las demás", async () => {
    const people = [person("libre", "Libre", { day: 12, month: 3 }), person("bloq", "Bloqueada", { day: 12, month: 3 }), person("hijo", "Hijo del bloqueado", { day: 11, month: 3 })];
    const w = world({ people, blocked: ["bloq", "hijo"] });
    expect(await runBirthdayNotices(w.deps, { day: DAY, now: NOW })).toEqual({ sent: 1 });
    expect(w.sent.map((s) => s.input.recipient)).toEqual([{ to: "customer", customerId: "libre", appointmentId: null }]);
  });

  it("si el almacén devuelve menos resúmenes que personas, falla en vez de avisar de más", async () => {
    const w = world({ people: [person("ana", "Ana", { day: 12, month: 3 })] });
    const short: BirthdayNoticeDeps = { transaction: (fn) => w.deps.transaction((tx) => fn({ ...tx, visitSummaries: async () => [] })) };
    await expect(runBirthdayNotices(short, { day: DAY, now: NOW })).rejects.toThrow("menos resúmenes");
    expect(w.sent).toEqual([]);
  });

  it("un candidato que no cae en su ventana (la base devolvió de más) no recibe aviso", async () => {
    // 20/3 con margen 3: la ventana empieza el 17/3 y hoy es el 10/3.
    const stray = world({ everyone: [person("lejos", "Lejos", { day: 20, month: 3 })] }).deps;
    expect(await runBirthdayNotices(stray, { day: DAY, now: NOW })).toEqual({ sent: 0 });
  });
});

describe("runBirthdayNotices: una vez por día y con pocas consultas (RF-35, RNF-5)", () => {
  it("la segunda corrida del mismo día no hace nada más que reclamar", async () => {
    const w = world({ people: [person("ana", "Ana", { day: 12, month: 3 })] });
    expect(await runBirthdayNotices(w.deps, { day: DAY, now: NOW })).toEqual({ sent: 1 });
    const again = await runBirthdayNotices(w.deps, { day: DAY, now: new Date(NOW.getTime() + 60_000) });
    expect(again).toEqual({ sent: 0 });
    expect(w.sent).toHaveLength(1);
    expect(w.calls.claim).toEqual([DAY, DAY]);
    expect(w.calls.candidates).toHaveLength(1);
    expect(w.loyalty.calls.activeRules).toBe(1);
    expect(w.calls.transactions).toBe(2);
  });

  it("reclama el día que recibe (`day`), no el que dice el reloj de la máquina", async () => {
    const w = world();
    await runBirthdayNotices(w.deps, { day: localDate("2027-05-04"), now: NOW });
    expect(w.calls.claim).toEqual(["2027-05-04"]);
  });

  it("un reloj que estuvo caído avisa en cuanto corre, mientras la ventana siga abierta (día 3 de 7)", async () => {
    // Ventana del 9 al 15/3: el primer día en que corre es el 12/3.
    const now = new Date("2027-03-12T10:01:00-03:00");
    const w = world({ people: [person("ana", "Ana", { day: 12, month: 3 })] });
    expect(await runBirthdayNotices(w.deps, { day: localDateOf(now), now })).toEqual({ sent: 1 });
    // El 16/3 la ventana ya cerró: no avisa.
    const late = new Date("2027-03-16T10:00:00-03:00");
    const closed = world({ people: [person("ana", "Ana", { day: 12, month: 3 })] });
    expect(await runBirthdayNotices(closed.deps, { day: localDateOf(late), now: late })).toEqual({ sent: 0 });
  });

  it("todo en UNA transacción, y una consulta para todos los candidatos: reglas 1, candidatos 1, bloqueos 1, visitas 1", async () => {
    const people = Array.from({ length: 6 }, (_, i) => person(`p${i}`, `Persona ${i}`, { day: 10 + (i % 3), month: 3 }));
    const w = world({ people, blocked: ["p1"] });
    expect(await runBirthdayNotices(w.deps, { day: DAY, now: NOW })).toEqual({ sent: 5 });
    expect(w.calls.transactions).toBe(1);
    expect(w.loyalty.calls.activeRules).toBe(1);
    expect(w.calls.candidates).toHaveLength(1);
    expect(w.calls.blocked).toHaveLength(1);
    expect(w.calls.blocked[0]).toEqual(people.map((p) => p.customerId));
    // Las visitas solo se piden para los que no están bloqueados, y de una sola vez.
    expect(w.loyalty.calls.visitSummaries).toBe(1);
    expect(w.loyalty.calls.summaryKeys[0]!.map((k) => k.customerId)).toEqual(["p0", "p2", "p3", "p4", "p5"]);
  });

  it("sin candidatos, o con todos bloqueados, no pregunta lo que no hace falta", async () => {
    const empty = world({ people: [] });
    expect(await runBirthdayNotices(empty.deps, { day: DAY, now: NOW })).toEqual({ sent: 0 });
    expect(empty.calls.blocked).toEqual([]);
    expect(empty.loyalty.calls.visitSummaries).toBe(0);
    const all = world({ people: [person("a", "A", { day: 12, month: 3 })], blocked: ["a"] });
    expect(await runBirthdayNotices(all.deps, { day: DAY, now: NOW })).toEqual({ sent: 0 });
    expect(all.loyalty.calls.visitSummaries).toBe(0);
  });

  it("el mes de las visitas sale de `day` (hora local), no del reloj de la máquina", async () => {
    // 31/3 a las 10:00 locales ya es abril en UTC+13 y marzo en UTC: la llave usa el 1.º de marzo local.
    const now = new Date("2027-03-31T10:00:00-03:00");
    const w = world({ people: [person("ana", "Ana", { day: 31, month: 3 })] });
    await runBirthdayNotices(w.deps, { day: localDateOf(now), now });
    expect(w.loyalty.calls.currentMonthStarts).toEqual([new Date("2027-03-01T00:00:00-03:00")]);
    expect(w.loyalty.calls.summaryKeys[0]![0]!.monthStart).toEqual(new Date("2027-03-01T00:00:00-03:00"));
  });
});
