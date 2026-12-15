import "server-only";
import {
  barberNudge,
  canCorrect,
  canDecideUnconfirmed,
  canMark,
  getDayAgenda,
  tickHealth,
} from "@/modules/appointments";
import type { Actor } from "@/modules/identity";
import { appointmentsDeps } from "@/server/appointments";
import { queries } from "@/server/composition";
import { reachableAppointments } from "@/server/notifications";
import { addDays, instantAt, type LocalDate } from "@/shared/kernel";
import type { AgendaData } from "./AgendaScreen";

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
