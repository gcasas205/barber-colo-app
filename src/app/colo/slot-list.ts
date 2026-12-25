import { formatMinute, parseLocalDate, type LocalDate, type Result } from "@/shared/kernel";

/** Un horario libre para el navegador: milisegundos, la hora escrita y la franja del local (minutos del día). */
export type Slot = { start: number; label: string; range: { opensAt: number; closesAt: number } };
export type SlotList = Slot[];

/** Lo que llega del navegador no es de fiar: un día solo si es un texto con una fecha válida. */
export const dayOf = (day: unknown): LocalDate | null => (typeof day === "string" ? parseLocalDate(day) : null);

/** Los horarios libres como datos simples para el navegador (milisegundos y la hora escrita); sin permiso, ninguno. */
export const toSlots = (r: Result<{ start: Date; label: string; range: Slot["range"] }[], unknown>): SlotList =>
  r.ok ? r.value.map((s) => ({ start: s.start.getTime(), label: s.label, range: s.range })) : [];

/** Agrupa los horarios (en orden) por franja: "De 10:00 a 13:00", "De 14:00 a 20:00". */
export function groupByRange(slots: SlotList): { title: string; slots: SlotList }[] {
  const groups: { title: string; slots: SlotList }[] = [];
  for (const s of slots) {
    const title = `De ${formatMinute(s.range.opensAt)} a ${formatMinute(s.range.closesAt)}`;
    const last = groups.at(-1);
    if (last?.title === title) last.slots.push(s);
    else groups.push({ title, slots: [s] });
  }
  return groups;
}
