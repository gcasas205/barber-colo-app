const PANEL_MAX = 384; // 24 rem
const MARGIN = 16;

/** Dónde abrir la ventana de la campana: debajo del botón, con su borde derecho alineado, sin salirse de la pantalla. */
export function popoverPosition(button: { bottom: number; right: number }, viewport: { width: number }): { top: number; left: number; width: number } {
  const width = Math.min(PANEL_MAX, viewport.width - 2 * MARGIN);
  const left = Math.min(Math.max(button.right - width, MARGIN), viewport.width - width - MARGIN);
  return { top: button.bottom + 8, left, width };
}

/** Lo que mide la barra inferior del marco en el celular (64 px) más un margen, para que no tape el final de la ventana. */
const BOTTOM_BAR = 88;

/** Alto máximo de la ventana: 70 % de la pantalla, 34 rem, y nunca más de lo que hay entre el botón y la barra inferior. */
export const popoverMaxHeight = (top: number): string => `min(70dvh, 34rem, calc(100dvh - ${top + BOTTOM_BAR}px))`;
