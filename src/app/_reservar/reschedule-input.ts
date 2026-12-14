import { snapshotInput, type AvailabilityInput, type ScheduleSnapshot } from "@/modules/schedule";

/**
 * Horarios para cambiar un turno (Reservar `?cambiar=` y la página `/t`): el lugar del turno cuenta como libre
 * (caso 6 de la 004), pero su horario actual no se ofrece: elegirlo no cambia nada y gastaría un cambio (spec
 * 005, T9). El servidor tampoco lo cuenta como cambio si le llega igual.
 */
export function rescheduleInput(
  snapshot: ScheduleSnapshot,
  turno: { start: number; end: number },
  serviceMinutes: number,
  now: Date,
): AvailabilityInput {
  const occupations = snapshot.occupations.filter(([s, e]) => !(s === turno.start && e === turno.end));
  return { ...snapshotInput({ ...snapshot, occupations }, serviceMinutes, now), skipStart: turno.start };
}
