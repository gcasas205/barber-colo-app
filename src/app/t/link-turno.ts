import { APPOINTMENT_POLICY, type AppointmentStatus, type LinkView } from "@/modules/appointments";

/** Spec 005, T8: el turno del enlace tal como lo muestra la página (fechas en milisegundos). */
export type LinkNotice = { kind: "rescheduled"; fromStart: number; toStart: number; reason: string } | { kind: "cancelled"; reason: string };

export type LinkTurno = {
  firstName: string;
  serviceName: string;
  start: number;
  end: number;
  status: AppointmentStatus;
  priceCents: number;
  canReschedule: boolean;
  changeIsLate: boolean;
  notice: LinkNotice | null;
};

export function turnoOf(v: LinkView): LinkTurno {
  const n = v.notice;
  return {
    ...v,
    start: v.start.getTime(),
    end: v.end.getTime(),
    notice: n && (n.kind === "rescheduled" ? { ...n, fromStart: n.fromStart.getTime(), toStart: n.toStart.getTime() } : n),
  };
}

const ERRORS: Record<string, string> = {
  SLOT_TAKEN: "Ese horario se acaba de ocupar. Elegí otro.",
  RESCHEDULE_LIMIT: `Ya cambiaste este turno ${APPOINTMENT_POLICY.maxCustomerReschedules} veces. Para otro cambio, escribile a Colo.`,
  STARTED: "El turno ya empezó: no se puede cambiar desde acá. Escribile a Colo.",
};

/** Palabras para los errores de cambiar o cancelar desde el enlace (el código nunca se muestra). */
export const linkError = (code: string): string => (Object.hasOwn(ERRORS, code) ? ERRORS[code]! : "No pudimos completar el pedido. Probá de nuevo.");

/**
 * Lo que vuelve de las acciones del enlace. `error` es un código (la pantalla lo pasa a palabras con `linkError`);
 * `INVALID`: el enlace ya no sirve (y no se dice por qué).
 */
export type OpenResult = { ok: true; turno: LinkTurno } | { ok: false; error: "INVALID" };
export type CancelResult = { ok: true; late: boolean } | { ok: false; error: string; confirmLate?: true };
export type RescheduleResult = { ok: true; turno: LinkTurno } | { ok: false; error: string; confirmLate?: true };
