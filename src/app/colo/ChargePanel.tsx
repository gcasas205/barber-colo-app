import { formatPesos } from "@/shared/kernel";
import { Button } from "@/ui/Button";
import { PriceBreakdown } from "@/ui/PriceBreakdown";
import type { Charge } from "./charge-state";

/**
 * Spec 009, T7 (RF-25, caso 33 y 39): el aviso "Cobrar $ X" que Colo ve apenas marca Asistió un turno: lo que hay que cobrar, el
 * descuento total y el detalle por beneficio. Queda a la vista aunque el turno cambie de pestaña o la agenda se actualice
 * (su estado vive en `AgendaDay`) hasta "Listo", otro turno marcado o cambiar de día.
 *
 * Es información: no lleva un segundo botón rojo (el único `principal` de la pantalla sigue siendo Asistió de "Ahora"); el único
 * control es "Listo". Esmalte claro, como los demás avisos informativos de la agenda (no es un estado de turno). Con el 100 % de
 * descuento dice "Cobrar $ 0".
 */
export function ChargePanel({ charge, onClose }: { charge: Charge; onClose: () => void }) {
  const totalPercent = charge.discounts.reduce((sum, d) => sum + d.percent, 0);
  return (
    <section role="status" className="flex flex-col gap-3 rounded-[var(--radius-chapa)] bg-esmalte-100 px-4 py-4 text-tinta shadow-[inset_0_0_0_2px_var(--esmalte-200)]">
      <div className="flex flex-col gap-1">
        <p className="flex flex-wrap items-baseline gap-x-3">
          <span className="text-[20px] font-bold">Cobrar</span>
          <span className="cifra text-[40px] leading-none">{formatPesos(charge.finalCents)}</span>
        </p>
        <p className="text-tinta-suave">
          {charge.personName} · {charge.serviceName}
        </p>
      </div>
      {charge.discounts.length > 0 ? (
        <>
          <p className="font-bold">
            Descuento total: {formatPesos(charge.discountCents)} ({totalPercent} %)
          </p>
          <PriceBreakdown title="Detalle" baseCents={charge.baseCents} discounts={charge.discounts} finalCents={charge.finalCents} totalPercent={totalPercent} collapsible={false} className="max-w-[480px]" />
        </>
      ) : null}
      <Button variant="texto" className="self-start" onClick={onClose}>
        Listo
      </Button>
    </section>
  );
}
