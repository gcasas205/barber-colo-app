import "server-only";
import type { ConductDeps } from "@/modules/conduct";
import { createConductStore } from "@/modules/conduct/infrastructure/conduct-store";
import { database, type Database } from "@/shared/db/client";

/** Conducta (spec 008): bloqueos de clientes, cada caso de uso en su transacción. */
export function conductDeps(db: Database = database()): ConductDeps {
  return { transaction: (fn) => db.transaction().execute((tx) => fn(createConductStore(tx))) };
}
