import { formatDayShort, type LocalDate } from "@/shared/kernel";
import { cap } from "../_reservar/turno-text";
import { noticeText, type NoticeView } from "../turnos/notice-view";

/**
 * Los avisos de la campanita del encabezado. El de Colo al cliente se descarta con "Entendido" (`dismiss`); lo demás no:
 * los turnos nuevos se van al ver el día y las vinculaciones por aprobar, cuando Colo decide.
 */
export type Aviso = {
  id: string;
  icon: "cancelled" | "moved" | "linked" | "new";
  title: string;
  detail: string | null;
  dismiss: { eventId: string } | null;
  /** Adónde lleva el "Ver" del aviso, si lleva a algún lado. */
  href: string | null;
};

export const avisoOfNotice = (n: NoticeView): Aviso => ({
  id: `turno-${n.eventId}`,
  icon: n.kind === "cancelled" ? "cancelled" : "moved",
  title: noticeText(n),
  detail: `Motivo: ${n.reason}`,
  dismiss: { eventId: n.eventId },
  href: null,
});

/** Una cuenta se registró con el celular de un cliente: Colo tiene que decidir si es la misma persona (2026-12-25). */
export const avisoOfPending = (n: { id: string; manualName: string }): Aviso => ({
  id: `vinculacion-${n.id}`,
  icon: "linked",
  title: `Una cuenta se registró con el celular de ${n.manualName}.`,
  detail: "Falta que decidas si es la misma persona.",
  dismiss: null,
  href: "/colo/clientes",
});

export const avisosOfNewDays = (days: { date: LocalDate; count: number }[]): Aviso[] =>
  days.map((d) => ({
    id: `nuevos-${d.date}`,
    icon: "new",
    title: `${cap(formatDayShort(d.date))}: ${d.count === 1 ? "1 turno nuevo" : `${d.count} turnos nuevos`}`,
    detail: null,
    dismiss: null,
    href: `/colo?dia=${d.date}`,
  }));

/** Con este evento una pantalla le avisa a la campanita que pida los avisos de nuevo (vio un día, resolvió algo). */
export const AVISOS_EVENT = "avisos:refresh";
export function refreshAvisos(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(AVISOS_EVENT));
}

export const badgeLabel = (count: number) => (count > 0 ? `Avisos, ${count} sin leer` : "Avisos");
export const badgeText = (count: number) => (count > 9 ? "9+" : String(count));

const PANEL_MAX = 384; // 24 rem
const MARGIN = 16;

/** Dónde abrir la ventana: debajo del botón, con el borde derecho alineado, sin salirse de la pantalla. */
export function popoverPosition(button: { bottom: number; right: number }, viewport: { width: number }): { top: number; left: number; width: number } {
  const width = Math.min(PANEL_MAX, viewport.width - 2 * MARGIN);
  const left = Math.min(Math.max(button.right - width, MARGIN), viewport.width - width - MARGIN);
  return { top: button.bottom + 8, left, width };
}
