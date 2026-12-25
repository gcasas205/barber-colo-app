"use server";

import { cancelByLink, openLink, rescheduleByLink, type LinkRequest } from "@/modules/appointments";
import { appointmentsDeps } from "@/server/appointments";
import { queries } from "@/server/composition";
import { ipHash } from "@/server/customers";
import { instantFrom } from "../_sesion/input";
import { linkIssuer } from "@/server/links";
import type { ScheduleSnapshot } from "@/modules/schedule";
import { turnoOf, type CancelResult, type OpenResult, type RescheduleResult } from "./link-turno";

/**
 * Spec 005, T8: lo que hace la persona que abrió el enlace de su turno, sin sesión. El token llega en el cuerpo
 * del pedido (viaja después de `#` y nunca en la dirección), y se valida en cada acción (RF-14, RF-24).
 * El emisor se usa solo para buscar por hash: no arma enlaces, así que no necesita la dirección de la app.
 */
const links = () => linkIssuer("");

/** Un token de más de 200 caracteres no puede ser un token: ni se busca (ni se cuenta como intento). */
async function requestOf(token: unknown): Promise<LinkRequest | null> {
  return typeof token === "string" && token.length > 0 && token.length <= 200 ? { token, ipHash: await ipHash() } : null;
}

const INVALID = { ok: false, error: "INVALID" } as const;

/** RF-11, RF-14 a RF-16: el turno del enlace, o "no válido" (la misma respuesta en todos los casos). */
export async function openLinkAction(token: unknown): Promise<OpenResult> {
  const req = await requestOf(token);
  if (!req) return INVALID;
  const r = await openLink(appointmentsDeps(), links(), req, new Date());
  return r.ok ? { ok: true, turno: turnoOf(r.value) } : INVALID;
}

/** RF-12: cancelar. Tarde (menos de 4 h): primero se advierte (`confirmLate`). */
export async function cancelLinkAction(token: unknown, confirmLate: unknown): Promise<CancelResult> {
  const req = await requestOf(token);
  if (!req) return INVALID;
  const r = await cancelByLink(appointmentsDeps(), links(), req, confirmLate === true, new Date());
  if (r.ok) return { ok: true, late: r.value.late };
  if (r.error === "INVALID") return INVALID;
  return r.error === "CONFIRM_LATE" ? { ok: false, error: "CONFIRM_LATE", confirmLate: true } : { ok: false, error: r.error };
}

/** RF-12: cambiar el horario (hasta 2 veces); el enlace sigue siendo el mismo. */
export async function rescheduleLinkAction(token: unknown, start: unknown, confirmLate: unknown): Promise<RescheduleResult> {
  const req = await requestOf(token);
  const startAt = instantFrom(start);
  if (!req || !startAt) return INVALID;
  const r = await rescheduleByLink(appointmentsDeps(), links(), req, startAt, confirmLate === true, new Date());
  if (r.ok) return { ok: true, turno: turnoOf(r.value) };
  if (r.error === "INVALID") return INVALID;
  return r.error === "CONFIRM_LATE" ? { ok: false, error: "CONFIRM_LATE", confirmLate: true } : { ok: false, error: r.error };
}

/**
 * RF-12: la foto de la agenda para elegir el horario nuevo (la misma que usa Reservar: lo ocupado sin decir de
 * quién). Solo con un enlace que sirve.
 */
export async function scheduleLinkAction(token: unknown): Promise<{ ok: true; snapshot: ScheduleSnapshot } | { ok: false; error: "INVALID" }> {
  const req = await requestOf(token);
  if (!req) return INVALID;
  const now = new Date();
  const open = await openLink(appointmentsDeps(), links(), req, now);
  if (!open.ok) return INVALID;
  return { ok: true, snapshot: await queries().getScheduleSnapshot(now) };
}
