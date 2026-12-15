import type { ConfirmView } from "@/modules/appointments";

/** `confirmView` del dominio con las fechas en milisegundos (viaja del servidor a la pantalla). */
export type ConfirmViewMs = { kind: "too_early"; at: number } | { kind: "open"; until: number } | { kind: "late" } | { kind: "confirmed" } | null;

export function toConfirmViewMs(c: ConfirmView): ConfirmViewMs {
  if (c?.kind === "too_early") return { kind: "too_early", at: c.at.getTime() };
  if (c?.kind === "open") return { kind: "open", until: c.until.getTime() };
  return c;
}
