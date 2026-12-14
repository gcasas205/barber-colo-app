import { formatDayLong, formatMinute, formatPesos, localDateOf, minuteOfDayOf } from "@/shared/kernel";
import type { AppointmentStatus } from "./policy";

/** Spec 005, RF-15: fallos de enlace por conexión antes de dejar de validar (plan §3). */
export const LINK_POLICY = { failuresPerWindow: 20, windowMinutes: 10 } as const;

/**
 * Spec 005, RF-14: el enlace sirve mientras el turno está activo, no se vinculó el cliente y no llegó la hora
 * de fin (inicio + duración). A la hora de fin exacta ya no sirve (caso 15).
 */
export function linkIsValid(a: { status: AppointmentStatus; end: Date; linked: boolean }, now: Date): boolean {
  const active = a.status === "reserved" || a.status === "confirmed";
  return active && !a.linked && now.getTime() < a.end.getTime();
}

/** "Juan Pérez" → "Juan". Sin la marca "(demo)" de los clientes de prueba (RF-11: solo el nombre de pila). */
export function firstName(fullName: string): string {
  return fullName.replace(/\(demo\)\s*$/, "").trim().split(/\s+/)[0] ?? "";
}

/** "jueves 3 de diciembre a las 16:00", en hora de Buenos Aires (mensajes de WhatsApp: se pueden leer más tarde). */
export function dayAndTime(start: Date): string {
  return `${formatDayLong(localDateOf(start))} a las ${formatMinute(minuteOfDayOf(start))}`;
}

/**
 * Spec 005, RF-8 y RF-10: el mensaje de WhatsApp que manda Colo. Con enlace para un cliente sin cuenta; sin
 * enlace para uno con cuenta. `forName`: la persona a cargo, si el turno es de ella (se le escribe al titular).
 */
export function whatsappText(t: {
  customerName: string;
  forName: string | null;
  serviceName: string;
  start: Date;
  priceCents: number;
  link: string | null;
}): string {
  const whose = t.forName ? `el turno de ${firstName(t.forName)}` : "el turno";
  const when = `el ${dayAndTime(t.start)}`;
  const head = `Hola ${firstName(t.customerName)}! Te anoté ${whose} con Colo: ${t.serviceName}, ${when}. Precio: ${formatPesos(t.priceCents)}.`;
  const tail = t.link ? `Desde acá lo podés ver, cambiar o cancelar: ${t.link}` : "Lo ves en la app.";
  return `${head}\n${tail}`;
}
