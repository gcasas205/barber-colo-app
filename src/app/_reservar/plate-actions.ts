/**
 * Acciones de la chapa de esmalte de un turno (Inicio y el enlace /t). Sobre el esmalte:
 * - el botón es claro en los dos temas (porcelana con letra de esmalte, 12,13:1): la «chapa blanca» de las listas pasa
 *   a ser casi del color del esmalte en oscuro y el botón desaparecía;
 * - el foco es el anillo claro (`foco-esmalte`): el rojo poste mide 2,12:1 sobre el esmalte.
 * Todo mide 52 px de alto como mínimo.
 */

/** Botón sobre la chapa de esmalte: «Voy igual» y «Cambiar horario» cuando no hay nada más que confirmar. */
export const PLATE_BUTTON =
  "inline-flex min-h-[52px] items-center justify-center gap-2 rounded-[var(--radius-control)] bg-sobre-esmalte px-5 text-[17px] font-bold text-esmalte shadow-[var(--shadow-chapa-control)] transition-transform duration-150 ease-out hover:bg-white active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 foco-esmalte";

/** Acción de texto: «Cancelar turno», y «Cambiar horario» cuando la acción llena es «Confirmar» o «Voy igual». */
export const TEXT_ACTION = "inline-flex min-h-[52px] items-center gap-2 px-1 font-bold underline decoration-2 underline-offset-4 foco-esmalte";

/** `demoted`: hay un botón lleno de confirmación en la chapa (ver `hasConfirmAction`): «Cambiar horario» pasa a texto. */
export const changeActionClass = (demoted: boolean) => (demoted ? TEXT_ACTION : PLATE_BUTTON);
