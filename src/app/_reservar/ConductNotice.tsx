import { Hourglass, Lock } from "lucide-react";
import { ContactLink } from "./ContactLink";

// Spec 008: lo que ve el cliente cuando sus reservas las aprueba Colo (RF-11) o cuando está bloqueado (RF-19).

export type BookingEligibilityView = { eligibility: "normal" | "requires_approval" | "blocked"; consecutiveNoShows: number; minNoticeMinutes: number };

/** "2 h", "1 h 30 min" o "45 min". */
const lead = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} h` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
};

/** RF-11: aviso antes de elegir horario. `name`: persona a cargo (null: el propio cliente). */
export function ApprovalNotice({ name, e }: { name: string | null; e: BookingEligibilityView }) {
  return (
    <p role="note" className="inline-flex items-start gap-2 rounded-[var(--radius-control)] bg-espera-fondo px-4 py-3 font-bold shadow-[inset_0_0_0_2px_var(--espera)]">
      <Hourglass aria-hidden size={20} strokeWidth={2.5} className="mt-0.5 shrink-0" />
      <span>
        {name ? `Las reservas de ${name} las aprueba Colo porque faltó` : "Tus reservas las aprueba Colo porque faltaste"} a{" "}
        {name ? "sus" : "tus"} últimos {e.consecutiveNoShows} turnos. Elegí un horario con {lead(e.minNoticeMinutes)} o más de anticipación.
      </span>
    </p>
  );
}

/** RF-19: bloqueado (o su titular): sin reservar desde la app y con el WhatsApp del local. */
export function BlockedNotice({ name, whatsapp }: { name: string | null; whatsapp: string | null }) {
  return (
    <div role="note" className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-chapa px-4 py-4 shadow-[inset_0_0_0_2px_var(--linea)]">
      <p className="inline-flex items-start gap-2 font-bold">
        <Lock aria-hidden size={20} strokeWidth={2.5} className="mt-0.5 shrink-0" />
        {name ? `Para reservar un turno para ${name}, comunicate con Colo.` : "Para reservar un turno, comunicate con Colo."}
      </p>
      {whatsapp ? <ContactLink number={whatsapp} className="self-start" /> : null}
    </div>
  );
}
