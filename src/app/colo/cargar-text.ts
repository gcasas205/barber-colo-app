import { formatArPhone } from "@/modules/customers";
import { formatDayLong, formatMinute, formatPesos, localDateOf, minuteOfDayOf } from "@/shared/kernel";
import type { CustomerMatch } from "./cargar-types";

/** Un cliente elegido en la hoja "Cargar turno": su nombre y lo que lo distingue de otro con el mismo nombre. */
export type Picked = { id: string; label: string; detail: string };

/** Sin la marca "(demo)" de los clientes de prueba: es para leerlo, no para guardarlo. */
const plain = (name: string) => name.replace(/ \(demo\)$/, "");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Juan (el de la moto)": el sobrenombre de Colo al lado del nombre. */
export const matchLabel = (c: Pick<CustomerMatch, "name" | "nickname">) => (c.nickname ? `${c.name} (${c.nickname})` : c.name);

/** Con palabras, para que no dependa del color (DESIGN.md: el estado con nombre). */
export function kindText(c: Pick<CustomerMatch, "kind" | "holderName">): string {
  if (c.kind === "dependent") return c.holderName ? `A cargo de ${plain(c.holderName)}` : "A cargo de un titular";
  return c.kind === "holder" ? "Con cuenta" : "Sin cuenta";
}

export const pickedFrom = (c: CustomerMatch): Picked => ({
  id: c.id,
  label: matchLabel(c),
  detail: [kindText(c), c.phone ? formatArPhone(c.phone) : null].filter(Boolean).join(" · "),
});

/** "Jueves 3 de diciembre, 16:00". */
export function whenText(ms: number): string {
  const d = new Date(ms);
  return `${cap(formatDayLong(localDateOf(d)))}, ${formatMinute(minuteOfDayOf(d))}`;
}

/** "30 min · $18.000". */
export const serviceDetail = (s: { durationMinutes: number; priceCents: number }) => `${s.durationMinutes} min · ${formatPesos(s.priceCents)}`;
