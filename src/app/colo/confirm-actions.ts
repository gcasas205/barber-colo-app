"use server";

import { keepAppointment, releaseAppointment, whatsappNudge } from "@/modules/appointments";
import { appointmentsDeps } from "@/server/appointments";
import { getActor } from "@/server/auth/actor";
import { requestLinkIssuer } from "@/server/links";
import { whatsappHref } from "../_reservar/whatsapp";
import type { AgendaResult } from "./agenda-actions";
import type { ShareResult } from "./manual-types";

// Spec 007, T7: lo que Colo decide desde la agenda. La autorización (solo el barbero) está en cada caso de uso.

const MESSAGES: Record<string, string> = {
  STARTED: "El turno ya empezó: marcá si vino o no.",
  NOT_UNCONFIRMED: "Ese turno ya no está sin confirmar.",
  NOT_FOUND: "Ese turno ya no está.",
  ENDED: "Ese turno ya empezó o terminó.",
  NO_PHONE: "No tiene celular cargado.",
  NOT_ALLOWED: "No tenés permiso para hacer esto.",
};
const fail = (code: string) => ({ ok: false as const, error: MESSAGES[code] ?? "No pudimos guardar. Probá de nuevo." });

/** RF-17: Mantener. */
export async function keepTurnoAction(id: unknown): Promise<AgendaResult> {
  if (typeof id !== "string") return fail("TRY_AGAIN");
  const r = await keepAppointment(appointmentsDeps(), await getActor(), id, new Date());
  return r.ok ? { ok: true } : fail(r.error);
}

/** RF-18: Liberar (después de confirmarlo en pantalla). */
export async function releaseTurnoAction(id: unknown): Promise<AgendaResult> {
  if (typeof id !== "string") return fail("TRY_AGAIN");
  const r = await releaseAppointment(appointmentsDeps(), await getActor(), id, new Date());
  return r.ok ? { ok: true } : fail(r.error);
}

/** RF-6, RF-10: el mensaje de WhatsApp para recordar o pedir la confirmación (con el enlace si no tiene cuenta). */
export async function nudgeTurnoAction(id: unknown): Promise<ShareResult> {
  if (typeof id !== "string") return fail("TRY_AGAIN");
  const r = await whatsappNudge(appointmentsDeps(), await requestLinkIssuer(), await getActor(), id, new Date());
  return r.ok ? { ok: true, share: { href: whatsappHref(r.value.phone, r.value.text), text: r.value.text } } : fail(r.error);
}
