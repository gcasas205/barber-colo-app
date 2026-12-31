import { compareLocalDate, instantAt, localDateOf, type LocalDate } from "@/shared/kernel";
import {
  applicableDiscounts,
  benefitProgress,
  monthStartOf,
  nextCutBenefits,
  settle,
  type BenefitProgress,
  type BenefitRule,
  type Settled,
} from "../domain/benefits";
import { birthdayOccurrence, birthdayYear, type MonthDay } from "../domain/birthday";
import type { BenefitsSnapshot, EstimateTurn, LoyaltyData, LoyaltyProfile, LoyaltySettlement, SnapshotInput, VisitKey } from "./loyalty-ports";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Un invitado sin datos aparece con `customerId: ""`: no es una llave que se pueda preguntar a la base. */
const isUuid = (id: string) => UUID.test(id);

/** Las 00:00 locales del 1.º del mes del día `date`. */
const monthStartInstant = (date: LocalDate): Date => instantAt(monthStartOf(date), 0);

/** Lo que dice el resumen de la persona `i`; si el almacén devolvió de menos, es un error de programación. */
function summaryAt<T>(summaries: readonly T[], i: number): T {
  const summary = summaries[i];
  if (summary === undefined) throw new Error("visitSummaries devolvió menos resúmenes que llaves");
  return summary;
}

const noDiscount = (basePriceCents: number): Settled => settle(basePriceCents, []);

/** Año del cumpleaños gastado, solo si su descuento quedó en el detalle (RF-14): un monto 0 se descarta y no gasta el año. */
function spentBirthdayYear(settled: Settled, rules: readonly BenefitRule[], birthday: MonthDay | null, date: LocalDate): number | null {
  const applied = settled.discounts.find((d) => d.kind === "birthday");
  const windowDays = rules.find((r) => r.id === applied?.ruleId)?.windowDays ?? null;
  if (!applied || birthday === null || windowDays === null) return null;
  const occurrence = birthdayOccurrence(birthday, date, windowDays);
  return occurrence === null ? null : birthdayYear(occurrence);
}

/**
 * RF-11 a RF-19, RF-33: la liquidación de un turno que se marca Asistió, dentro de la transacción de marcar. Lee las reglas
 * y el perfil (2 consultas) y, solo si la visita suma y hay reglas, el resumen de visitas (+1). La visita suma si la persona
 * acumula y el servicio suma (RF-7, RF-8, RF-10); si no, el precio final es el base. Las visitas previas son las de inicio
 * anterior al del turno (S-5), sin importar cuándo se marcaron.
 */
export async function settleAttendance(
  data: LoyaltyData,
  q: { customerId: string; countsForBenefits: boolean; basePriceCents: number; start: Date; now: Date },
): Promise<LoyaltySettlement> {
  const rules = await data.activeRules();
  const profile = (await data.profiles([q.customerId])).find((p) => p.customerId === q.customerId);
  const counts = (profile?.earns ?? false) && q.countsForBenefits;
  const none = { ...noDiscount(q.basePriceCents), countsForBenefits: counts, birthdayYear: null, nextCut: [] };
  if (!counts || rules.length === 0) return none;

  const date = localDateOf(q.start);
  const key: VisitKey = { customerId: q.customerId, start: q.start, monthStart: monthStartInstant(date) };
  const summary = summaryAt(await data.visitSummaries([key], monthStartInstant(localDateOf(q.now))), 0);
  const birthday = profile?.birthday ?? null;
  const applied = applicableDiscounts({
    rules,
    earns: true,
    countsForBenefits: true,
    date,
    visits: summary,
    birthday,
    birthdayYearsUsed: summary.birthdayYearsUsed,
  });
  const settled = settle(q.basePriceCents, applied);
  return {
    ...settled,
    countsForBenefits: true,
    birthdayYear: spentBirthdayYear(settled, rules, birthday, date),
    nextCut: nextCutBenefits({ rules, summary, thisCounts: true, turnDate: date, now: q.now }),
  };
}

/**
 * RF-23: el estimado de varios turnos (agenda del día, ficha). Mismas 3 consultas sin importar cuántos turnos haya (reglas,
 * perfiles y resumen). No incluye ni consulta a quien no acumula ni a un `customerId` vacío o que no es UUID, y si no queda
 * ninguna llave no toca la base. Sin reglas activas no hay estimado (el precio es el base) y no pregunta más. Un turno de
 * un servicio que no suma tiene su entrada, sin descuento y con `counts: false`, y no va a la consulta de visitas.
 */
export async function estimateTurns(data: LoyaltyData, turns: EstimateTurn[], now: Date): Promise<Map<string, Settled & { counts: boolean }>> {
  const result = new Map<string, Settled & { counts: boolean }>();
  const askable = turns.filter((t) => isUuid(t.customerId));
  if (askable.length === 0) return result;
  const rules = await data.activeRules();
  if (rules.length === 0) return result;
  const profiles = new Map<string, LoyaltyProfile>();
  for (const p of await data.profiles([...new Set(askable.map((t) => t.customerId))])) profiles.set(p.customerId, p);

  const earners = askable.filter((t) => profiles.get(t.customerId)?.earns === true);
  const counting = earners.filter((t) => t.countsForBenefits);
  for (const t of earners) if (!t.countsForBenefits) result.set(t.turnId, { ...noDiscount(t.basePriceCents), counts: false });
  if (counting.length === 0) return result;

  const keys = counting.map((t) => ({ customerId: t.customerId, start: t.start, monthStart: monthStartInstant(localDateOf(t.start)) }));
  const summaries = await data.visitSummaries(keys, monthStartInstant(localDateOf(now)));
  counting.forEach((t, i) => {
    const summary = summaryAt(summaries, i);
    const applied = applicableDiscounts({
      rules,
      earns: true,
      countsForBenefits: true,
      date: localDateOf(t.start),
      visits: summary,
      birthday: profiles.get(t.customerId)?.birthday ?? null,
      birthdayYearsUsed: summary.birthdayYearsUsed,
    });
    result.set(t.turnId, { ...settle(t.basePriceCents, applied), counts: true });
  });
  return result;
}

/**
 * RF-24, RF-27 a RF-29: la foto para Inicio y Reservar. Las pantallas ya saben quién es cada persona (su perfil y sus
 * personas a cargo: `earns` y cumpleaños), así que son 2 consultas: reglas y resumen. **Solo trae a las personas que se le
 * pasan** (RF-6, mitad cliente) y deja afuera a quien no acumula (invitado) y a un id vacío o que no es UUID, sin
 * preguntarles nada; un invitado igual recibe las reglas, para saber si hay beneficios (RF-31). Sin reglas o sin personas
 * que preguntar no consulta las visitas.
 */
export async function benefitsSnapshot(data: Pick<LoyaltyData, "activeRules" | "visitSummaries">, people: SnapshotInput[], now: Date): Promise<BenefitsSnapshot> {
  const rules = await data.activeRules();
  const asOf = now.getTime();
  const seen = new Set<string>();
  const askable = people.filter((p) => {
    if (!p.earns || !isUuid(p.customerId) || seen.has(p.customerId)) return false;
    seen.add(p.customerId);
    return true;
  });
  if (rules.length === 0 || askable.length === 0) return { asOf, rules, people: [] };

  const monthStart = monthStartInstant(localDateOf(now));
  const summaries = await data.visitSummaries(askable.map((p) => ({ customerId: p.customerId, start: now, monthStart })), monthStart);
  return { asOf, rules, people: askable.map((p, i) => ({ customerId: p.customerId, earns: p.earns, birthday: p.birthday, summary: summaryAt(summaries, i) })) };
}

/**
 * RF-24: el estimado de un día futuro con la foto, sin tocar la base. Todo lo marcado es anterior a un turno futuro
 * (`lifetimeBefore = lifetimeTotal`); las visitas previas del mes son las de ahora si el día es del mes de la foto y 0 si es
 * de un mes posterior (I am assuming: un día de un mes anterior al de la foto no se ofrece en Reservar; usa el mes de la foto).
 * Devuelve `null` si la persona no está en la foto (invitado, otra cuenta): ahí se muestra el precio base.
 */
export function estimateFromSnapshot(
  s: BenefitsSnapshot,
  customerId: string,
  q: { countsForBenefits: boolean; basePriceCents: number; date: LocalDate },
): Settled | null {
  const person = s.people.find((p) => p.customerId === customerId);
  if (!person) return null;
  const { summary } = person;
  const laterMonth = compareLocalDate(monthStartOf(q.date), monthStartOf(localDateOf(new Date(s.asOf)))) > 0;
  const applied = applicableDiscounts({
    rules: s.rules,
    earns: person.earns,
    countsForBenefits: q.countsForBenefits,
    date: q.date,
    visits: { lifetimeBefore: summary.lifetimeTotal, inMonthBefore: laterMonth ? 0 : summary.inMonthNow },
    birthday: person.birthday,
    birthdayYearsUsed: summary.birthdayYearsUsed,
  });
  return settle(q.basePriceCents, applied);
}

/**
 * RF-27 a RF-30: las barras de una persona con la foto y el "ahora" de la pantalla. Si el mes de `now` es posterior al de la
 * foto, el mes en curso da 0 sin pedir nada al servidor (caso 8). Sin la persona en la foto, no hay barras.
 */
export function progressFromSnapshot(s: BenefitsSnapshot, customerId: string, now: Date): BenefitProgress[] {
  const person = s.people.find((p) => p.customerId === customerId);
  if (!person) return [];
  const newMonth = compareLocalDate(monthStartOf(localDateOf(now)), monthStartOf(localDateOf(new Date(s.asOf)))) > 0;
  const summary = newMonth ? { ...person.summary, inMonthNow: 0 } : person.summary;
  return benefitProgress({ rules: s.rules, summary, birthday: person.birthday, earns: person.earns, now });
}
