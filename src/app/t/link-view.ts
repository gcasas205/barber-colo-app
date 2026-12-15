import type { AppointmentStatus, ConfirmView, LinkView } from "@/modules/appointments";
import type { ScheduleSnapshot } from "@/modules/schedule";
import type { AppointmentStatus as StatusMarkKind } from "@/ui/StatusMark";

/** Spec 005, RF-11 y RF-16: el turno del enlace tal como viaja a la página (fechas en milisegundos). */
export type LinkTurno = {
  firstName: string;
  serviceName: string;
  start: number;
  end: number;
  status: AppointmentStatus;
  priceCents: number;
  canReschedule: boolean;
  changeIsLate: boolean;
  /** Ya llegó la hora de inicio: no se cambia ni se cancela desde el enlace (reglas de la 004). */
  started: boolean;
  notice: { kind: "rescheduled"; fromStart: number; toStart: number; reason: string } | { kind: "cancelled"; reason: string } | { kind: "released" } | null;
  /** Spec 007, RF-30 y RF-31: la confirmación del turno. */
  confirm: ConfirmViewMs;
};

/** `ConfirmView` del dominio con las fechas en milisegundos. */
export type ConfirmViewMs = { kind: "too_early"; at: number } | { kind: "open"; until: number } | { kind: "late" } | { kind: "confirmed" } | null;

export function toConfirmViewMs(c: ConfirmView): ConfirmViewMs {
  if (c?.kind === "too_early") return { kind: "too_early", at: c.at.getTime() };
  if (c?.kind === "open") return { kind: "open", until: c.until.getTime() };
  return c;
}

/** Lo que devuelve abrir el enlace: el turno y, si se puede cambiar, la foto de la agenda para elegir horario. */
export type LinkOpen = { turno: LinkTurno; snapshot: ScheduleSnapshot | null };

export function toLinkTurno(v: LinkView, now: Date): LinkTurno {
  const n = v.notice;
  return {
    firstName: v.firstName,
    serviceName: v.serviceName,
    start: v.start.getTime(),
    end: v.end.getTime(),
    status: v.status,
    priceCents: v.priceCents,
    canReschedule: v.canReschedule,
    changeIsLate: v.changeIsLate,
    started: now.getTime() >= v.start.getTime(),
    notice:
      n?.kind === "rescheduled"
        ? { kind: "rescheduled", fromStart: n.fromStart.getTime(), toStart: n.toStart.getTime(), reason: n.reason }
        : n,
    confirm: toConfirmViewMs(v.confirm),
  };
}

/** El estado del turno con la marca de la interfaz (color, ícono y palabra). */
export const linkStatusMark = (s: AppointmentStatus): StatusMarkKind => (s === "reserved" ? "booked" : s);
