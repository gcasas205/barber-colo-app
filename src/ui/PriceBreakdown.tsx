import { ChevronDown, Clock3 } from "lucide-react";
import { formatPesos } from "@/shared/kernel";
import { Chip } from "./Chip";
import { cx } from "./cx";

export type PriceDiscount = {
  /** «4.º corte del mes», «Cumpleaños». */
  label: string;
  /** 10 → «10 %». Admite decimales («12,5 %»). */
  percent: number;
  /** Lo que descuenta, en centavos enteros (180000 = $ 1.800). */
  amountCents: number;
};

export type PriceBreakdownProps = {
  /** Lo que antecede al precio en la línea de resumen: «Corte», «Cobrar». */
  title: string;
  /** Precio base congelado al reservar, en centavos enteros (RN-06b). */
  baseCents: number;
  discounts: PriceDiscount[];
  /** Base menos descuentos, en centavos enteros. */
  finalCents: number;
  /** Porcentaje total que se muestra. Si falta, es la suma de los de cada línea (RN-21: se suman). */
  totalPercent?: number;
  /** Chip «Estimado»: los descuentos se calculan al marcar Asistió (RN-06b). */
  estimated?: boolean;
  /** Con descuentos, el detalle se pliega detrás de «Ver detalle». `false` lo muestra siempre. */
  collapsible?: boolean;
  /** Desplegado de entrada (solo con `collapsible`). */
  defaultOpen?: boolean;
  className?: string;
};

/** Un monto roto no debe tirar la pantalla: se ve una raya. */
const pesos = (cents: number) => (Number.isInteger(cents) && cents >= 0 ? formatPesos(cents) : "—");

/** 10 → «10»; 12,5 → «12,5». */
const percentText = (p: number) => (Number.isFinite(p) ? String(Number(p.toFixed(2))).replace(".", ",") : "—");

function Row({ term, value, strong = false }: { term: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className={cx("min-w-0 break-words", strong && "font-bold")}>{term}</dt>
      <dd className={cx("cifra shrink-0", strong ? "text-[21px]" : "text-[17px]")}>{value}</dd>
    </div>
  );
}

/**
 * Precio de un turno con sus descuentos (RF-30): base, descuentos sumados por beneficio y precio final. Solo muestra:
 * los montos y porcentajes ya vienen calculados (centavos enteros, formateados con `formatPesos` del kernel).
 * - Sin descuentos es una sola línea «Corte · $ 18.000».
 * - Con descuentos, la línea de resumen deja a la vista el precio final y el porcentaje; «Ver detalle» (52 px) despliega
 *   el desglose. Es un `<details>`: anda sin JavaScript y con teclado.
 * - `estimated` suma el chip «Estimado» (ícono y palabra) mientras no se marcó la asistencia.
 */
export function PriceBreakdown({
  title,
  baseCents,
  discounts,
  finalCents,
  totalPercent,
  estimated = false,
  collapsible = true,
  defaultOpen = false,
  className,
}: PriceBreakdownProps) {
  if (discounts.length === 0) {
    return (
      <p className={cx("flex flex-wrap items-baseline gap-x-2", className)}>
        <span className="font-bold">{title}</span>
        <span aria-hidden>·</span>
        <span className="cifra text-[17px]">{pesos(finalCents)}</span>
      </p>
    );
  }

  const percent = percentText(totalPercent ?? discounts.reduce((sum, d) => sum + (Number.isFinite(d.percent) ? d.percent : 0), 0));
  const estimate = estimated ? (
    <Chip tone="neutro" icon={Clock3}>
      Estimado
    </Chip>
  ) : null;
  const detail = (
    <dl className="flex flex-col gap-1.5">
      <Row term="Precio base" value={pesos(baseCents)} />
      {discounts.map((d, i) => (
        <Row key={`${i}-${d.label}`} term={`${d.label} (${percentText(d.percent)} %)`} value={`− ${pesos(d.amountCents)}`} />
      ))}
      <div className="mt-1 border-t-2 border-linea pt-2">
        <Row strong term={`Precio final · ${percent} % de descuento`} value={pesos(finalCents)} />
      </div>
    </dl>
  );

  if (!collapsible) {
    return (
      <div className={cx("flex flex-col gap-3", className)}>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-bold">{title}</span>
          {estimate}
        </p>
        {detail}
      </div>
    );
  }

  return (
    <details open={defaultOpen} className={cx("group", className)}>
      <summary className="flex min-h-[52px] cursor-pointer list-none flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-[var(--radius-control)] py-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="font-bold">{title}</span>
          <span className="cifra text-[21px]">{pesos(finalCents)}</span>
          <span className="font-bold">{`−${percent} %`}</span>
        </span>
        <span className="ml-auto flex items-center gap-3">
          {estimate}
          <span className="inline-flex items-center gap-1 font-bold underline decoration-2 underline-offset-4">
            <span className="group-open:hidden">Ver detalle</span>
            <span className="hidden group-open:inline">Ocultar detalle</span>
            <ChevronDown aria-hidden size={18} strokeWidth={2.75} className="transition-transform group-open:rotate-180 motion-reduce:transition-none" />
          </span>
        </span>
      </summary>
      <div className="pt-2">{detail}</div>
    </details>
  );
}
