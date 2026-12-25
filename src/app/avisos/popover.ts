const PANEL_MAX = 384; // 24 rem
const MARGIN = 16;

/** Dónde abrir la ventana de la campana: debajo del botón, con su borde derecho alineado, sin salirse de la pantalla. */
export function popoverPosition(button: { bottom: number; right: number }, viewport: { width: number }): { top: number; left: number; width: number } {
  const width = Math.min(PANEL_MAX, viewport.width - 2 * MARGIN);
  const left = Math.min(Math.max(button.right - width, MARGIN), viewport.width - width - MARGIN);
  return { top: button.bottom + 8, left, width };
}
