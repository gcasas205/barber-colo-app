import type { BenefitDraft, BenefitRule, VisitSummary } from "../domain/benefits";
import type { BenefitRulesStore, LoyaltyData, LoyaltyProfile, VisitKey } from "./loyalty-ports";

/**
 * Doble de test de las lecturas de fidelización y del almacén de reglas (en memoria), con las mismas garantías que la base:
 * un solo activo por tipo y N, `visitSummaries` alineado con las llaves, y quien no existe no acumula. Lo usan los tests de
 * Precios (T3a, T5a, T8) y los de Turnos (T4a). **No** está en `pricing/index.ts`: no es código de producción.
 */

/** Ids con forma de UUID (como los de la base) de los tres beneficios iniciales. */
export const SEED_RULE_IDS = {
  month: "00000000-0000-4000-8000-0000000000a1",
  tenth: "00000000-0000-4000-8000-0000000000a2",
  birthday: "00000000-0000-4000-8000-0000000000a3",
} as const;

/** Los tres iniciales (RF-1, S-12): 4.º corte del mes 10 %, corte n.º 10 15 % y cumpleaños 15 % con 3 días de margen. Todos activos. */
export function seedBenefitRules(): BenefitRule[] {
  return [
    { id: SEED_RULE_IDS.month, kind: "nth_in_month", n: 4, percent: 10, windowDays: null, active: true },
    { id: SEED_RULE_IDS.tenth, kind: "every_nth", n: 10, percent: 15, windowDays: null, active: true },
    { id: SEED_RULE_IDS.birthday, kind: "birthday", n: null, percent: 15, windowDays: 3, active: true },
  ];
}

/** Un turno Asistió que cuenta como visita. `discountCents` y `birthdayYear`: lo que se le descontó y el cumpleaños que gastó. */
export type MemoryVisit = { customerId: string; start: Date; discountCents?: number; birthdayYear?: number | null };

type Init = { rules?: BenefitRule[]; profiles?: LoyaltyProfile[]; visits?: MemoryVisit[] };

const sameSlot = (a: BenefitRule, b: Pick<BenefitRule, "kind" | "n">) => a.kind === b.kind && a.n === b.n;

export function memoryLoyalty(init: Init = {}) {
  const state = {
    rules: init.rules ?? seedBenefitRules(),
    profiles: init.profiles ?? [],
    visits: init.visits ?? [],
    /** Cuándo se tocó cada regla por última vez (`updated_at`). */
    touchedAt: new Map<string, Date>(),
    nextId: 1,
  };
  /** Qué se preguntó y cuántas veces: los tests comprueban el presupuesto de consultas y que no se pregunte de más. */
  const calls = {
    activeRules: 0,
    profiles: 0,
    visitSummaries: 0,
    profileIds: [] as string[][],
    summaryKeys: [] as VisitKey[][],
    currentMonthStarts: [] as Date[],
  };

  const summaryOf = (key: VisitKey, currentMonthStart: Date): VisitSummary => {
    const mine = state.visits.filter((v) => v.customerId === key.customerId);
    const before = mine.filter((v) => v.start.getTime() < key.start.getTime());
    const since = (list: MemoryVisit[], from: Date) => list.filter((v) => v.start.getTime() >= from.getTime());
    const discounted = mine.filter((v) => (v.discountCents ?? 0) > 0);
    return {
      lifetimeBefore: before.length,
      inMonthBefore: since(before, key.monthStart).length,
      lifetimeTotal: mine.length,
      inMonthNow: since(mine, currentMonthStart).length,
      birthdayYearsUsed: mine.flatMap((v) => (v.birthdayYear == null ? [] : [v.birthdayYear])),
      discounts: { count: discounted.length, cents: discounted.reduce((sum, v) => sum + (v.discountCents ?? 0), 0) },
    };
  };

  const data: LoyaltyData = {
    async activeRules() {
      calls.activeRules++;
      return state.rules.filter((r) => r.active).map((r) => ({ ...r }));
    },
    async visitSummaries(keys, currentMonthStart) {
      calls.visitSummaries++;
      calls.summaryKeys.push(keys);
      calls.currentMonthStarts.push(currentMonthStart);
      return keys.map((k) => summaryOf(k, currentMonthStart));
    },
    async profiles(customerIds) {
      calls.profiles++;
      calls.profileIds.push(customerIds);
      return state.profiles.filter((p) => customerIds.includes(p.customerId)).map((p) => ({ ...p }));
    },
  };

  /** Como el índice único de la base: un solo activo por tipo y N (en cumpleaños, N es nulo). */
  const clashes = (rule: Pick<BenefitRule, "kind" | "n">, exceptId: string | null) =>
    state.rules.some((r) => r.active && r.id !== exceptId && sameSlot(r, rule));

  const rules: BenefitRulesStore = {
    async listActive() {
      return state.rules.filter((r) => r.active).map((r) => ({ ...r }));
    },
    async listAll() {
      const copy = state.rules.map((r) => ({ ...r }));
      return [...copy.filter((r) => r.active), ...copy.filter((r) => !r.active)];
    },
    async insert(draft: BenefitDraft, active, now) {
      if (active && clashes(draft, null)) return "DUPLICATE";
      const id = `00000000-0000-4000-8000-${String(state.nextId++ + 1000).padStart(12, "0")}`;
      state.rules.push({ id, ...draft, active });
      state.touchedAt.set(id, now);
      return id;
    },
    async update(id, edit, now) {
      const rule = state.rules.find((r) => r.id === id);
      if (!rule) return "NOT_FOUND";
      if (rule.active && clashes({ kind: rule.kind, n: edit.n }, id)) return "DUPLICATE";
      Object.assign(rule, edit);
      state.touchedAt.set(id, now);
      return "ok";
    },
    async setActive(id, active, now) {
      const rule = state.rules.find((r) => r.id === id);
      if (!rule) return "NOT_FOUND";
      if (active && clashes(rule, id)) return "DUPLICATE";
      rule.active = active;
      state.touchedAt.set(id, now);
      return "ok";
    },
  };

  return { data, rules, state, calls };
}
