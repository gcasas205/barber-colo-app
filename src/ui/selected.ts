/**
 * Estado «elegido» (servicio, día, horario, persona, opción de un grupo, pestaña): esmalte con texto claro.
 * - En oscuro el esmalte mide 1,27:1 sobre la chapa (y 1,41:1 sobre la porcelana): suma un anillo interior claro
 *   (`--tinta-sobre-esmalte-suave`, 9,59:1) para que se distinga sin depender del color.
 * - En contraste forzado (Windows alto contraste) desaparecen fondos y sombras: usa los colores del sistema.
 * Es la misma cadena que tenía `BookingView`; las pantallas nuevas importan esta.
 */
export const SELECTED =
  "bg-esmalte text-sobre-esmalte shadow-[var(--shadow-chapa-control)] dark:ring-2 dark:ring-inset dark:ring-sobre-esmalte-suave forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]";
