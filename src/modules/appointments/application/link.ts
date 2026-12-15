import { err, ok, type LocalDate, type Result } from "@/shared/kernel";
import { firstName, LINK_POLICY, linkIsValid } from "../domain/link";
import { confirmView, type ConfirmView } from "../domain/deadlines";
import { changeTiming, customerCanReschedule, type AppointmentStatus } from "../domain/policy";
import { cancelCore, rescheduleCore, type ChangeError } from "./changes";
import { confirmCore, type ConfirmError, type ConfirmResult } from "./confirmation";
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
  /** RF-16: Colo lo movió (la última vez) o lo canceló, con su motivo. Spec 007: o lo liberó (RF-31). */
  notice:
    | { kind: "rescheduled"; fromStart: Date; toStart: Date; reason: string }
    | { kind: "cancelled"; reason: string }
    | { kind: "released" }
    | null;
  /** Spec 007, RF-30 y RF-31: la confirmación (antes de la ventana, abierta, tarde o confirmado). */
  confirm: ConfirmView;
  /** Spec 007, RF-13: ya avisó "Voy igual". */
  lateConfirmed: boolean;
};

type Found = { a: Appointment; linked: boolean } | null;

/**
 * RF-15: con 20 fallos en 10 minutos desde esa conexión no se busca nada ("BLOCKED", y no se anota). Si no, el
 * turno del token (con la fila bloqueada) o null.
 */
async function lookup(tx: AppointmentsTx, links: LinkIssuer, req: LinkRequest, now: Date): Promise<Found | "BLOCKED"> {
  const after = new Date(now.getTime() - LINK_POLICY.windowMinutes * MINUTE);
  if ((await tx.countLinkFailures(req.ipHash, after)) >= LINK_POLICY.failuresPerWindow) return "BLOCKED";
  const hash = links.hash(req.token);
  const found = hash ? await tx.findByLinkHash(hash) : null;
  const a = found ? await tx.get(found.id) : null;
  return a ? { a, linked: found!.linked } : null;
}

/**
 * RF-14: el turno activo del enlace, o null. Inventado, de nadie, cancelado, terminado o de un cliente vinculado:
 * la misma respuesta, y se anota el fallo.
 */
const isOpen = (found: Found, now: Date) => !!found && linkIsValid({ status: found.a.status, end: found.a.end, linked: found.linked }, now);

async function resolve(tx: AppointmentsTx, links: LinkIssuer, req: LinkRequest, now: Date): Promise<Appointment | null> {
  const found = await lookup(tx, links, req, now);
  if (found === "BLOCKED") return null;
  if (isOpen(found, now)) return found!.a;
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
    notice: await movedNotice(tx, a.id),
    confirm: confirmView(a, now),
    lateConfirmed: !!a.lateConfirmedAt,
  };
}

async function movedNotice(tx: AppointmentsTx, id: string): Promise<LinkView["notice"]> {
  const moved = await tx.lastBarberMove(id);
  return moved ? { kind: "rescheduled", ...moved } : null;
}

/**
 * RF-16 (cambio del 2026-12-02): si Colo canceló el turno, el enlace lo dice con el motivo hasta la hora de fin,
 * sin poder cambiarlo. Si lo canceló el cliente, el enlace ya no existe.
 */
async function closedByBarber(tx: AppointmentsTx, found: Found, now: Date): Promise<LinkView | null> {
  if (!found || found.linked || now.getTime() >= found.a.end.getTime()) return null;
  const { a } = found;
  let notice: LinkView["notice"] = null;
  if (a.status === "released") notice = { kind: "released" }; // spec 007, RF-31
  else if (a.status === "cancelled") {
    const reason = await tx.lastBarberCancel(a.id);
    notice = reason === null ? null : { kind: "cancelled", reason };
  }
  if (!notice) return null;
  return { firstName: firstName(a.customerName), serviceName: a.serviceName, start: a.start, end: a.end, status: a.status, priceCents: a.priceCents, canReschedule: false, changeIsLate: false, notice, confirm: null, lateConfirmed: false };
}

/** Spec 005, RF-11, RF-14 a RF-16: abrir el enlace. */
export async function openLink(deps: AppointmentsDeps, links: LinkIssuer, req: LinkRequest, now: Date): Promise<Result<LinkView, "INVALID">> {
  return deps.transaction(async (tx) => {
    const found = await lookup(tx, links, req, now);
    if (found === "BLOCKED") return INVALID;
    if (isOpen(found, now)) return ok(await viewOf(tx, found!.a, now));
    const closed = await closedByBarber(tx, found, now);
    if (closed) return ok(closed);
    await tx.recordLinkFailure(req.ipHash, now);
    return INVALID;
  });
}

/** Spec 007, RF-30 y RF-31: confirmar (o "Voy igual") desde el enlace, sin sesión. */
export async function confirmByLink(deps: AppointmentsDeps, links: LinkIssuer, req: LinkRequest, now: Date): Promise<Result<ConfirmResult, "INVALID" | ConfirmError>> {
  return deps.transaction(async (tx) => {
    const a = await resolve(tx, links, req, now);
    return a ? confirmCore(tx, a, null, null, now) : INVALID;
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
