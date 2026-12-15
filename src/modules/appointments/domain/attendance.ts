import { compareLocalDate, err, localDateOf, ok, type LocalDate, type Result } from "@/shared/kernel";
import { ACTIVE_STATUSES, initialStatus, type ActiveStatus, type AppointmentStatus } from "./policy";

/** Reglas de asistencia y aprobación de la spec 008 (P-06, P-04, RF-8, RF-15). Fijas en esta spec (DA-5). */
export const ATTENDANCE_POLICY = {
  /** Plazo para corregir una marca, desde la primera (DA-4). */
  correctionHours: 48,
  /** Una reserva Por aprobar vence a esta distancia del inicio (RF-15). */
  approvalDecisionLeadMinutes: 60,
} as const;

/**
 * Todos los estados de un turno con los de la 007 (`unconfirmed`, `released`) y la 008. Se declaran acá mientras
 * `policy.ts` no los tenga (T1 de la 007 y T2 de la 008 los suman allá); después esta unión es `AppointmentStatus`.
 */
export type AttendanceStatus =
  | AppointmentStatus
  | "unconfirmed"
  | "released"
  | "pending_approval"
  | "rejected"
  | "attended"
  | "no_show";

/** Período de un turno, como `Interval` de Agenda (el dominio no importa otros módulos). */
type Period = { start: Date; end: Date };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Activos que se pueden marcar (DA-3): Por aprobar no, porque nunca empezó aceptado. */
// La 008 (T2) le saca "pending_approval" cuando lo sume a ACTIVE_STATUSES.
const MARKABLE: ReadonlySet<AttendanceStatus> = new Set<AttendanceStatus>(ACTIVE_STATUSES);
const isMarkable = (status: AttendanceStatus) => MARKABLE.has(status);

/** RF-1, RF-9 (DA-3): Reservado, Confirmado o Sin confirmar, desde el inicio inclusive y sin límite posterior. */
export function canMark(a: { status: AttendanceStatus; start: Date }, now: Date): Result<void, "NOT_STARTED" | "NOT_MARKABLE"> {
  if (!isMarkable(a.status)) return err("NOT_MARKABLE");
  return now.getTime() < a.start.getTime() ? err("NOT_STARTED") : ok(undefined);
}

/** RF-8 (DA-4): marcado y now <= primera marca + 48 h (en horas: nunca se suman días). */
export function canCorrect(
  a: { status: AttendanceStatus; markedAt: Date | null },
  now: Date,
): Result<void, "NOT_MARKED" | "CORRECTION_EXPIRED"> {
  if ((a.status !== "attended" && a.status !== "no_show") || a.markedAt === null) return err("NOT_MARKED");
  const deadline = a.markedAt.getTime() + ATTENDANCE_POLICY.correctionHours * HOUR;
  return now.getTime() > deadline ? err("CORRECTION_EXPIRED") : ok(undefined);
}

/** RF-15: Por aprobar y now >= inicio − 1 h (a la 1 h exacta ya venció). */
export function approvalExpired(a: { status: AttendanceStatus; start: Date }, now: Date): boolean {
  const deadline = a.start.getTime() - ATTENDANCE_POLICY.approvalDecisionLeadMinutes * MINUTE;
  return a.status === "pending_approval" && now.getTime() >= deadline;
}

/**
 * RF-13: estado al aprobar (`initialStatus` de la 004). Como aprobar exige que no haya vencido (más de 1 h antes),
 * en la práctica da Reservado; se deja por si cambian los plazos.
 */
export function statusOnApproval(start: Date, now: Date): ActiveStatus {
  return initialStatus(start, now);
}

function assertCents(cents: number): number {
  if (!Number.isInteger(cents) || cents < 0) throw new Error(`Monto inválido en centavos: ${cents}`);
  return cents;
}

/**
 * RF-2, RF-3 (P-17): precio base de la liquidación al marcar Asistió. Con el mismo servicio, el congelado al
 * reservar; con otro, el precio de hoy del servicio nuevo. Los descuentos los aplica `settle` (spec 009).
 */
export function attendanceBase(
  turn: { serviceId: string; priceCents: number },
  chosen: { id: string; priceCents: number } | null,
): { serviceChanged: boolean; basePriceCents: number } {
  const serviceChanged = chosen !== null && chosen.id !== turn.serviceId;
  return { serviceChanged, basePriceCents: assertCents(serviceChanged ? chosen.priceCents : turn.priceCents) };
}

export type AgendaTab = "upcoming" | "attended" | "cancelled_or_no_show";

const TAB: Readonly<Record<AttendanceStatus, AgendaTab>> = {
  pending_approval: "upcoming",
  reserved: "upcoming",
  confirmed: "upcoming",
  unconfirmed: "upcoming",
  attended: "attended",
  cancelled: "cancelled_or_no_show",
  cancelled_late: "cancelled_or_no_show",
  released: "cancelled_or_no_show",
  rejected: "cancelled_or_no_show",
  no_show: "cancelled_or_no_show",
};

/** RF-22: Próximos, Atendidos o Cancelados y faltas. */
export function agendaTab(status: AttendanceStatus): AgendaTab {
  return TAB[status];
}

/** RF-25: el turno sin marcar en curso (inicio <= now < fin) más temprano; null si no hay. */
export function currentAppointment<T extends { status: AttendanceStatus } & Period>(items: readonly T[], now: Date): T | null {
  const t = now.getTime();
  const running = items.filter((i) => isMarkable(i.status) && i.start.getTime() <= t && t < i.end.getTime());
  return running.reduce<T | null>((best, i) => (best === null || i.start < best.start ? i : best), null);
}

/** RF-26: cantidad de turnos sin marcar por fecha local (Buenos Aires), de días anteriores a hoy, en orden. */
export function unmarkedByDay(
  items: readonly { status: AttendanceStatus; start: Date }[],
  now: Date,
): { date: LocalDate; count: number }[] {
  const today = localDateOf(now);
  const counts = new Map<LocalDate, number>();
  for (const i of items) {
    const date = localDateOf(i.start);
    if (isMarkable(i.status) && compareLocalDate(date, today) < 0) counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  return [...counts]
    .map(([date, count]) => ({ date, count }))
    .sort((a, b) => compareLocalDate(a.date, b.date));
}

/** RF-4 (P-17): los turnos que se superponen con el período nuevo (tocarse en el borde no cuenta), por inicio. */
export function overlapping<T extends Period>(period: Period, others: readonly T[]): T[] {
  return others
    .filter((o) => o.start < period.end && period.start < o.end)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}
