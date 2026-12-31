import type { ComponentProps, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";
import { cx } from "./cx";

// Borde de 2 px con --borde-control (4,28:1 en claro, 4,38:1 en oscuro; WCAG 1.4.11 pide 3:1): --linea (1,39:1) es solo un divisor.
// Con foco el borde pasa a tinta (en oscuro el esmalte se funde con la chapa) y suma el anillo rojo poste. En contraste forzado las
// sombras desaparecen: `forced-colors:border-2` deja un borde de verdad.
const control =
  "min-h-[52px] w-full rounded-[var(--radius-control)] bg-chapa px-4 text-[17px] text-tinta shadow-[inset_0_0_0_2px_var(--borde-control)] outline-none transition-shadow placeholder:text-tinta-suave focus-visible:shadow-[inset_0_0_0_2px_var(--tinta)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste aria-invalid:shadow-[inset_0_0_0_2px_var(--alerta)] disabled:cursor-not-allowed disabled:opacity-60 forced-colors:border-2";

/** Campo con etiqueta arriba y ayuda debajo. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[15px] font-bold">{label}</span>
      {children}
      {hint ? <span className="text-[14px] text-tinta-suave">{hint}</span> : null}
    </label>
  );
}

export function TextInput({ className, ...rest }: ComponentProps<"input">) {
  // Safari centra el valor de fecha y hora y les da otra altura: se alinean como el resto de los campos.
  return <input className={cx(control, "[&::-webkit-date-and-time-value]:min-h-[1.5em] [&::-webkit-date-and-time-value]:text-left", className)} {...rest} />;
}

/** Monto en pesos: prefijo "$" y cifras tabulares. */
export function MoneyInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <span className="relative flex items-center">
      <span aria-hidden className="cifra pointer-events-none absolute left-4 text-[17px] text-tinta-suave">
        $
      </span>
      <input inputMode="numeric" className={cx(control, "cifra pl-9", className)} {...rest} />
    </span>
  );
}

/**
 * Desplegable con el estilo de la app en todos los navegadores: sin `appearance-none`, Safari lo dibuja con
 * el gris del sistema e ignora el fondo y el borde. La flecha la pone la app.
 */
export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="relative flex w-full items-center">
      <select className={cx(control, "cursor-pointer appearance-none pr-11", className)} {...rest}>
        {children}
      </select>
      <ChevronDown aria-hidden size={20} strokeWidth={2.5} className="pointer-events-none absolute right-3.5 text-tinta-suave" />
    </span>
  );
}

/** Interruptor: un checkbox nativo con forma de interruptor y su texto. */
export function Switch({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex min-h-[52px] cursor-pointer items-center justify-between gap-4">
      <span className="flex flex-col">
        <span className="text-[16px] font-bold">{label}</span>
        {hint ? <span className="text-[14px] text-tinta-suave">{hint}</span> : null}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className={cx(
          "relative h-8 w-14 shrink-0 rounded-full transition-colors motion-reduce:transition-none peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-poste",
          // Encendido: esmalte (en oscuro, con el anillo claro de SELECTED). Apagado: borde de control, como los campos.
          checked
            ? "bg-esmalte dark:ring-2 dark:ring-inset dark:ring-sobre-esmalte-suave forced-colors:bg-[Highlight]"
            : "bg-esmalte-100 shadow-[inset_0_0_0_2px_var(--borde-control)] forced-colors:border-2 forced-colors:border-[CanvasText]",
        )}
      >
        <span
          className={cx(
            "absolute top-1 h-6 w-6 rounded-full shadow-[0_2px_4px_rgb(14_23_41/0.3)] transition-transform duration-150 ease-out motion-reduce:transition-none",
            // La perilla encendida es clara (la chapa, en oscuro, casi se confunde con el esmalte); apagada, del color del borde.
            checked
              ? "translate-x-7 bg-sobre-esmalte forced-colors:bg-[HighlightText]"
              : "translate-x-1 bg-borde-control forced-colors:bg-[CanvasText]",
          )}
        />
      </span>
    </label>
  );
}
