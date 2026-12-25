import type { ButtonHTMLAttributes } from "react";
import { cx } from "./cx";

type Variant = "principal" | "esmalte" | "secundario" | "texto" | "google";

const VARIANT: Record<Variant, string> = {
  principal: "px-5 bg-poste text-white shadow-[0_8px_16px_-10px_rgb(184_38_47/0.8)] hover:bg-poste-oscuro",
  esmalte: "px-5 bg-esmalte text-sobre-esmalte shadow-[var(--shadow-chapa-control)] hover:bg-esmalte-700",
  secundario: "px-5 bg-chapa text-tinta shadow-[inset_0_0_0_2px_var(--linea)] hover:shadow-[inset_0_0_0_2px_var(--esmalte-200)]",
  // Ingreso con Google (spec 011): fondo blanco fijo (la «G» de colores va sobre blanco también en el tema oscuro, regla de
  // marca de Google: A VERIFICAR contra la guía vigente), borde gris y letra casi negra. No es una voz de color de la app.
  google: "px-5 bg-white text-[#1f1f1f] shadow-[inset_0_0_0_2px_#747775] hover:bg-[#f1f3f4]",
  // 52 px como todo (DESIGN.md). Sin el relleno de las otras variantes: así el subrayado queda alineado con lo de arriba.
  texto: "-ml-2 min-h-[52px] px-2 underline decoration-2 underline-offset-4",
};

const BASE =
  "inline-flex min-h-[52px] items-center justify-center gap-2 rounded-[var(--radius-control)] text-[17px] font-bold transition-[background-color,transform,box-shadow] duration-150 ease-out active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50";

/** Las clases de un botón, para un enlace que se ve como botón (por ejemplo, abrir WhatsApp). */
export const buttonClass = (variant: Variant, className?: string) => cx(BASE, VARIANT[variant], className);

/**
 * Botones. "principal" (rojo poste) es la única acción principal de la pantalla.
 * Todos miden 52 px de alto como mínimo: se usan con el pulgar y por personas mayores.
 */
export function Button({
  variant = "secundario",
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      className={buttonClass(variant, className)}
      {...rest}
    />
  );
}
