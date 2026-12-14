import { daysBetween, formatPesos, localDateOf } from "@/shared/kernel";
import { dayAndTime, firstName } from "./link";

export type NudgePurpose = "reminder" | "confirm";

export type NudgeData = {
  customerName: string;
  /** Persona a cargo, si el turno es de ella: se le escribe al titular nombrándola (P-16). */
  forName: string | null;
  serviceName: string;
  start: Date;
  priceCents: number;
  /** Enlace del turno para un cliente sin cuenta; null si tiene cuenta (lo ve en la app). */
  link: string | null;
};

/** "mañana jueves 3 de diciembre a las 16:00": el día relativo y la fecha completa, por si lo lee más tarde. */
function when(start: Date, now: Date): string {
  const days = daysBetween(localDateOf(now), localDateOf(start));
  const prefix = days === 0 ? "hoy " : days === 1 ? "mañana " : "el ";
  return `${prefix}${dayAndTime(start)}`;
}

/**
 * Spec 007, RF-6 y RF-10 (I-13): el mensaje de WhatsApp que manda Colo a un cliente sin avisos, para recordarle
 * el turno o pedirle que lo confirme. Los textos de los avisos push no van acá: viven en `renderNotice` (006).
 */
export function whatsappNudgeText(purpose: NudgePurpose, t: NudgeData, now: Date): string {
  const hello = `Hola ${firstName(t.customerName)}!`;
  const turn = t.forName ? `el turno de ${firstName(t.forName)}` : "tu turno";
  if (purpose === "reminder") {
    const head = `${hello} Te recuerdo ${turn} con Colo: ${t.serviceName}, ${when(t.start, now)}. Precio: ${formatPesos(t.priceCents)}.`;
    const tail = t.link ? `cancelalo desde acá: ${t.link}` : "cancelalo desde la app.";
    return `${head}\nSi no podés venir, ${tail}`;
  }
  const head = `${hello} ¿Confirmás ${turn} de ${when(t.start, now)} con Colo?`;
  return `${head}\n${t.link ? `Confirmalo o cancelalo desde acá: ${t.link}` : "Confirmalo en la app."}`;
}
