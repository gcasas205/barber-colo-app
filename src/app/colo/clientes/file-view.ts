import type { AppointmentStatus } from "@/modules/appointments";
import type { CustomerFile, FileBenefits } from "@/server/customer-file";
import { formatPesos } from "@/shared/kernel";
import { turnoPrice, type TurnoPrice } from "../turno-price";

export type { FileBenefits };

// Spec 008: la ficha como la muestra la pantalla (fechas en milisegundos). Va en un .ts común: un componente del
// servidor no puede leer datos de un archivo "use client".

export type FileView = {
  id: string;
  name: string;
  nickname: string | null;
  phone: string | null;
  holderName: string | null;
  counts: CustomerFile["counts"];
  consecutiveNoShows: number;
  eligibility: CustomerFile["eligibility"];
  block: { blockedAt: number; note: string | null } | null;
  upcoming: { start: number; serviceName: string } | null;
  /** Spec 009, RF-32: las barras y los descuentos otorgados. Sin él (sin beneficios activos, o falló la lectura) no hay sección. */
  benefits?: FileBenefits | null;
  items: {
    id: string;
    start: number;
    end: number;
    serviceName: string;
    priceCents: number;
    finalPriceCents: number | null;
    /** Spec 009, RF-26: base, descuentos y final de un turno Asistió con descuento. Sin descuento, `null`: el precio de siempre. */
    price?: TurnoPrice | null;
    status: AppointmentStatus;
    events: { at: number; kind: string; actor: string; late: boolean; reason: string | null; change: string | null }[];
  }[];
};

export function toFileView(f: CustomerFile): FileView {
  return {
    id: f.id,
    name: f.contact.name,
    nickname: f.nickname,
    phone: f.contact.phone,
    holderName: f.contact.holderName,
    counts: f.counts,
    consecutiveNoShows: f.consecutiveNoShows,
    eligibility: f.eligibility,
    block: f.block ? { blockedAt: f.block.blockedAt.getTime(), note: f.block.note } : null,
    upcoming: f.upcoming ? { start: f.upcoming.start.getTime(), serviceName: f.upcoming.serviceName } : null,
    benefits: f.benefits,
    items: f.items.map((i) => ({
      id: i.id,
      start: i.start.getTime(),
      end: i.end.getTime(),
      serviceName: i.serviceName,
      priceCents: i.priceCents,
      finalPriceCents: i.finalPriceCents,
      // El turno guarda `final = base − descuento` (RNF-3): la base es el precio congelado del turno.
      price:
        i.status === "attended" && i.finalPriceCents !== null
          ? turnoPrice({ baseCents: i.priceCents, finalCents: i.finalPriceCents, details: i.discounts ?? [] }, false)
          : null,
      status: i.status,
      events: i.events.map((e) => ({
        at: e.at.getTime(),
        kind: e.kind,
        actor: e.actor,
        late: e.late,
        reason: e.reason,
        change: e.serviceChange
          ? `${e.serviceChange.fromServiceName} ${formatPesos(e.serviceChange.fromPriceCents)} → ${e.serviceChange.toServiceName} ${formatPesos(e.serviceChange.toPriceCents)}`
          : null,
      })),
    })),
  };
}
