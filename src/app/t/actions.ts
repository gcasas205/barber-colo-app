"use server";

import { cancelByLink, confirmByLink, openLink, rescheduleByLink, type LinkRequest, type LinkView } from "@/modules/appointments";
import { appointmentsDeps } from "@/server/appointments";
import { queries } from "@/server/composition";
import { ipHash } from "@/server/customers";
import { linkIssuer } from "@/server/links";
import { toLinkTurno, type LinkOpen } from "./link-view";

/**
 * Spec 005, RF-11 a RF-16: lo que hace la página del enlace. El token llega en el cuerpo (estaba después de `#`,
 * así que nunca está en la dirección ni en los logs: RNF-2) y no se guarda ni se registra en ningún lado.
 */
export type LinkResult<T> = { ok: true; value: T } | { ok: false; error: string; confirmLate?: true };

/** Lo que no es un token cuenta igual como intento fallido (RF-15): vacío no coincide con ninguno. */
const MAX_TOKEN = 200;
async function request(token: unknown): Promise<LinkRequest> {
  const t = typeof token === "string" && token.length <= MAX_TOKEN ? token : "";
  return { token: t, ipHash: await ipHash() };
}

/** Solo para buscar por hash: la dirección del enlace no hace falta. */
const links = () => linkIssuer("");

const fail = (error: string): LinkResult<never> =>
  error === "CONFIRM_LATE" ? { ok: false, error, confirmLate: true } : { ok: false, error };

/** Con la foto de la agenda solo si se puede cambiar el horario (el selector calcula en el dispositivo, como Reservar). */
async function opened(view: LinkView, now: Date): Promise<LinkOpen> {
  return { turno: toLinkTurno(view, now), snapshot: view.canReschedule ? await queries().getScheduleSnapshot(now) : null };
}

/** RF-11, RF-14 a RF-16. */
export async function openLinkAction(token: unknown): Promise<LinkResult<LinkOpen>> {
  const now = new Date();
  const r = await openLink(appointmentsDeps(), links(), await request(token), now);
  return r.ok ? { ok: true, value: await opened(r.value, now) } : fail(r.error);
}

/** RF-12: cancelar con los plazos de la 004 (si es tarde, primero se avisa). */
export async function cancelLinkAction(token: unknown, confirmLate: unknown): Promise<LinkResult<{ late: boolean }>> {
  const r = await cancelByLink(appointmentsDeps(), links(), await request(token), confirmLate === true, new Date());
  return r.ok ? r : fail(r.error);
}

/** RF-12: cambiar el horario (hasta 2 veces); el enlace sigue siendo el mismo. */
export async function rescheduleLinkAction(token: unknown, start: unknown, confirmLate: unknown): Promise<LinkResult<LinkOpen>> {
  if (typeof start !== "number" || !Number.isSafeInteger(start) || start <= 0) return fail("TRY_AGAIN");
  const now = new Date();
  const r = await rescheduleByLink(appointmentsDeps(), links(), await request(token), new Date(start), confirmLate === true, now);
  return r.ok ? { ok: true, value: await opened(r.value, now) } : fail(r.error);
}

/** Spec 007, RF-30 y RF-31: confirmar en la ventana o, tarde, "Voy igual". Devuelve el turno como quedó. */
export async function confirmLinkAction(token: unknown): Promise<LinkResult<LinkOpen>> {
  const now = new Date();
  const req = await request(token);
  const r = await confirmByLink(appointmentsDeps(), links(), req, now);
  if (!r.ok) return fail(r.error);
  const view = await openLink(appointmentsDeps(), links(), req, now);
  return view.ok ? { ok: true, value: await opened(view.value, now) } : fail(view.error);
}
