import type { SettlementView } from "./attendance-actions";

// Spec 009, T7 (RF-25, plan §6.1): el estado del aviso "Cobrar $ X". Vive en `AgendaDay` y no en `MarkActions`: al marcar, la
// agenda se vuelve a pedir y el turno cambia de pestaña, `MarkActions` se desmonta y con él cualquier estado local. Reducer puro
// (no hay jsdom en el repo: el ciclo de vida del componente lo cubre el e2e de T9a).

/** Lo que se cobra, con el nombre de la persona para leerlo de un vistazo ("Martín · Corte"). */
export type Charge = SettlementView & { personName: string };

export type ChargeEvent =
  /** Colo marcó (o corrigió a Asistió) un turno: el aviso pasa a ser el de ese; gana el último. */
  | { type: "settled"; charge: Charge }
  /** "Listo". */
  | { type: "closed" }
  /** Corregir a Faltó el turno del aviso: el cobro se borró, el aviso desaparece. */
  | { type: "voided"; turnoId: string };

export function chargeReducer(state: Charge | null, event: ChargeEvent): Charge | null {
  switch (event.type) {
    case "settled":
      return event.charge;
    case "closed":
      return null;
    case "voided":
      return state?.turnoId === event.turnoId ? null : state;
  }
}
