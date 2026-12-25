import { formatDayShort, type LocalDate } from "@/shared/kernel";
import { cap } from "../_reservar/turno-text";
import { noticeText, type NoticeView } from "../turnos/notice-view";

/**
 * Los avisos de la campanita del encabezado. Cada uno sabe cómo se descarta: `turno` (el aviso de Colo al cliente) o
 * `vinculacion` (la cuenta que se vinculó sola, para Colo). Los turnos nuevos no se descartan: se van al ver el día.
 */
export type Aviso = {
  id: string;
  icon: "cancelled" | "moved" | "linked" | "new";
  title: string;
  detail: string | null;
  dismiss: { via: "turno" | "vinculacion"; id: string } | null;
  /** Adónde lleva el "Ver" del aviso, si lleva a algún lado. */
  href: string | null;
};

export const avisoOfNotice = (n: NoticeView): Aviso => ({
  id: `turno-${n.eventId}`,
  icon: n.kind === "cancelled" ? "cancelled" : "moved",
  title: noticeText(n),
  detail: `Motivo: ${n.reason}`,
  dismiss: { via: "turno", id: n.eventId },
  href: null,
});

export const avisoOfLink = (n: { id: string; manualName: string; targetName: string }): Aviso => ({
  id: `vinculacion-${n.id}`,
  icon: "linked",
  title: `${n.manualName} creó su cuenta y quedó vinculado.`,
  detail: `Sus turnos pasaron a la cuenta de ${n.targetName}${n.targetName.endsWith(".") ? "" : "."}`,
  dismiss: { via: "vinculacion", id: n.id },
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
