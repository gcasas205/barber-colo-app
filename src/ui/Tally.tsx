import { Star } from "lucide-react";
import { cx } from "./cx";

/** Hasta esta cantidad se dibuja un casillero por unidad; más allá, una barra continua. */
const MAX_CELLS = 12;

const whole = (n: number) => (Number.isFinite(n) ? Math.floor(n) : 0);

/** Los números como se dibujan: enteros, `total` ≥ 0 y `done` entre 0 y `total`. Quien muestre la cifra al lado usa esto para no contradecir a la barra. */
export function normalizeCount(done: number, total: number): { done: number; total: number } {
  const count = Math.max(0, whole(total));
  return { done: Math.min(count, Math.max(0, whole(done))), total: count };
}

/**
 * Cuenta por casilleros (como las marcas de una tarjeta de fidelidad): N casillas, las hechas llenas con `--progreso`
 * y las que faltan huecas con borde de control (se ven también en oscuro: antes eran 1,13:1).
 *
 * - Con más de 12 unidades pasa a una barra continua con la misma pista y relleno.
 * - `label` es el texto alternativo (por defecto «3 de 4»); la pantalla puede mandar uno más completo.
 * - `prize` marca el último casillero con una estrella: es el que lleva el premio.
 * - Lo hecho se acota a [0, total]; sin casilleros (total < 1 o no numérico) no dibuja nada.
 */
export function Tally({
  done,
  total,
  label,
  prize = false,
  className,
}: {
  done: number;
  total: number;
  label?: string;
  prize?: boolean;
  className?: string;
}) {
  const { done: hechos, total: count } = normalizeCount(done, total);
  if (count < 1) return null;
  const alt = label ?? `${hechos} de ${count}`;

  if (count > MAX_CELLS) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={cx("h-4 overflow-hidden rounded-[3px] border-2 border-borde-control bg-progreso-pista forced-colors:border-[CanvasText]", className)}
      >
        <span className="block h-full bg-progreso forced-colors:bg-[Highlight]" style={{ width: `${Number(((hechos / count) * 100).toFixed(2))}%` }} />
      </div>
    );
  }

  return (
    <div role="img" aria-label={alt} className={cx("grid gap-1", className)} style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
      {Array.from({ length: count }, (_, i) => {
        const isDone = i < hechos;
        return (
          <span
            key={i}
            className={cx(
              "grid h-4 place-items-center rounded-[3px] border-2",
              isDone
                ? "border-progreso bg-progreso forced-colors:border-[Highlight] forced-colors:bg-[Highlight]"
                : "border-borde-control forced-colors:border-[CanvasText]",
            )}
          >
            {prize && i === count - 1 ? (
              <Star aria-hidden size={10} strokeWidth={3} fill="currentColor" className={isDone ? "text-chapa forced-colors:text-[HighlightText]" : "text-progreso"} />
            ) : null}
          </span>
        );
      })}
    </div>
  );
}
