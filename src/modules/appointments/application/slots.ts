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
  const starts = await startsOn(tx, { date: localDateOf(q.start), minutes: q.serviceMinutes, exclude: q.exclude, now: q.now, forBarber: q.forBarber });
  return starts.some((s) => s.start.getTime() === q.start.getTime());
}

export const endOf = (start: Date, minutes: number): Interval => ({ start, end: new Date(start.getTime() + minutes * MINUTE) });

/**
 * Los horarios libres de un día para un servicio de `minutes` (sin el turno `exclude`). Colo (004, RF-25; 005,
 * RF-1): sin anticipación mínima ni ventana; el cliente: con las reglas de la agenda.
 */
export async function startsOn(
  tx: AppointmentsTx,
  q: { date: LocalDate; minutes: number; exclude: string | null; now: Date; forBarber: boolean },
): Promise<{ start: Date; label: string }[]> {
  const ctx = await tx.slotContext({ start: instantAt(q.date, 0), end: instantAt(addDays(q.date, 1), 0) }, q.exclude);
  const config = q.forBarber ? { ...ctx.config, minNoticeMinutes: 0, maxAdvanceDays: 3650 } : ctx.config;
  const starts = dayStarts({ date: q.date, ranges: ctx.ranges, config, serviceMinutes: q.minutes, occupations: ctx.occupations, now: q.now });
  return starts.map((s) => ({ start: s.start, label: s.label }));
}

/**
 * Los horarios libres de un día para mover el turno `a` (sin el suyo). Colo (004, RF-25): sin anticipación
 * mínima ni ventana; el cliente desde el enlace (005, RF-12): con las reglas de la agenda.
 */
export async function freeStarts(
  tx: AppointmentsTx,
  a: Appointment,
  date: LocalDate,
  now: Date,
  forBarber: boolean,
): Promise<{ start: Date; label: string }[]> {
  const minutes = Math.round((a.end.getTime() - a.start.getTime()) / MINUTE);
  const starts = await startsOn(tx, { date, minutes, exclude: a.id, now, forBarber });
  return starts.filter((s) => s.start.getTime() !== a.start.getTime());
}
