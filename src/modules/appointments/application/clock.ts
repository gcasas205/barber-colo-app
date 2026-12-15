import type { Actor } from "@/modules/identity";
import { addDays, type LocalDate } from "@/shared/kernel";
import { confirmationDeadline, dailyJobDay, dueAction, tickIsStale, type DueAction, type NoticeSettings } from "../domain/deadlines";
import { expireCore } from "./confirmation";
import type { Appointment, AppointmentsDeps, AppointmentsTx } from "./ports";

// Spec 007 (plan §4): los pasos que la 007 suma al reloj de cada minuto de la 006. Cada cambio se aplica una sola
// vez (marca en el turno + `skip locked`, `claimRun`) y avisa con `notify` en la misma transacción.

const DEFAULT_LIMIT = 50;
const agendaUrl = (day: LocalDate) => `/colo?dia=${day}`;

/** RF-29: la corrida de este minuto. */
export async function touchTick(deps: AppointmentsDeps, now: Date): Promise<void> {
  await deps.transaction((tx) => tx.touchTick(now));
}

/** RF-29: para la agenda de Colo. A otros no se les dice nada. */
export async function tickHealth(deps: AppointmentsDeps, actor: Actor, now: Date): Promise<{ stale: boolean }> {
  if (actor.kind !== "barber") return { stale: false };
  return { stale: tickIsStale(await deps.transaction((tx) => tx.lastTickAt()), now) };
}

/** RF-2: el recordatorio del día anterior (sin pedir confirmación). */
async function remind(tx: AppointmentsTx, a: Appointment, now: Date): Promise<boolean> {
  if (!(await tx.markReminded(a.id, now))) return false;
  await tx.addEvent({ appointmentId: a.id, at: now, actor: "system", actorUserId: null, kind: "reminder_sent", from: null, to: null, late: false, reason: null });
  await tx.notify(
    {
      recipient: { to: "customer", customerId: a.customerId, appointmentId: a.id },
      kind: "appointment_reminder",
      data: { serviceName: a.serviceName, start: a.start, priceCents: a.priceCents },
      appointmentId: a.id,
      actions: ["cancel"],
      url: "/turnos",
      expiresAt: a.start,
      dedupeKey: `appointment_reminder:${a.id}:${a.slotSetAt.getTime()}`,
    },
    now,
  );
  return true;
}

/** RF-7, RF-8: el pedido abre la ventana (30 min desde ahora, con tope en el inicio). */
async function requestConfirmation(tx: AppointmentsTx, a: Appointment, now: Date): Promise<boolean> {
  if (!(await tx.markConfirmationRequested(a.id, now))) return false;
  const until = confirmationDeadline({ start: a.start, confirmationRequestedAt: now })!;
  await tx.addEvent({ appointmentId: a.id, at: now, actor: "system", actorUserId: null, kind: "confirmation_requested", from: null, to: null, late: false, reason: null });
  await tx.notify(
    {
      recipient: { to: "customer", customerId: a.customerId, appointmentId: a.id },
      kind: "confirmation_request",
      data: { serviceName: a.serviceName, start: a.start, until },
      appointmentId: a.id,
      actions: ["confirm", "cancel"],
      url: "/turnos",
      expiresAt: until,
      urgent: true,
      dedupeKey: `confirmation_request:${a.id}:${now.getTime()}`,
    },
    now,
  );
  return true;
}

const APPLY: Record<DueAction, (tx: AppointmentsTx, a: Appointment, now: Date) => Promise<boolean>> = {
  remind,
  request_confirmation: requestConfirmation,
  expire: expireCore,
};
const COUNTER = { remind: "reminded", request_confirmation: "requested", expire: "expired" } as const;

export type DueCounts = { reminded: number; requested: number; expired: number; failed: number };

/** Lo que hizo un turno (o nada). Bloquea la fila con `skip locked`: si otra corrida lo tiene, lo saltea (caso 11). */
async function processOne(tx: AppointmentsTx, id: string, s: NoticeSettings, now: Date): Promise<DueAction | null> {
  const a = await tx.lockForDeadline(id);
  const action = a ? dueAction(a, s, now) : null;
  return action && (await APPLY[action](tx, a!, now)) ? action : null;
}

/**
 * RF-2 a RF-4, RF-7 a RF-9, RF-16, RF-27: recordatorios, pedidos y vencimientos. Cada turno en su transacción: uno
 * que falla se cuenta (y se informa a `onError` con el id) y no frena a los demás (RNF-3).
 */
export async function processDueActions(
  deps: AppointmentsDeps,
  now: Date,
  opts: { limit?: number; onError?: (id: string, e: unknown) => void } = {},
): Promise<DueCounts> {
  const [ids, settings] = await deps.transaction(async (tx) => [await tx.deadlineCandidates(now, opts.limit ?? DEFAULT_LIMIT), await tx.noticeSettings()] as const);
  const counts: DueCounts = { reminded: 0, requested: 0, expired: 0, failed: 0 };
  for (const id of ids) {
    try {
      const done = await deps.transaction((tx) => processOne(tx, id, settings, now));
      if (done) counts[COUNTER[done]] += 1;
    } catch (e) {
      counts.failed += 1;
      opts.onError?.(id, e);
    }
  }
  return counts;
}

/** Turnos activos del día y cuántos son de clientes sin avisos (D7-21). */
async function dayCounts(tx: AppointmentsTx, day: LocalDate) {
  const list = await tx.dayAppointments(day);
  const reachable = await tx.reachable(list.map((a) => a.id));
  return { list, unreachable: list.filter((a) => !reachable.has(a.id)).length };
}

/** RF-24, RF-25 (D7-12): el resumen del día a Colo, una vez por día y solo ese día; sin turnos, nada. */
async function dailySummary(tx: AppointmentsTx, day: LocalDate, now: Date): Promise<boolean> {
  if (!(await tx.claimRun("daily_summary", day))) return false;
  const { list, unreachable } = await dayCounts(tx, day);
  if (list.length === 0) return false;
  await tx.notify(
    {
      recipient: { to: "barber" },
      kind: "daily_summary",
      data: { count: list.length, start: list[0]!.start, unreachableCount: unreachable },
      appointmentId: null,
      url: agendaUrl(day),
      dedupeKey: `daily_summary:${day}`,
    },
    now,
  );
  return true;
}

/** RF-5: a la hora del recordatorio, un solo aviso a Colo con los turnos de mañana de clientes sin avisos. */
async function unreachableTomorrow(tx: AppointmentsTx, day: LocalDate, now: Date): Promise<boolean> {
  if (!(await tx.claimRun("unreachable_tomorrow", day))) return false;
  const tomorrow = addDays(day, 1);
  const { unreachable } = await dayCounts(tx, tomorrow);
  if (unreachable === 0) return false;
  await tx.notify(
    {
      recipient: { to: "barber" },
      kind: "unreachable_tomorrow",
      data: { unreachableCount: unreachable },
      appointmentId: null,
      url: agendaUrl(tomorrow),
      dedupeKey: `unreachable_tomorrow:${day}`,
    },
    now,
  );
  return true;
}

/** Corre un trabajo de día fijo si ya pasó su hora hoy (y no se hizo). */
async function runIfDue(deps: AppointmentsDeps, minute: number, now: Date, job: (tx: AppointmentsTx, day: LocalDate, now: Date) => Promise<boolean>) {
  const day = dailyJobDay(now, minute);
  return day && (await deps.transaction((tx) => job(tx, day, now))) ? 1 : 0;
}

/** RF-5, RF-24, RF-25: los avisos de día fijo. */
export async function runDailyJobs(deps: AppointmentsDeps, now: Date): Promise<{ summary: number; unreachable: number }> {
  const s = await deps.transaction((tx) => tx.noticeSettings());
  return {
    summary: await runIfDue(deps, s.dailySummaryMinute, now, dailySummary),
    unreachable: await runIfDue(deps, s.reminderMinute, now, unreachableTomorrow),
  };
}

