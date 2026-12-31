import { Check, CircleAlert, Clock3, Hourglass, Minus, X, type LucideIcon } from "lucide-react";
import { Chip, type ChipTone } from "./Chip";

export type AppointmentStatus =
  | "pending_approval"
  | "booked"
  | "confirmed"
  | "unconfirmed"
  | "attended"
  | "no_show"
  | "cancelled"
  | "cancelled_late"
  | "released"
  | "rejected";

/**
 * Estado de un turno: color + ícono + palabra. El color nunca va solo (daltonismo, sol en la pantalla).
 */
const STATUS: Record<AppointmentStatus, { label: string; icon: LucideIcon; tone: ChipTone }> = {
  pending_approval: { label: "Por aprobar", icon: Hourglass, tone: "espera" },
  booked: { label: "Reservado", icon: Clock3, tone: "neutro" },
  confirmed: { label: "Confirmado", icon: Check, tone: "ok" },
  unconfirmed: { label: "Sin confirmar", icon: CircleAlert, tone: "espera" },
  attended: { label: "Asistió", icon: Check, tone: "ok" },
  no_show: { label: "Faltó", icon: X, tone: "alerta" },
  cancelled: { label: "Cancelado", icon: Minus, tone: "neutro" },
  cancelled_late: { label: "Canceló tarde", icon: Minus, tone: "alerta" },
  // Spec 007: Colo liberó el horario de un turno sin confirmar (final, gris neutro).
  released: { label: "Liberado", icon: Minus, tone: "neutro" },
  // Spec 008: reserva por aprobar que Colo rechazó o que venció (final, gris neutro).
  rejected: { label: "Rechazado", icon: X, tone: "neutro" },
};

export function StatusMark({ status, className }: { status: AppointmentStatus; className?: string }) {
  const { label, icon, tone } = STATUS[status];
  return (
    <Chip tone={tone} icon={icon} className={className}>
      {label}
    </Chip>
  );
}
