import { compareLocalDate, err, localDate, localDateOf, ok, type LocalDate, type Result } from "@/shared/kernel";
import { birthdayIn, birthdayOccurrence, birthdayWindow, birthdayYear, type MonthDay } from "./birthday";

export type BenefitKind = "nth_in_month" | "every_nth" | "birthday";

/** Una regla de beneficio (RF-1). `n`: de los dos tipos de visitas; `windowDays`: solo del cumpleaños. */
export type BenefitRule = {
  id: string;
  kind: BenefitKind;
  n: number | null;
  percent: number;
  windowDays: number | null;
  active: boolean;
};

/** S-13, S-4: los topes de Ajustes. Los mínimos (N 1, porcentaje 1, margen 0) están en `validateBenefit`. */
export const BENEFIT_LIMITS = { nMax: 20, percentMax: 100, windowMax: 7, totalMax: 100 } as const;

/** Orden en que se muestran y se suman los beneficios: el del mes, el de cada N cortes y el cumpleaños. */
const KIND_ORDER: Record<BenefitKind, number> = { nth_in_month: 0, every_nth: 1, birthday: 2 };
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Las reglas activas, ordenadas por tipo, luego N y luego id (el orden no depende del orden en que llegan). */
const activeInOrder = (rules: readonly BenefitRule[]): BenefitRule[] =>
  rules
    .filter((r) => r.active)
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.n ?? 0) - (b.n ?? 0) || compareText(a.id, b.id));

/** "4.º corte del mes", "Corte n.º 10", "Cumpleaños": el nombre de un beneficio para Ajustes, avisos, barras y el detalle del cobro. */
export function benefitLabel(kind: BenefitKind, n: number | null): string {
  if (kind === "birthday") return "Cumpleaños";
  if (n === null) throw new Error(`Beneficio ${kind} sin n`);
  return kind === "nth_in_month" ? `${n}.º corte del mes` : `Corte n.º ${n}`;
}

// ── Validación de Ajustes (RF-2, RF-3) ────────────────────────────────────────────────────────────────────────────

export type BenefitDraft = { kind: BenefitKind; n: number | null; percent: number; windowDays: number | null };
export type BenefitError =
  | {
      code:
        | "N_REQUIRED"
        | "N_OUT_OF_RANGE"
        | "N_NOT_ALLOWED"
        | "PERCENT_OUT_OF_RANGE"
        | "WINDOW_REQUIRED"
        | "WINDOW_OUT_OF_RANGE"
        | "WINDOW_NOT_ALLOWED"
        | "DUPLICATE";
    }
  | { code: "TOTAL_OVER_100"; total: number };

const isIntBetween = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;

function nError(d: BenefitDraft): BenefitError | null {
  if (d.kind === "birthday") return d.n === null ? null : { code: "N_NOT_ALLOWED" };
  if (d.n === null) return { code: "N_REQUIRED" };
  return isIntBetween(d.n, 1, BENEFIT_LIMITS.nMax) ? null : { code: "N_OUT_OF_RANGE" };
}

const percentError = (d: BenefitDraft): BenefitError | null =>
  isIntBetween(d.percent, 1, BENEFIT_LIMITS.percentMax) ? null : { code: "PERCENT_OUT_OF_RANGE" };

function windowError(d: BenefitDraft): BenefitError | null {
  if (d.kind !== "birthday") return d.windowDays === null ? null : { code: "WINDOW_NOT_ALLOWED" };
  if (d.windowDays === null) return { code: "WINDOW_REQUIRED" };
  return isIntBetween(d.windowDays, 0, BENEFIT_LIMITS.windowMax) ? null : { code: "WINDOW_OUT_OF_RANGE" };
}

/**
 * RF-2. `otherActive`: los demás activos (sin el que se edita). Devuelve el primer problema, en este orden: N,
 * porcentaje, margen, duplicado y suma. Con `willBeActive = false` solo valida la forma (un apagado se puede editar:
 * duplicado y suma se revisan al encenderlo, RF-3). Enteros, sin decimales (S-3). `total` es la suma de los otros
 * activos más este: lo que dice el mensaje "Con este sumarían 110 %".
 */
export function validateBenefit(
  draft: BenefitDraft,
  otherActive: readonly BenefitRule[],
  willBeActive: boolean,
): Result<BenefitDraft, BenefitError> {
  const invalid = nError(draft) ?? percentError(draft) ?? windowError(draft);
  if (invalid) return err(invalid);
  if (!willBeActive) return ok(draft);
  const others = otherActive.filter((r) => r.active);
  if (others.some((r) => r.kind === draft.kind && r.n === draft.n)) return err({ code: "DUPLICATE" });
  const total = others.reduce((sum, r) => sum + r.percent, draft.percent);
  return total > BENEFIT_LIMITS.totalMax ? err({ code: "TOTAL_OVER_100", total }) : ok(draft);
}

// ── Qué descuentos corresponden y cuánto valen (RF-7 a RF-19) ─────────────────────────────────────────────────────

/** Un beneficio que corresponde a un turno, con lo que valía la regla en ese momento. */
export type Applied = { ruleId: string; kind: BenefitKind; n: number | null; percent: number };
/** Las visitas previas del turno (S-5): con inicio anterior al suyo. `inMonthBefore`: además, del mismo mes. */
export type VisitCounts = { lifetimeBefore: number; inMonthBefore: number };

type DiscountQuery = {
  rules: readonly BenefitRule[];
  earns: boolean;
  countsForBenefits: boolean;
  date: LocalDate;
  visits: VisitCounts;
  birthday: MonthDay | null;
  birthdayYearsUsed: readonly number[];
};

function birthdayApplies(rule: BenefitRule, q: DiscountQuery): boolean {
  if (q.birthday === null || rule.windowDays === null) return false;
  const occurrence = birthdayOccurrence(q.birthday, q.date, rule.windowDays);
  return occurrence !== null && !q.birthdayYearsUsed.includes(birthdayYear(occurrence));
}

function applies(rule: BenefitRule, q: DiscountQuery): boolean {
  switch (rule.kind) {
    case "nth_in_month":
      return rule.n !== null && q.visits.inMonthBefore + 1 === rule.n; // S-1: solo la N-ésima
    case "every_nth":
      return rule.n !== null && (q.visits.lifetimeBefore + 1) % rule.n === 0; // S-2: n.º N, 2N, 3N…
    case "birthday":
      return birthdayApplies(rule, q);
  }
}

/**
 * RF-7, RF-8, RF-12 a RF-14, RF-18. Quien no acumula, o un servicio que no suma, no recibe nada. Orden estable: del mes,
 * de cada N cortes y cumpleaños; luego N e id.
 */
export function applicableDiscounts(q: DiscountQuery): Applied[] {
  if (!q.earns || !q.countsForBenefits) return [];
  return activeInOrder(q.rules)
    .filter((rule) => applies(rule, q))
    .map((rule) => ({ ruleId: rule.id, kind: rule.kind, n: rule.n, percent: rule.percent }));
}

export type Settled = {
  baseCents: number;
  discounts: (Applied & { amountCents: number })[];
  discountCents: number;
  finalCents: number;
};

/**
 * RF-15, RF-16, RNF-3: cada monto es `floor(base × porcentaje / 100)` sobre el precio base y el total es la suma. Si los
 * descuentos pasaran del base, se recortan en orden para que la suma sea el base (el final nunca es negativo y el detalle
 * sigue sumando el total). Los de monto 0 se descartan. Con 100 % el final es 0 (caso 33). Falla con un precio base que no
 * son centavos enteros o con un porcentaje que no es entero de 1 a 100: son errores de programación, la base no los deja.
 */
export function settle(baseCents: number, applied: readonly Applied[]): Settled {
  if (!Number.isSafeInteger(baseCents) || baseCents < 0) throw new Error(`Precio base inválido: ${baseCents}`);
  let remaining = baseCents;
  const discounts: Settled["discounts"] = [];
  for (const a of applied) {
    if (!isIntBetween(a.percent, 1, BENEFIT_LIMITS.percentMax)) throw new Error(`Porcentaje inválido: ${a.percent}`);
    const amountCents = Math.min(Math.floor((baseCents * a.percent) / 100), remaining);
    if (amountCents === 0) continue;
    remaining -= amountCents;
    discounts.push({ ruleId: a.ruleId, kind: a.kind, n: a.n, percent: a.percent, amountCents });
  }
  return { baseCents, discounts, discountCents: baseCents - remaining, finalCents: remaining };
}

// ── Meses (el mes de un turno es el de su día local, caso 35) ─────────────────────────────────────────────────────

/** "2027-01-24" → "2027-01-01". Sobre el texto del día: sin `Date` ni zona. */
export const monthStartOf = (date: LocalDate): LocalDate => localDate(`${date.slice(0, 7)}-01`);
export const sameMonth = (a: LocalDate, b: LocalDate): boolean => a.slice(0, 7) === b.slice(0, 7);

// ── Progreso (RF-27 a RF-29) y aviso del próximo corte (RF-33, RF-34) ─────────────────────────────────────────────

/**
 * Lo que se sabe de una persona para calcular (lo trae `LoyaltyData`). `lifetimeBefore` e `inMonthBefore`: visitas
 * previas al turno que se mira. `inMonthNow`: visitas del mes en curso. `discounts`: todos los turnos de la persona
 * (RF-32), no solo los que entran en el historial de la ficha.
 */
export type VisitSummary = {
  lifetimeBefore: number;
  inMonthBefore: number;
  lifetimeTotal: number;
  inMonthNow: number;
  birthdayYearsUsed: number[];
  discounts: { count: number; cents: number };
};

export type BenefitProgress =
  | { kind: "nth_in_month"; ruleId: string; n: number; percent: number; done: number; state: "counting" | "next_has_discount" | "completed" }
  | { kind: "every_nth"; ruleId: string; n: number; percent: number; done: number; state: "counting" | "next_has_discount" }
  | {
      kind: "birthday";
      ruleId: string;
      percent: number;
      state: "no_birthday" | "upcoming" | "in_window" | "used";
      from?: LocalDate;
      to?: LocalDate;
    };

type ProgressQuery = { summary: VisitSummary; birthday: MonthDay | null; today: LocalDate };

/** El primer cumpleaños (años y−1, y, y+1) cuya ventana no terminó antes de hoy: si contiene hoy está en curso, si no es el próximo. */
function birthdayProgress(rule: BenefitRule, q: ProgressQuery): BenefitProgress | null {
  const { windowDays } = rule;
  if (windowDays === null) return null;
  const head = { kind: "birthday", ruleId: rule.id, percent: rule.percent } as const;
  const { birthday } = q;
  if (birthday === null) return { ...head, state: "no_birthday" };
  const windowOf = (year: number) => {
    const occurrence = birthdayIn(birthday, year);
    return { occurrence, ...birthdayWindow(occurrence, windowDays) };
  };
  const year = Number(q.today.slice(0, 4));
  const current = [year - 1, year].map(windowOf).find((w) => compareLocalDate(w.to, q.today) >= 0) ?? windowOf(year + 1);
  const { from, to } = current;
  if (compareLocalDate(from, q.today) > 0) return { ...head, state: "upcoming", from, to };
  const used = q.summary.birthdayYearsUsed.includes(birthdayYear(current.occurrence));
  return { ...head, state: used ? "used" : "in_window", from, to };
}

function progressOf(rule: BenefitRule, q: ProgressQuery): BenefitProgress | null {
  switch (rule.kind) {
    case "nth_in_month": {
      if (rule.n === null) return null;
      const { inMonthNow } = q.summary;
      const state = inMonthNow >= rule.n ? "completed" : inMonthNow === rule.n - 1 ? "next_has_discount" : "counting";
      return { kind: rule.kind, ruleId: rule.id, n: rule.n, percent: rule.percent, done: Math.min(inMonthNow, rule.n), state };
    }
    case "every_nth": {
      if (rule.n === null) return null;
      const done = q.summary.lifetimeTotal % rule.n;
      return { kind: rule.kind, ruleId: rule.id, n: rule.n, percent: rule.percent, done, state: done === rule.n - 1 ? "next_has_discount" : "counting" };
    }
    case "birthday":
      return birthdayProgress(rule, q);
  }
}

/**
 * RF-27 a RF-29. Del mes: `done = min(inMonthNow, n)`; completó si `inMonthNow >= n`; próximo con descuento si falta una.
 * Cada N cortes: `done = lifetimeTotal % n`; próximo con descuento si `done = n − 1`. Cumpleaños: un estado (S-10), con la
 * ventana del cumpleaños en curso o la del próximo. Solo reglas activas y solo para quien acumula.
 */
export function benefitProgress(i: {
  rules: readonly BenefitRule[];
  summary: VisitSummary;
  birthday: MonthDay | null;
  earns: boolean;
  now: Date;
}): BenefitProgress[] {
  if (!i.earns) return [];
  const q = { summary: i.summary, birthday: i.birthday, today: localDateOf(i.now) };
  return activeInOrder(i.rules)
    .map((rule) => progressOf(rule, q))
    .filter((p): p is BenefitProgress => p !== null);
}

/**
 * RF-33, RF-34 (S-14): lo que tendría el próximo corte, solo por beneficios de visitas; el del mes solo si el turno
 * marcado es del mes en curso. `summary` es el que se lee **antes** de guardar la marca: el turno que se marca todavía no
 * está en `lifetimeTotal` ni en `inMonthNow`. `thisCounts`: la visita recién marcada suma. Devuelve [] si ya hay una visita
 * posterior al turno (`lifetimeTotal − lifetimeBefore > 0`: se corrigió una visita vieja y "el próximo corte" ya pasó).
 */
export function nextCutBenefits(i: {
  rules: readonly BenefitRule[];
  summary: VisitSummary;
  thisCounts: boolean;
  turnDate: LocalDate;
  now: Date;
}): Applied[] {
  const { summary } = i;
  const laterVisits = summary.lifetimeTotal - summary.lifetimeBefore > 0;
  if (!i.thisCounts || laterVisits) return [];
  const inCurrentMonth = sameMonth(i.turnDate, localDateOf(i.now));
  return applicableDiscounts({
    rules: inCurrentMonth ? i.rules : i.rules.filter((r) => r.kind !== "nth_in_month"),
    earns: true,
    countsForBenefits: true,
    date: i.turnDate,
    visits: { lifetimeBefore: summary.lifetimeTotal + 1, inMonthBefore: summary.inMonthNow + 1 },
    birthday: null,
    birthdayYearsUsed: [],
  });
}
