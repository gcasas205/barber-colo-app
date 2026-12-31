import { describe, expect, it } from "vitest";
import type { Actor } from "@/modules/identity";
import type { BenefitRule } from "../domain/benefits";
import type { BenefitsAdminDeps, BenefitsAdminTx } from "./benefits-admin-ports";
import { listBenefits, saveBenefit, setBenefitActive } from "./benefits-admin";
import type { BenefitRulesStore } from "./loyalty-ports";
import { memoryLoyalty, SEED_RULE_IDS, seedBenefitRules } from "./memory-loyalty";

const colo: Actor = { kind: "barber", userId: "colo", demo: false };
const coloDemo: Actor = { kind: "barber", userId: "colo-demo", demo: true };
const cliente: Actor = { kind: "customer", userId: "u1", customerId: "c1", profileComplete: true, demo: false };
const invitado: Actor = { kind: "guest", userId: "u2", customerId: null };
const sinSesion: Actor = { kind: "none", reason: "no_session" };

const NOW = new Date("2027-01-10T15:00:00Z");
const draft = (kind: BenefitRule["kind"], n: number | null, percent: number, windowDays: number | null = null) => ({ kind, n, percent, windowDays });
const rule = (id: string, kind: BenefitRule["kind"], n: number | null, percent: number, active = true, windowDays: number | null = null): BenefitRule => ({
  id,
  kind,
  n,
  percent,
  windowDays,
  active,
});

type Change = Parameters<BenefitsAdminTx["audit"]["record"]>[0];

/** Un `BenefitsAdminDeps` en memoria que cuenta cuántas veces se lee y cuántas se abre una transacción de escritura. */
function memory(rules?: BenefitRule[], wrap: (store: BenefitRulesStore) => BenefitRulesStore = (s) => s) {
  const m = memoryLoyalty(rules ? { rules } : {});
  const store = wrap(m.rules);
  const log = { reads: 0, transactions: 0, audit: [] as Change[] };
  const deps: BenefitsAdminDeps = {
    read: async (fn) => {
      log.reads++;
      return fn(store);
    },
    transaction: async (fn) => {
      log.transactions++;
      return fn({ rules: store, audit: { record: async (c) => void log.audit.push(c) } });
    },
  };
  return { deps, log, state: m.state, touchedAt: m.state.touchedAt };
}

const shape = ({ id, kind, n, percent, windowDays, active }: BenefitRule) => ({ id, kind, n, percent, windowDays, active });

describe("listBenefits (RF-6)", () => {
  it("Colo ve todos, los activos primero y después los apagados, y lee sin transacción", async () => {
    const { deps, log } = memory([
      rule("a", "nth_in_month", 3, 5, false),
      rule("b", "every_nth", 10, 15),
      rule("c", "birthday", null, 15, true, 3),
    ]);
    const result = await listBenefits(deps, colo);
    expect(result.ok && result.value.map((r) => [r.id, r.active])).toEqual([
      ["b", true],
      ["c", true],
      ["a", false],
    ]);
    expect(log).toMatchObject({ reads: 1, transactions: 0 });
  });

  it("Colo demo (también barbero) los ve", async () => {
    const { deps } = memory();
    const result = await listBenefits(deps, coloDemo);
    expect(result.ok && result.value).toHaveLength(3);
  });

  it("un cliente y un invitado no pueden listar: ni siquiera se consulta", async () => {
    const { deps, log } = memory();
    expect(await listBenefits(deps, cliente)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await listBenefits(deps, invitado)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await listBenefits(deps, sinSesion)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(log).toMatchObject({ reads: 0, transactions: 0 });
  });
});

describe("saveBenefit: solo el barbero (RF-6)", () => {
  it("un cliente, un invitado y quien no tiene sesión no crean, editan ni encienden: no se abre la transacción ni se audita", async () => {
    const { deps, log, state } = memory();
    const before = state.rules.map(shape);
    for (const actor of [cliente, invitado, sinSesion]) {
      expect(await saveBenefit(deps, actor, { ...draft("every_nth", 5, 5) }, NOW)).toEqual({ ok: false, error: "NOT_ALLOWED" });
      expect(await saveBenefit(deps, actor, { id: SEED_RULE_IDS.month, ...draft("nth_in_month", 4, 50) }, NOW)).toEqual({ ok: false, error: "NOT_ALLOWED" });
      expect(await setBenefitActive(deps, actor, SEED_RULE_IDS.month, false, NOW)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    }
    expect(log).toMatchObject({ reads: 0, transactions: 0, audit: [] });
    expect(state.rules.map(shape)).toEqual(before);
  });
});

describe("saveBenefit: alta (RF-2, RF-5)", () => {
  it("crea un beneficio activo, con la hora, y lo audita con antes null y después con el id", async () => {
    const { deps, log, state, touchedAt } = memory();
    const result = await saveBenefit(deps, colo, draft("every_nth", 5, 8), NOW);
    expect(result.ok).toBe(true);
    const id = result.ok ? result.value.id : "";
    expect(state.rules.find((r) => r.id === id)).toMatchObject({ kind: "every_nth", n: 5, percent: 8, windowDays: null, active: true });
    expect(touchedAt.get(id)).toEqual(NOW);
    expect(log.transactions).toBe(1);
    expect(log.reads).toBe(0);
    expect(log.audit).toEqual([
      {
        area: "beneficios",
        userId: "colo",
        detail: { accion: "alta", antes: null, despues: { id, kind: "every_nth", n: 5, percent: 8, windowDays: null, active: true } },
      },
    ]);
  });

  it("los límites valen: N 1 y 20, porcentaje 1, margen 0 y 7", async () => {
    const { deps } = memory([]);
    expect((await saveBenefit(deps, colo, draft("nth_in_month", 1, 1), NOW)).ok).toBe(true);
    expect((await saveBenefit(deps, colo, draft("every_nth", 20, 1), NOW)).ok).toBe(true);
    expect((await saveBenefit(deps, colo, draft("birthday", null, 1, 7), NOW)).ok).toBe(true);
    const other = memory([]);
    expect((await saveBenefit(other.deps, colo, draft("birthday", null, 100, 0), NOW)).ok).toBe(true);
  });

  it.each([
    ["N_REQUIRED", draft("every_nth", null, 5)],
    ["N_OUT_OF_RANGE", draft("every_nth", 0, 5)],
    ["N_OUT_OF_RANGE", draft("nth_in_month", 21, 5)],
    ["N_OUT_OF_RANGE", draft("nth_in_month", 2.5, 5)],
    ["N_NOT_ALLOWED", draft("birthday", 3, 5, 2)],
    ["PERCENT_OUT_OF_RANGE", draft("every_nth", 5, 0)],
    ["PERCENT_OUT_OF_RANGE", draft("every_nth", 5, 101)],
    ["PERCENT_OUT_OF_RANGE", draft("every_nth", 5, 7.5)],
    ["WINDOW_REQUIRED", draft("birthday", null, 5)],
    ["WINDOW_OUT_OF_RANGE", draft("birthday", null, 5, 8)],
    ["WINDOW_OUT_OF_RANGE", draft("birthday", null, 5, -1)],
    ["WINDOW_NOT_ALLOWED", draft("every_nth", 5, 5, 2)],
  ])("%s: no guarda ni audita", async (code, input) => {
    const { deps, log, state } = memory([]);
    expect(await saveBenefit(deps, colo, input, NOW)).toEqual({ ok: false, error: { code } });
    expect(state.rules).toEqual([]);
    expect(log.audit).toEqual([]);
  });

  it("DUPLICATE: ya hay uno activo igual (mismo tipo y N; de cumpleaños, uno solo)", async () => {
    const { deps, state } = memory();
    expect(await saveBenefit(deps, colo, draft("nth_in_month", 4, 1), NOW)).toEqual({ ok: false, error: { code: "DUPLICATE" } });
    expect(await saveBenefit(deps, colo, draft("birthday", null, 1, 1), NOW)).toEqual({ ok: false, error: { code: "DUPLICATE" } });
    expect(state.rules).toHaveLength(3);
  });

  it("un apagado no cuenta como duplicado: se puede crear otro igual", async () => {
    const { deps } = memory([rule("a", "nth_in_month", 4, 10, false)]);
    expect((await saveBenefit(deps, colo, draft("nth_in_month", 4, 10), NOW)).ok).toBe(true);
  });

  it("caso 21, TOTAL_OVER_100: con 40 % activos, uno de 70 % no guarda y dice que sumarían 110", async () => {
    const { deps, log, state } = memory();
    expect(await saveBenefit(deps, colo, draft("every_nth", 5, 70), NOW)).toEqual({ ok: false, error: { code: "TOTAL_OVER_100", total: 110 } });
    expect(state.rules).toHaveLength(3);
    expect(log.audit).toEqual([]);
  });

  it("la suma puede llegar justo a 100 %", async () => {
    const { deps } = memory();
    expect((await saveBenefit(deps, colo, draft("every_nth", 5, 60), NOW)).ok).toBe(true);
  });

  it("los apagados no suman", async () => {
    const { deps } = memory([...seedBenefitRules(), rule("off", "every_nth", 7, 90, false)]);
    expect((await saveBenefit(deps, colo, draft("every_nth", 5, 60), NOW)).ok).toBe(true);
  });

  it("ignora campos de más del formulario también al crear: lo guardado y lo auditado es solo tipo, N, porcentaje y margen", async () => {
    const { deps, log, state } = memory([]);
    const result = await saveBenefit(deps, colo, { ...draft("every_nth", 5, 8), id: undefined, active: false, extra: "x" } as never, NOW);
    const id = result.ok ? result.value.id : "";
    expect(state.rules).toEqual([{ id, kind: "every_nth", n: 5, percent: 8, windowDays: null, active: true }]);
    expect(log.audit[0]?.detail.despues).toEqual({ id, kind: "every_nth", n: 5, percent: 8, windowDays: null, active: true });
  });

  it("si la base frena el alta por duplicado (otra transacción), es DUPLICATE y no se audita", async () => {
    const { deps, log } = memory([], (s) => ({ ...s, insert: async () => "DUPLICATE" as const }));
    expect(await saveBenefit(deps, colo, draft("every_nth", 5, 5), NOW)).toEqual({ ok: false, error: { code: "DUPLICATE" } });
    expect(log.audit).toEqual([]);
  });
});

describe("saveBenefit: edición (RF-2, RF-4, RF-5)", () => {
  it("edita N, porcentaje y margen sin tocar los demás, con la hora, y audita antes y después", async () => {
    const { deps, log, state, touchedAt } = memory();
    const before = state.rules.map(shape);
    const result = await saveBenefit(deps, colo, { id: SEED_RULE_IDS.birthday, ...draft("birthday", null, 20, 5) }, NOW);
    expect(result).toEqual({ ok: true, value: { id: SEED_RULE_IDS.birthday } });
    expect(state.rules.map(shape)).toEqual([before[0], before[1], { ...before[2], percent: 20, windowDays: 5 }]);
    expect(touchedAt.get(SEED_RULE_IDS.birthday)).toEqual(NOW);
    expect(touchedAt.has(SEED_RULE_IDS.month)).toBe(false);
    expect(log.audit).toEqual([
      {
        area: "beneficios",
        userId: "colo",
        detail: { accion: "edicion", antes: before[2], despues: { ...before[2], percent: 20, windowDays: 5 } },
      },
    ]);
  });

  it("editar el N de uno activo", async () => {
    const { deps, state } = memory();
    expect((await saveBenefit(deps, colo, { id: SEED_RULE_IDS.month, ...draft("nth_in_month", 3, 10) }, NOW)).ok).toBe(true);
    expect(state.rules.find((r) => r.id === SEED_RULE_IDS.month)?.n).toBe(3);
  });

  it("NOT_FOUND: el id no existe", async () => {
    const { deps, log } = memory();
    expect(await saveBenefit(deps, colo, { id: "nope", ...draft("every_nth", 5, 5) }, NOW)).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(log.audit).toEqual([]);
  });

  it("KIND_CHANGE: cambiar el tipo al editar no se guarda (RF-2)", async () => {
    const { deps, log, state } = memory();
    const before = state.rules.map(shape);
    expect(await saveBenefit(deps, colo, { id: SEED_RULE_IDS.month, ...draft("every_nth", 4, 10) }, NOW)).toEqual({
      ok: false,
      error: { code: "KIND_CHANGE" },
    });
    expect(await saveBenefit(deps, colo, { id: SEED_RULE_IDS.birthday, ...draft("nth_in_month", 2, 10) }, NOW)).toEqual({
      ok: false,
      error: { code: "KIND_CHANGE" },
    });
    expect(state.rules.map(shape)).toEqual(before);
    expect(log.audit).toEqual([]);
  });

  it("KIND_CHANGE se avisa antes que cualquier otro error de forma", async () => {
    const { deps } = memory();
    expect(await saveBenefit(deps, colo, { id: SEED_RULE_IDS.month, ...draft("every_nth", null, 500) }, NOW)).toEqual({
      ok: false,
      error: { code: "KIND_CHANGE" },
    });
  });

  it("DUPLICATE: pasarle a un activo el N de otro activo del mismo tipo", async () => {
    const { deps, state } = memory([...seedBenefitRules(), rule("x", "every_nth", 5, 5)]);
    expect(await saveBenefit(deps, colo, { id: "x", ...draft("every_nth", 10, 5) }, NOW)).toEqual({ ok: false, error: { code: "DUPLICATE" } });
    expect(state.rules.find((r) => r.id === "x")?.n).toBe(5);
  });

  it("no choca consigo mismo: dejar el mismo N y cambiar solo el porcentaje", async () => {
    const { deps } = memory();
    expect((await saveBenefit(deps, colo, { id: SEED_RULE_IDS.tenth, ...draft("every_nth", 10, 16) }, NOW)).ok).toBe(true);
  });

  it("TOTAL_OVER_100 al editar: la suma deja afuera al propio (10 → 71 con otros 30 suma 101; → 70 llega a 100)", async () => {
    const { deps, state } = memory();
    expect(await saveBenefit(deps, colo, { id: SEED_RULE_IDS.month, ...draft("nth_in_month", 4, 71) }, NOW)).toEqual({
      ok: false,
      error: { code: "TOTAL_OVER_100", total: 101 },
    });
    expect((await saveBenefit(deps, colo, { id: SEED_RULE_IDS.month, ...draft("nth_in_month", 4, 70) }, NOW)).ok).toBe(true);
    expect(state.rules.find((r) => r.id === SEED_RULE_IDS.month)?.percent).toBe(70);
  });

  it("forma inválida al editar: PERCENT_OUT_OF_RANGE y no cambia", async () => {
    const { deps, state } = memory();
    expect(await saveBenefit(deps, colo, { id: SEED_RULE_IDS.month, ...draft("nth_in_month", 4, 0) }, NOW)).toEqual({
      ok: false,
      error: { code: "PERCENT_OUT_OF_RANGE" },
    });
    expect(state.rules.find((r) => r.id === SEED_RULE_IDS.month)?.percent).toBe(10);
  });

  it("un apagado se edita validando solo la forma: ni la suma ni el duplicado lo frenan, y sigue apagado", async () => {
    const { deps, state, log } = memory([...seedBenefitRules(), rule("off", "every_nth", 10, 15, false)]);
    const result = await saveBenefit(deps, colo, { id: "off", ...draft("every_nth", 10, 99) }, NOW);
    expect(result).toEqual({ ok: true, value: { id: "off" } });
    expect(state.rules.find((r) => r.id === "off")).toMatchObject({ percent: 99, active: false });
    expect(log.audit[0]?.detail).toMatchObject({ accion: "edicion", antes: { percent: 15, active: false }, despues: { percent: 99, active: false } });
    expect(await saveBenefit(deps, colo, { id: "off", ...draft("every_nth", 10, 101) }, NOW)).toEqual({
      ok: false,
      error: { code: "PERCENT_OUT_OF_RANGE" },
    });
  });

  it("si la base frena la edición por duplicado, es DUPLICATE; si el beneficio ya no existe, NOT_FOUND; en ambos no se audita", async () => {
    const dup = memory(undefined, (s) => ({ ...s, update: async () => "DUPLICATE" as const }));
    expect(await saveBenefit(dup.deps, colo, { id: SEED_RULE_IDS.month, ...draft("nth_in_month", 4, 10) }, NOW)).toEqual({
      ok: false,
      error: { code: "DUPLICATE" },
    });
    const gone = memory(undefined, (s) => ({ ...s, update: async () => "NOT_FOUND" as const }));
    expect(await saveBenefit(gone.deps, colo, { id: SEED_RULE_IDS.month, ...draft("nth_in_month", 4, 10) }, NOW)).toEqual({
      ok: false,
      error: "NOT_FOUND",
    });
    expect([...dup.log.audit, ...gone.log.audit]).toEqual([]);
  });

  it("ignora campos de más del formulario: solo se guarda tipo, N, porcentaje y margen", async () => {
    const { deps, state } = memory();
    const input = { id: SEED_RULE_IDS.tenth, ...draft("every_nth", 10, 16), active: false, extra: "x" };
    expect((await saveBenefit(deps, colo, input, NOW)).ok).toBe(true);
    expect(state.rules.find((r) => r.id === SEED_RULE_IDS.tenth)).toEqual({ ...rule(SEED_RULE_IDS.tenth, "every_nth", 10, 16) });
  });
});

describe("setBenefitActive (RF-3, RF-5)", () => {
  it("apaga: sigue en la lista (no se borra), con la hora, y audita antes y después", async () => {
    const { deps, log, state, touchedAt } = memory();
    expect(await setBenefitActive(deps, colo, SEED_RULE_IDS.tenth, false, NOW)).toEqual({ ok: true, value: undefined });
    expect(state.rules).toHaveLength(3);
    expect(state.rules.find((r) => r.id === SEED_RULE_IDS.tenth)?.active).toBe(false);
    expect(touchedAt.get(SEED_RULE_IDS.tenth)).toEqual(NOW);
    expect(log.transactions).toBe(1);
    expect(log.audit).toEqual([
      {
        area: "beneficios",
        userId: "colo",
        detail: {
          accion: "apagado",
          antes: rule(SEED_RULE_IDS.tenth, "every_nth", 10, 15, true),
          despues: rule(SEED_RULE_IDS.tenth, "every_nth", 10, 15, false),
        },
      },
    ]);
    const all = await listBenefits(deps, colo);
    expect(all.ok && all.value.at(-1)?.id).toBe(SEED_RULE_IDS.tenth);
  });

  it("apagar uno que ya está apagado, o encender uno ya activo, no hace nada ni audita", async () => {
    const { deps, log, touchedAt } = memory([...seedBenefitRules(), rule("off", "every_nth", 7, 5, false)]);
    expect(await setBenefitActive(deps, colo, "off", false, NOW)).toEqual({ ok: true, value: undefined });
    expect(await setBenefitActive(deps, colo, SEED_RULE_IDS.month, true, NOW)).toEqual({ ok: true, value: undefined });
    expect(log.audit).toEqual([]);
    expect(touchedAt.size).toBe(0);
  });

  it("enciende uno apagado que sigue valiendo y audita 'encendido'", async () => {
    const { deps, log, state } = memory([...seedBenefitRules(), rule("off", "every_nth", 7, 5, false)]);
    expect((await setBenefitActive(deps, colo, "off", true, NOW)).ok).toBe(true);
    expect(state.rules.find((r) => r.id === "off")?.active).toBe(true);
    expect(log.audit[0]?.detail).toEqual({
      accion: "encendido",
      antes: rule("off", "every_nth", 7, 5, false),
      despues: rule("off", "every_nth", 7, 5, true),
    });
  });

  it("enciende un cumpleaños apagado con su margen (se valida con el margen guardado)", async () => {
    const { deps, state } = memory([rule("a", "every_nth", 10, 15), rule("bd", "birthday", null, 15, false, 3)]);
    expect((await setBenefitActive(deps, colo, "bd", true, NOW)).ok).toBe(true);
    expect(state.rules.find((r) => r.id === "bd")?.active).toBe(true);
  });

  it("encender revalida el duplicado (RF-3): otro activo ya tiene ese tipo y N", async () => {
    const { deps, state } = memory([...seedBenefitRules(), rule("off", "every_nth", 10, 5, false)]);
    expect(await setBenefitActive(deps, colo, "off", true, NOW)).toEqual({ ok: false, error: { code: "DUPLICATE" } });
    expect(state.rules.find((r) => r.id === "off")?.active).toBe(false);
  });

  it("encender revalida la suma (RF-3): con 40 % activos, uno apagado de 70 % no se enciende (sumarían 110)", async () => {
    const { deps, log } = memory([...seedBenefitRules(), rule("off", "every_nth", 7, 70, false)]);
    expect(await setBenefitActive(deps, colo, "off", true, NOW)).toEqual({ ok: false, error: { code: "TOTAL_OVER_100", total: 110 } });
    expect(log.audit).toEqual([]);
  });

  it("apagar nunca falla por la suma o el duplicado (solo se valida al encender)", async () => {
    const { deps } = memory([rule("a", "every_nth", 10, 80), rule("b", "every_nth", 5, 80, false)]);
    expect((await setBenefitActive(deps, colo, "a", false, NOW)).ok).toBe(true);
  });

  it("NOT_FOUND con un id que no existe", async () => {
    const { deps } = memory();
    expect(await setBenefitActive(deps, colo, "nope", false, NOW)).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await setBenefitActive(deps, colo, "nope", true, NOW)).toEqual({ ok: false, error: "NOT_FOUND" });
  });

  it("si la base frena el encendido por duplicado o el beneficio desapareció, no se audita", async () => {
    const seed = [...seedBenefitRules(), rule("off", "every_nth", 7, 5, false)];
    const dup = memory(seed, (s) => ({ ...s, setActive: async () => "DUPLICATE" as const }));
    expect(await setBenefitActive(dup.deps, colo, "off", true, NOW)).toEqual({ ok: false, error: { code: "DUPLICATE" } });
    const gone = memory(seed, (s) => ({ ...s, setActive: async () => "NOT_FOUND" as const }));
    expect(await setBenefitActive(gone.deps, colo, "off", true, NOW)).toEqual({ ok: false, error: "NOT_FOUND" });
    expect([...dup.log.audit, ...gone.log.audit]).toEqual([]);
  });
});
