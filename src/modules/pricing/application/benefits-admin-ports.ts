import type { BenefitRule } from "../domain/benefits";
import type { BenefitRulesStore } from "./loyalty-ports";

/** Qué se hizo con el beneficio (RF-5). */
export type BenefitChangeAction = "alta" | "edicion" | "encendido" | "apagado";

/** Lo que queda en `app.settings_changes.detail`: el beneficio antes (null en un alta) y después del cambio. */
export type BenefitChangeDetail = { accion: BenefitChangeAction; antes: BenefitRule | null; despues: BenefitRule };

/** Auditoría de Ajustes para el área "beneficios" (RF-5): quién lo hizo y cuándo lo pone la base. */
export interface BenefitsAudit {
  record(change: { area: "beneficios"; userId: string; detail: BenefitChangeDetail }): Promise<void>;
}

export type BenefitsAdminTx = { rules: BenefitRulesStore; audit: BenefitsAudit };

export type BenefitsAdminDeps = {
  /** Solo lectura, SIN transacción y SIN bloqueo (MEMORY.md: `read` para `select`). La usa `listBenefits`. */
  read<T>(fn: (rules: BenefitRulesStore) => Promise<T>): Promise<T>;
  /** Escritura: empieza bloqueando la fila de ajustes (`schedule_settings … for update`), como el resto de Ajustes. */
  transaction<T>(fn: (tx: BenefitsAdminTx) => Promise<T>): Promise<T>;
};
