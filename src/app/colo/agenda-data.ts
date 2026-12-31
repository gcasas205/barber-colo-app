import "server-only";
import {
  barberNudge,
  canCorrect,
  canDecideUnconfirmed,
  canMark,
  getDayAgenda,
  isActiveStatus,
  tickHealth,
  type AgendaItem,
} from "@/modules/appointments";
import type { Actor } from "@/modules/identity";
import { estimateTurns, type LoyaltyData } from "@/modules/pricing";
import { appointmentsDeps } from "@/server/appointments";
import { queries } from "@/server/composition";
import { loyaltyData } from "@/server/loyalty";
import { reachableAppointments } from "@/server/notifications";
import { addDays, instantAt, type LocalDate } from "@/shared/kernel";
import type { AgendaData } from "./AgendaScreen";
import { turnoPrice, type TurnoPrice } from "./turno-price";

const errorCode = (e: unknown) => String((e as { code?: unknown } | null)?.code ?? (e instanceof Error ? e.name : "ERROR"));

/**
 * Spec 009, RF-23 y plan §5 (presupuesto: 3 sentencias sin importar cuántos turnos haya): el estimado de los turnos activos del día,
 * con `estimateTurns` (reglas, perfiles y resumen de visitas). El estimado **no es lo que se cobra** (S-20): lo definitivo se calcula al
 * marcar Asistió. Solo trae los turnos con descuento; si falla la lectura devuelve vacío y la tarjeta muestra el precio base (solo se
 * registra el código del error: nada de nombres ni montos, RNF-7).
 */
export async function agendaEstimates(items: readonly AgendaItem[], now: Date, data: LoyaltyData = loyaltyData()): Promise<Map<string, TurnoPrice>> {
  const result = new Map<string, TurnoPrice>();
  const turns = items
    // Solo los activos: el estimado se mira antes de marcar; después queda lo cobrado.
    .filter((a) => isActiveStatus(a.status))
    .map((a) => ({ turnId: a.id, customerId: a.customerId, countsForBenefits: a.serviceCountsForBenefits ?? false, basePriceCents: a.priceCents, start: a.start }));
  if (turns.length === 0) return result;
  try {
    for (const [id, settled] of await estimateTurns(data, turns, now)) {
      const price = turnoPrice({ baseCents: settled.baseCents, finalCents: settled.finalCents, details: settled.discounts }, true);
      if (price) result.set(id, price);
    }
  } catch (e) {
    console.warn("[beneficios] no se pudo calcular el estimado de la agenda:", errorCode(e));
    return new Map();
  }
  return result;
}

/** RF-26: un turno Asistió con descuento muestra base, descuento y final. `final = base − descuento` (RNF-3): la base es el precio del turno. */
export function attendedPrice(a: AgendaItem): TurnoPrice | null {
  if (a.status !== "attended" || a.finalPriceCents === null) return null;
  return turnoPrice({ baseCents: a.priceCents, finalCents: a.finalPriceCents, details: a.discounts ?? [] }, false);
}

/** Lo que muestra la agenda de un día (RF-21 a RF-26). Solo lee: no marca el día como visto. */
export async function agendaData(
  actor: Actor,
  day: LocalDate,
  now: Date,
): Promise<AgendaData | null> {
  const range = {
    start: instantAt(day, 0),
    end: instantAt(addDays(day, 1), 0),
  };
  const [agenda, blocks, health] = await Promise.all([
    getDayAgenda(appointmentsDeps(), actor, day, now),
    queries().blocksOn(range),
    tickHealth(appointmentsDeps(), actor, now),
  ]);
  if (!agenda.ok) return null;
  // RF-36 de la 006: quién recibe avisos en el celular (si falla, la agenda se ve igual, sin la marca).
  const reachable = await reachableAppointments(
    agenda.value.items.map((a) => a.id),
  ).catch(() => null);
  // Spec 009, RF-23: el estimado de los turnos activos (si falla, la agenda se ve igual, con el precio base).
  const estimates = await agendaEstimates(agenda.value.items, now);
  return {
    day,
    // Spec 008 (RF-22): todos los turnos del día, cada uno con su pestaña.
    turnos: agenda.value.items.map((a) => ({
      id: a.id,
      customerId: a.customerId,
      serviceName: a.serviceName,
      start: a.start.getTime(),
      end: a.end.getTime(),
      status: a.status,
      tab: a.tab,
      priceCents: a.priceCents,
      finalPriceCents: a.finalPriceCents,
      price: estimates.get(a.id) ?? attendedPrice(a),
      customer: a.customer,
      isNew: a.isNew,
      origin: a.origin,
      ...(reachable ? { reachable: reachable.has(a.id) } : {}),
      // Spec 007: Mantener/Liberar (RF-17 a RF-19) y el WhatsApp para clientes sin avisos (RF-6, RF-10). Sin el
      // dato de avisos no se ofrece (no se sabe si hace falta).
      canDecide: canDecideUnconfirmed(a, now).ok,
      // Spec 008: Asistió / No vino (RF-1) y Corregir dentro de las 48 h (RF-8).
      canMark: canMark(a, now).ok,
      canCorrect: canCorrect(a, now).ok,
      nudge: reachable
        ? barberNudge(
            {
              ...a,
              reachable: reachable.has(a.id),
              hasPhone: !!a.customer.phone,
            },
            now,
          )
        : null,
    })),
    blocks: blocks.map((b) => ({
      start: b.start.getTime(),
      end: b.end.getTime(),
      notice: b.notice,
      allDay:
        b.start.getTime() <= range.start.getTime() &&
        b.end.getTime() >= range.end.getTime(),
    })),
    counts: agenda.value.counts,
    current: agenda.value.current,
    unmarkedDays: agenda.value.unmarkedDays,
    newElsewhere: agenda.value.newElsewhere,
    // Spec 007, RF-29: el reloj no corrió en los últimos 5 min.
    tickStale: health.stale,
  };
}
