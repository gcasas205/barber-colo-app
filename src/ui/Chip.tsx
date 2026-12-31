import type { LucideIcon } from "lucide-react";
import { cx } from "./cx";

/** Las voces de estado de DESIGN.md: verde (listo), ámbar (espera), rojo (problema) y gris (neutro). */
export type ChipTone = "ok" | "espera" | "alerta" | "neutro";

const TONE: Record<ChipTone, string> = {
  ok: "bg-ok-fondo text-ok",
  espera: "bg-espera-fondo text-espera",
  alerta: "bg-alerta-fondo text-alerta",
  neutro: "bg-neutro-fondo text-neutro",
};

/**
 * Pastilla de estado: color + ícono + palabra (el color nunca va solo: daltonismo, sol en la pantalla).
 * Una sola implementación para los estados de turno (`StatusMark`) y los de beneficios y precios.
 */
export function Chip({ tone, icon: Icon, children, className }: { tone: ChipTone; icon: LucideIcon; children: string; className?: string }) {
  return (
    <span className={cx("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[14px] font-bold leading-none", TONE[tone], className)}>
      <Icon aria-hidden size={15} strokeWidth={2.75} />
      {children}
    </span>
  );
}
