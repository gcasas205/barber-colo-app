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
