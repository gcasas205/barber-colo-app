import { err, ok, type LocalDate, type Result } from "@/shared/kernel";
import { firstName, LINK_POLICY, linkIsValid } from "../domain/link";
import { changeTiming, customerCanReschedule, type AppointmentStatus } from "../domain/policy";
import { cancelCore, rescheduleCore, type ChangeError } from "./changes";
import type { Appointment, AppointmentsDeps, AppointmentsTx, LinkIssuer } from "./ports";
import { freeStarts } from "./slots";

const MINUTE = 60_000;
const INVALID = err("INVALID" as const);

/** Lo que llega de la página del enlace: el token (después de `#`) y el hash de la IP (nunca la IP). */
export type LinkRequest = { token: string; ipHash: string };

/** Spec 005, RF-11 y RF-16: lo que ve quien abre el enlace. Sin celular ni historial (RNF-2). */
export type LinkView = {
  firstName: string;
  serviceName: string;
  start: Date;
  end: Date;
  status: AppointmentStatus;
  priceCents: number;
  /** RF-12: todavía puede cambiarlo (no empezó y no llegó a 2 cambios). */
  canReschedule: boolean;
  /** Cancelar o cambiar ahora sería tarde (menos de 4 h): la página lo advierte antes. */
  changeIsLate: boolean;
  /** RF-16: la última vez que Colo lo movió, con su motivo. */
  notice: { fromStart: Date; toStart: Date; reason: string } | null;
};

/**
 * RF-14 y RF-15: el turno activo (con la fila bloqueada) del enlace, o null. Con 20 fallos en 10 minutos desde
 * esa conexión no se busca nada. Inventado, de nadie, cancelado, terminado o de un cliente vinculado: la misma
 * respuesta, y se anota el fallo.
 */
async function resolve(tx: AppointmentsTx, links: LinkIssuer, req: LinkRequest, now: Date): Promise<Appointment | null> {
  const after = new Date(now.getTime() - LINK_POLICY.windowMinutes * MINUTE);
  if ((await tx.countLinkFailures(req.ipHash, after)) >= LINK_POLICY.failuresPerWindow) return null;
  const hash = links.hash(req.token);
  const found = hash ? await tx.findByLinkHash(hash) : null;
  const a = found ? await tx.get(found.id) : null;
  if (a && linkIsValid({ status: a.status, end: a.end, linked: found!.linked }, now)) return a;
  await tx.recordLinkFailure(req.ipHash, now);
  return null;
}

async function viewOf(tx: AppointmentsTx, a: Appointment, now: Date): Promise<LinkView> {
  return {
    firstName: firstName(a.customerName),
    serviceName: a.serviceName,
    start: a.start,
    end: a.end,
    status: a.status,
    priceCents: a.priceCents,
    canReschedule: customerCanReschedule(a, now).ok,
    changeIsLate: changeTiming(a, now) === "late",
    notice: await tx.lastBarberMove(a.id),
  };
}

/** Spec 005, RF-11, RF-14 a RF-16: abrir el enlace. */
export async function openLink(deps: AppointmentsDeps, links: LinkIssuer, req: LinkRequest, now: Date): Promise<Result<LinkView, "INVALID">> {
  return deps.transaction(async (tx) => {
    const a = await resolve(tx, links, req, now);
    return a ? ok(await viewOf(tx, a, now)) : INVALID;
  });
}

/** Spec 005, RF-12: cancelar con los plazos de la 004. El enlace deja de servir. */
export async function cancelByLink(
  deps: AppointmentsDeps,
  links: LinkIssuer,
  req: LinkRequest,
  confirmLate: boolean,
  now: Date,
): Promise<Result<{ late: boolean }, "INVALID" | ChangeError>> {
  return deps.transaction(async (tx) => {
    const a = await resolve(tx, links, req, now);
    return a ? cancelCore(tx, a, null, confirmLate, now) : INVALID;
  });
}

/** Spec 005, RF-12: cambiar el horario con las reglas de la 004 (hasta 2 veces); el enlace sigue siendo el mismo. */
export async function rescheduleByLink(
  deps: AppointmentsDeps,
  links: LinkIssuer,
  req: LinkRequest,
  newStart: Date,
  confirmLate: boolean,
  now: Date,
): Promise<Result<LinkView, "INVALID" | ChangeError | "RESCHEDULE_LIMIT" | "SLOT_TAKEN">> {
  return deps.transaction(async (tx) => {
    await tx.lockScheduleShared();
    const a = await resolve(tx, links, req, now);
    if (!a) return INVALID;
    const moved = await rescheduleCore(tx, a, null, newStart, confirmLate, now);
    return moved.ok ? ok(await viewOf(tx, moved.value, now)) : moved;
  });
}

/** Spec 005, RF-12: los horarios libres de un día para cambiar el turno (reglas del cliente, sin el suyo). */
export async function linkFreeStarts(
  deps: AppointmentsDeps,
  links: LinkIssuer,
  req: LinkRequest,
  date: LocalDate,
  now: Date,
): Promise<Result<{ start: Date; label: string }[], "INVALID">> {
  return deps.transaction(async (tx) => {
    const a = await resolve(tx, links, req, now);
    if (!a) return INVALID;
    return ok(await freeStarts(tx, a, date, now, false));
  });
}
