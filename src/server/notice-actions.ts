import "server-only";
import { approveBooking, confirmAppointment, firstName, keepAppointment, type AppointmentsDeps } from "@/modules/appointments";
import type { Actor } from "@/modules/identity";
import { useNoticeAction as consumeNoticeAction, relativeDay, type NoticeAction, type NoticeAudience, type NotificationsDeps } from "@/modules/notifications";
import { database } from "@/shared/db/client";
import { formatMinute, localDateOf, minuteOfDayOf } from "@/shared/kernel";
import { appointmentsDeps } from "./appointments";
import { notificationsDeps } from "./notifications";

/** Plan §4: lo que recibe el handler de una acción directa (ya verificada y marcada como usada, RF-40). */
export type ActionContext = { action: NoticeAction; userId: string; audience: NoticeAudience; appointmentId: string; now: Date };
export type ActionOutcome =
  | { done: true; title: string; body: string; url: string } // se muestra como notificación de resultado
  | { done: false; url: string }; // no cambió nada: se abre la app ahí
export type ActionHandler = (ctx: ActionContext) => Promise<ActionOutcome>;

const at = (start: Date) => `las ${formatMinute(minuteOfDayOf(start))}`;
/** "de hoy", "de mañana" o "del jueves 17". */
const ofDay = (start: Date, now: Date) => {
  const day = relativeDay(start, now);
  return day.startsWith("el ") ? `del ${day.slice(3)}` : `de ${day}`;
};

/** Como los avisos a Colo: "las 16:00" si es hoy; si no, "las 00:15 de mañana". */
const barberWhen = (start: Date, now: Date) => (relativeDay(start, now) === "hoy" ? at(start) : `${at(start)} ${ofDay(start, now)}`);

/**
 * Spec 007: el cliente de la cuenta (o el invitado) del usuario que tocó "Confirmar". El token y el celular ya los
 * verificó la 006; la autorización sobre el turno la hace el caso de uso, igual que en la pantalla (RNF-6).
 */
export async function actorForNotice(userId: string): Promise<Actor | null> {
  const db = database();
  const holder = await db
    .selectFrom("app.customers")
    .select("id")
    .where("account_user_id", "=", userId)
    .where("role", "=", "holder")
    .where("anonymized_at", "is", null)
    .executeTakeFirst();
  if (holder) return { kind: "customer", userId, customerId: holder.id, profileComplete: true, demo: false };
  const guest = await db.selectFrom("app.guest_devices").select("customer_id").where("auth_user_id", "=", userId).executeTakeFirst();
  return guest ? { kind: "guest", userId, customerId: guest.customer_id } : null;
}

/** RF-11: "Confirmar" en la ventana. Tarde, empezado o ya confirmado: no cambia nada y abre la app (RF-39). */
export function confirmHandler(deps: () => AppointmentsDeps, actorOf: (userId: string) => Promise<Actor | null>): ActionHandler {
  return async ({ userId, appointmentId, now }) => {
    const actor = await actorOf(userId);
    const r = actor ? await confirmAppointment(deps(), actor, appointmentId, now, { acceptLate: false }) : null;
    if (!r?.ok || !r.value.changed) return { done: false, url: "/turnos" };
    const turn = r.value.forName ? `el turno de ${r.value.forName}` : "tu turno";
    return { done: true, title: "Listo", body: `Confirmaste ${turn} ${ofDay(r.value.start, now)} a ${at(r.value.start)}.`, url: "/turnos" };
  };
}

/** RF-17: "Mantener" de Colo. Empezado o ya decidido: abre la agenda (RF-19). */
export function keepHandler(deps: () => AppointmentsDeps): ActionHandler {
  return async ({ userId, appointmentId, now }) => {
    const r = await keepAppointment(deps(), { kind: "barber", userId, demo: false }, appointmentId, now);
    if (!r.ok) return { done: false, url: "/colo" };
    const when = barberWhen(r.value.start, now);
    return { done: true, title: "Listo", body: `Mantuviste el turno de ${firstName(r.value.personName)} de ${when}.`, url: `/colo?dia=${localDateOf(r.value.start)}` };
  };
}

/** Spec 008, RF-32: "Aprobar" de Colo. Vencida (la rechaza, caso 24) o ya decidida: abre la agenda de ese día. */
export function approveHandler(deps: () => AppointmentsDeps): ActionHandler {
  return async ({ userId, appointmentId, now }) => {
    const actor: Actor = { kind: "barber", userId, demo: false };
    const r = await approveBooking(deps(), actor, appointmentId, now);
    if (!r.ok) {
      const a = await deps().transaction((tx) => tx.get(appointmentId));
      return { done: false, url: a ? `/colo?dia=${localDateOf(a.start)}` : "/colo" };
    }
    const when = barberWhen(r.value.start, now);
    return { done: true, title: "Listo", body: `Aprobaste el turno de ${firstName(r.value.personName)} de ${when}.`, url: `/colo?dia=${localDateOf(r.value.start)}` };
  };
}

/**
 * Plan §4 (RF-43): acciones directas de la notificación. "Cancelar turno" es "open" y no pasa por acá (DA-2). La
 * 007 suma `confirm` y `keep`; la 008, `approve`. `release` y `reject` son "open" (DA-3): nunca tienen handler.
 */
export const NOTICE_ACTIONS: Partial<Record<NoticeAction, ActionHandler>> = {
  confirm: confirmHandler(appointmentsDeps, actorForNotice),
  keep: keepHandler(appointmentsDeps),
  approve: approveHandler(appointmentsDeps),
};

/**
 * La misma respuesta para cualquier rechazo (token inválido, usado, vencido, de otro celular o sin handler): no
 * revela cuál. Sin `url`, el service worker abre la pantalla del aviso (el turno, RF-39).
 */
export const REJECTED = { done: false } as const;
export type ActionResponse = ActionOutcome | typeof REJECTED;

const codeOf = (e: unknown) => String((e as { code?: unknown } | null)?.code ?? (e instanceof Error ? e.name : "ERROR"));

/** RF-39, RF-40: verifica el token, marca la acción usada (una vez) y corre su handler. */
export async function runNoticeAction(
  input: { token: string; endpoint: string },
  now: Date,
  deps: NotificationsDeps = notificationsDeps(),
  registry: Partial<Record<NoticeAction, ActionHandler>> = NOTICE_ACTIONS,
): Promise<ActionResponse> {
  // Alias: no es un hook de React (el nombre confunde a ESLint).
  const used = await consumeNoticeAction(deps, input.token, input.endpoint, now);
  if (!used.ok) return REJECTED;
  const handler = registry[used.value.action];
  if (!handler) return REJECTED;
  try {
    return await handler({ ...used.value, now });
  } catch (e) {
    console.warn("[avisos] falló una acción de la notificación:", codeOf(e));
    return REJECTED;
  }
}
