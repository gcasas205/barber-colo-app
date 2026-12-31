import { confirmView, isActiveStatus, type ActiveStatus, type Appointment } from "@/modules/appointments";
import { toConfirmViewMs, type ConfirmViewMs } from "../_reservar/confirm-view";

/** El turno tal como lo muestra la pantalla (fechas en milisegundos). */
export type TurnoView = {
  id: string;
  /** Para quién es (spec 004b): el propio cliente o una persona a cargo. */
  customerId: string;
  customerName: string;
  isSelf: boolean;
  serviceId: string;
  serviceName: string;
  start: number;
  end: number;
  status: ActiveStatus;
  priceCents: number;
  /** Spec 009 (RF-23, RF-24): si el servicio suma para los beneficios (lo trae `base()` sin otra consulta). */
  countsForBenefits: boolean;
  customerReschedules: number;
  bookedAt: number;
  /** Spec 007: cuándo salió el pedido de confirmación (null: todavía no) y si ya avisó "Voy igual". */
  confirmationRequestedAt: number | null;
  lateConfirmed: boolean;
};

/** "Tomi (demo)" → "Tomi": la marca de prueba no se muestra en los turnos. */
export const displayName = (name: string) => name.replace(/ \(demo\)$/, "");

export function toTurnoView(a: Appointment, isSelf: boolean): TurnoView | null {
  if (!isActiveStatus(a.status)) return null;
  return {
    id: a.id,
    customerId: a.customerId,
    customerName: displayName(a.customerName),
    isSelf,
    serviceId: a.serviceId,
    serviceName: a.serviceName,
    start: a.start.getTime(),
    end: a.end.getTime(),
    status: a.status,
    priceCents: a.priceCents,
    countsForBenefits: a.serviceCountsForBenefits ?? false,
    customerReschedules: a.customerReschedules,
    bookedAt: a.bookedAt.getTime(),
    confirmationRequestedAt: a.confirmationRequestedAt?.getTime() ?? null,
    lateConfirmed: !!a.lateConfirmedAt,
  };
}

/**
 * Spec 007 (RF-11 a RF-13): la confirmación con la hora del dispositivo (corregida con la del servidor), así la
 * ventana se abre y se cierra sin recargar la pantalla.
 */
export function turnoConfirm(t: TurnoView, now: Date): ConfirmViewMs {
  const date = (ms: number) => new Date(ms);
  return toConfirmViewMs(
    confirmView(
      {
        status: t.status,
        start: date(t.start),
        end: date(t.end),
        slotSetAt: date(t.bookedAt),
        reminderSentAt: null,
        confirmationRequestedAt: t.confirmationRequestedAt === null ? null : date(t.confirmationRequestedAt),
        lateConfirmedAt: null,
      },
      now,
    ),
  );
}
