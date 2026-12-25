import { dayStarts, type Interval } from "@/modules/schedule";
import { addDays, instantAt, localDateOf, type LocalDate } from "@/shared/kernel";
import type { Appointment, AppointmentsTx } from "./ports";

const MINUTE = 60_000;

/**
 * RF-9: ¿el servicio puede empezar en `start`? Se recalcula en el servidor con los datos de la base y el
 * mismo `dayStarts` que usa la pantalla. Para Colo (RF-25) no cuentan la anticipación mínima ni la ventana.
 */
export async function isOffered(
  tx: AppointmentsTx,
  q: { start: Date; serviceMinutes: number; now: Date; exclude: string | null; forBarber: boolean },
): Promise<boolean> {
  const date: LocalDate = localDateOf(q.start);
  const range = { start: instantAt(date, 0), end: instantAt(addDays(date, 1), 0) };
  const ctx = await tx.slotContext(range, q.exclude);
  const config = q.forBarber ? { ...ctx.config, minNoticeMinutes: 0, maxAdvanceDays: 3650 } : ctx.config;
  const starts = dayStarts({ date, ranges: ctx.ranges, config, serviceMinutes: q.serviceMinutes, occupations: ctx.occupations, now: q.now });
  return starts.some((s) => s.start.getTime() === q.start.getTime());
}

export const endOf = (start: Date, minutes: number): Interval => ({ start, end: new Date(start.getTime() + minutes * MINUTE) });

/**
 * Los horarios en que un servicio de `minutes` puede empezar un día. `exclude`: un turno que se está moviendo
 * (su horario cuenta libre y no se ofrece como destino). Colo (004, RF-25): sin anticipación mínima ni
 * ventana; el cliente desde el enlace (005, RF-12): con las reglas de la agenda.
 */
export async function slotStarts(
  tx: AppointmentsTx,
  q: { minutes: number; exclude: Appointment | null },
  date: LocalDate,
  now: Date,
  forBarber: boolean,
): Promise<{ start: Date; label: string }[]> {
  const ctx = await tx.slotContext({ start: instantAt(date, 0), end: instantAt(addDays(date, 1), 0) }, q.exclude ? q.exclude.id : null);
  const config = forBarber ? { ...ctx.config, minNoticeMinutes: 0, maxAdvanceDays: 3650 } : ctx.config;
  const starts = dayStarts({ date, ranges: ctx.ranges, config, serviceMinutes: q.minutes, occupations: ctx.occupations, now });
  const own = q.exclude?.start.getTime();
  return starts.filter((s) => s.start.getTime() !== own).map((s) => ({ start: s.start, label: s.label }));
}

/** Los horarios libres de un día para mover el turno `a` (sin el suyo). */
export function freeStarts(tx: AppointmentsTx, a: Appointment, date: LocalDate, now: Date, forBarber: boolean) {
  const minutes = Math.round((a.end.getTime() - a.start.getTime()) / MINUTE);
  return slotStarts(tx, { minutes, exclude: a }, date, now, forBarber);
}
