import type { BarberNotice } from "@/modules/appointments";
import { formatDayLong, localDateOf } from "@/shared/kernel";
import { hour, of } from "../_reservar/turno-text";
import { displayName } from "./turno-view";

/** El aviso de Colo (canceló o movió un turno) tal como lo muestra la pantalla (fechas en milisegundos). */
export type NoticeView = {
  eventId: string;
  kind: "cancelled" | "rescheduled";
  serviceName: string;
  fromStart: number;
  toStart: number | null;
  reason: string;
  /** Spec 004b, RF-14: de quién era el turno. */
  customerName: string;
  isSelf: boolean;
};

export function noticeViewOf(n: BarberNotice & { isSelf: boolean }): NoticeView {
  return {
    eventId: n.eventId,
    kind: n.kind,
    serviceName: n.serviceName,
    fromStart: n.fromStart.getTime(),
    toStart: n.toStart ? n.toStart.getTime() : null,
    reason: n.reason,
    customerName: displayName(n.customerName),
    isSelf: n.isSelf,
  };
}

/** "Colo canceló tu turno de Corte del jueves 26 de noviembre a las 16:00." (Inicio y la campanita dicen lo mismo.) */
export function noticeText(n: NoticeView): string {
  return n.kind === "cancelled"
    ? `Colo canceló ${of(n)} de ${n.serviceName} del ${formatDayLong(localDateOf(new Date(n.fromStart)))} a las ${hour(n.fromStart)}.`
    : `Colo pasó ${of(n)} de ${n.serviceName} al ${formatDayLong(localDateOf(new Date(n.toStart!)))} a las ${hour(n.toStart!)}.`;
}
