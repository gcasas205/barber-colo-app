/** Un bloqueo abierto (RF-18): la nota solo la ve Colo (RF-31). */
export type OpenBlock = { blockedAt: Date; note: string | null };

/** Operaciones de Conducta dentro de una transacción (spec 008, plan §4.2). */
export interface ConductTx {
  /** Bloquea la fila del cliente (dos bloqueos a la vez se ordenan); false si no existe o se dio de baja. */
  lockCustomer(customerId: string): Promise<boolean>;
  openBlock(customerId: string): Promise<OpenBlock | null>;
  block(customerId: string, userId: string, note: string | null, at: Date): Promise<void>;
  unblock(customerId: string, userId: string, at: Date): Promise<void>;
}

export type ConductDeps = { transaction<T>(fn: (tx: ConductTx) => Promise<T>): Promise<T> };

/** RF-19, P-16: si la persona tiene un bloqueo abierto y si lo tiene su titular (si es una persona a cargo). */
export type BlockState = { blocked: boolean; holderBlocked: boolean };

/**
 * Spec 009, T8: el estado de bloqueo de muchas personas en UNA consulta (el reloj lo pide para todos los candidatos del
 * aviso de cumpleaños). Tiene la misma forma que `blockState` de una persona y quien decide usa la misma regla pura
 * (`eligibility`). Un id que no es UUID o que no existe figura como "sin bloqueo".
 */
export interface BlockReads {
  blockStates(customerIds: string[]): Promise<Map<string, BlockState>>;
}
