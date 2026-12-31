import type { Actor } from "@/modules/identity";
import {
  benefitLabel,
  benefitsSnapshot,
  estimateFromSnapshot,
  type BenefitKind,
  type BenefitsSnapshot,
  type LoyaltyData,
  type Settled,
  type SnapshotInput,
} from "@/modules/pricing";
import { localDateOf, monthName, type LocalDate } from "@/shared/kernel";
import type { PriceDiscount } from "@/ui/PriceBreakdown";

/**
 * Spec 009, T6: la composición del estimado de descuento (Reservar, RF-24; Inicio, RF-23) y el armado de las personas para
 * la foto de beneficios. Todo es lógica de pantalla: las reglas viven en `@/modules/pricing` (`estimateFromSnapshot`) y esto
 * solo las pone en palabras. El estimado **no es lo que se cobra** (S-20): lo definitivo se calcula al marcar Asistió.
 */

// ── Quién entra en la foto (RF-6, mitad cliente) ──────────────────────────────────────────────────────────────────

type Birthday = { day: number; month: number };

/**
 * Las personas de la cuenta de la sesión para `benefitsSnapshot`: el propio cliente y sus personas a cargo, y nadie más. No
 * recibe un `customerId` de afuera (ni de la dirección): solo el actor y lo que ya cargó la pantalla de él. Una cuenta con
 * sesión acumula; un invitado no (D-12) y, sin datos cargados, aparece con id vacío (la foto lo deja afuera).
 */
export function benefitPeople(actor: Actor, self: { birthday: Birthday | null } | null, dependents: { id: string; birthday: Birthday | null }[]): SnapshotInput[] {
  if (actor.kind !== "customer" && actor.kind !== "guest") return [];
  const earns = actor.kind === "customer";
  return [
    { customerId: actor.customerId ?? "", earns, birthday: self?.birthday ?? null },
    ...dependents.map((d) => ({ customerId: d.id, earns, birthday: d.birthday })),
  ];
}

const errorCode = (e: unknown) => String((e as { code?: unknown } | null)?.code ?? (e instanceof Error ? e.name : "ERROR"));

/**
 * Las 2 consultas de Inicio y Reservar (reglas y resumen de visitas; un invitado, solo las reglas). Si la lectura falla,
 * devuelve `null`: la pantalla sigue sin la tarjeta ni el estimado (no se pierde el turno ni la reserva). `onError` recibe solo el
 * código del error: nada de nombres, cumpleaños ni montos en los registros (RNF-7).
 */
export async function loadBenefits(
  data: Pick<LoyaltyData, "activeRules" | "visitSummaries">,
  people: SnapshotInput[],
  now: Date,
  onError?: (code: string) => void,
): Promise<BenefitsSnapshot | null> {
  try {
    return await benefitsSnapshot(data, people, now);
  } catch (e) {
    onError?.(errorCode(e));
    return null;
  }
}

// ── El estimado ───────────────────────────────────────────────────────────────────────────────────────────────────

export type DiscountEstimate = {
  baseCents: number;
  finalCents: number;
  discountCents: number;
  /** La suma de los porcentajes de cada beneficio (RN-21: se suman). */
  totalPercent: number;
  /** Un renglón por beneficio, con su monto: lo que muestra `PriceBreakdown`. */
  lines: PriceDiscount[];
};

/** «4.º corte de enero» (el del mes dice cuál mes), «Corte n.º 10», «Cumpleaños». */
function lineLabel(kind: BenefitKind, n: number | null, day: LocalDate): string {
  return kind === "nth_in_month" && n !== null ? `${n}.º corte de ${monthName(day)}` : benefitLabel(kind, n);
}

function toEstimate(settled: Settled, day: LocalDate): DiscountEstimate | null {
  if (settled.discounts.length === 0) return null;
  return {
    baseCents: settled.baseCents,
    finalCents: settled.finalCents,
    discountCents: settled.discountCents,
    totalPercent: settled.discounts.reduce((sum, d) => sum + d.percent, 0),
    lines: settled.discounts.map((d) => ({ label: lineLabel(d.kind, d.n, day), percent: d.percent, amountCents: d.amountCents })),
  };
}

/**
 * El descuento que le correspondería a `customerId` en el día `day` (RF-23, RF-24), calculado en el dispositivo con la foto: sin
 * foto, sin la persona (invitado, otra cuenta) o sin descuento da `null` y la pantalla muestra solo el precio.
 */
export function dayEstimate(
  snapshot: BenefitsSnapshot | null,
  customerId: string,
  q: { countsForBenefits: boolean; basePriceCents: number; day: LocalDate },
): DiscountEstimate | null {
  if (!snapshot) return null;
  const settled = estimateFromSnapshot(snapshot, customerId, { countsForBenefits: q.countsForBenefits, basePriceCents: q.basePriceCents, date: q.day });
  return settled ? toEstimate(settled, q.day) : null;
}

/** Lo que agrega el resumen de Reservar: el descuento estimado, o el aviso de que el servicio no suma (RF-24). */
export type ReservarEstimate = { kind: "discount"; estimate: DiscountEstimate } | { kind: "not_counted" } | null;

/**
 * RF-24, caso 40: apenas hay persona, servicio y **día** (el horario no hace falta: el descuento es el mismo para todos los de
 * un día). Al reprogramar, el llamador pasa el precio congelado del turno. Sin día, sin foto, sin beneficios activos o para
 * quien no acumula: nada (solo el precio).
 */
export function reservarEstimate(
  snapshot: BenefitsSnapshot | null,
  q: { customerId: string; countsForBenefits: boolean; basePriceCents: number; day: LocalDate | null },
): ReservarEstimate {
  if (!snapshot || q.day === null || snapshot.rules.length === 0) return null;
  if (!snapshot.people.some((p) => p.customerId === q.customerId)) return null;
  if (!q.countsForBenefits) return { kind: "not_counted" };
  const estimate = dayEstimate(snapshot, q.customerId, { countsForBenefits: true, basePriceCents: q.basePriceCents, day: q.day });
  return estimate ? { kind: "discount", estimate } : null;
}

/** RF-23: el estimado del próximo turno de Inicio, con el precio congelado del turno y su día en hora de Buenos Aires. */
export function turnoEstimate(
  snapshot: BenefitsSnapshot | null,
  turno: { customerId: string; countsForBenefits: boolean; priceCents: number; start: number },
): DiscountEstimate | null {
  return dayEstimate(snapshot, turno.customerId, {
    countsForBenefits: turno.countsForBenefits,
    basePriceCents: turno.priceCents,
    day: localDateOf(new Date(turno.start)),
  });
}

const lower = (label: string) => label.charAt(0).toLowerCase() + label.slice(1);

/**
 * «10 % de descuento: 4.º corte de enero.» y, con varios, «25 % de descuento: 4.º corte de enero (10 %) y corte n.º 10 (15 %).»
 * (mayúscula solo al inicio de la frase).
 */
export function discountSentence(e: DiscountEstimate): string {
  const head = `${e.totalPercent} % de descuento:`;
  if (e.lines.length === 1) return `${head} ${lower(e.lines[0]!.label)}.`;
  const items = e.lines.map((l) => `${lower(l.label)} (${l.percent} %)`);
  return `${head} ${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}.`;
}

/** «Colo marca tu turno» / «Colo marca el turno de Tomi»: el estimado no es lo que se cobra (S-20, RN-06b). */
export function confirmNote(forName: string | null): string {
  return `Colo marca ${forName ? `el turno de ${forName}` : "tu turno"}`;
}
