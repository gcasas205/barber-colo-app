import { benefitLabel, type BenefitKind } from "@/modules/pricing";
import type { PriceDiscount } from "@/ui/PriceBreakdown";

// Spec 009, T7 (RF-23, RF-26): el precio de un turno con sus descuentos tal como lo muestran la agenda y la ficha de Colo. Va en un
// .ts común (sin "use client" ni "server-only") porque lo arman el servidor (`agenda-data`, `file-view`) y lo dibujan las pantallas:
// un componente del servidor no puede leer datos de un archivo "use client" (MEMORY.md).

/** Un renglón del detalle: lo que espera `PriceBreakdown`. */
export type PriceLine = PriceDiscount;

/**
 * El precio de un turno con descuento. `estimated`: todavía no se marcó (RN-06b, S-20: lo que se cobra se calcula al marcar Asistió);
 * `false` en un turno Asistió, donde es lo cobrado.
 */
export type TurnoPrice = {
  baseCents: number;
  discounts: PriceLine[];
  finalCents: number;
  /** La suma de los porcentajes de cada beneficio (RN-21: se suman). */
  totalPercent: number;
  estimated: boolean;
};

/** Un descuento tal como lo guarda la liquidación (`settlement_discounts`) o lo calcula `settle`. */
export type DiscountDetail = { kind: string; n: number | null; percent: number; amountCents: number };

/**
 * El nombre de cada beneficio. Los tipos son un `check` de la base; uno desconocido (no debería pasar) se llama "Descuento" y no
 * rompe la agenda.
 */
export function priceLines(details: readonly DiscountDetail[]): PriceLine[] {
  return details.map((d) => {
    let label = "Descuento";
    try {
      label = benefitLabel(d.kind as BenefitKind, d.n);
    } catch {
      // se queda "Descuento"
    }
    return { label, percent: d.percent, amountCents: d.amountCents };
  });
}

/** `null` si no hay descuentos: la tarjeta muestra el precio base de siempre. */
export function turnoPrice(q: { baseCents: number; finalCents: number; details: readonly DiscountDetail[] }, estimated: boolean): TurnoPrice | null {
  if (q.details.length === 0) return null;
  return {
    baseCents: q.baseCents,
    finalCents: q.finalCents,
    discounts: priceLines(q.details),
    totalPercent: q.details.reduce((sum, d) => sum + d.percent, 0),
    estimated,
  };
}
