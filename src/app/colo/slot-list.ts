import { parseLocalDate, type LocalDate, type Result } from "@/shared/kernel";

export type SlotList = { start: number; label: string }[];

/** Lo que llega del navegador no es de fiar: un día solo si es un texto con una fecha válida. */
export const dayOf = (day: unknown): LocalDate | null => (typeof day === "string" ? parseLocalDate(day) : null);

/** Los horarios libres como datos simples para el navegador (milisegundos y la hora escrita); sin permiso, ninguno. */
export const toSlots = (r: Result<{ start: Date; label: string }[], unknown>): SlotList =>
  r.ok ? r.value.map((s) => ({ start: s.start.getTime(), label: s.label })) : [];
