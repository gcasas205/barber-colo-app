import { Kysely, PostgresDialect } from "kysely";
import { Pool, type PoolClient } from "pg";
import type { Database } from "@/shared/db/client";
import { poolConfig } from "@/shared/db/pool-config";
import type { DB } from "@/shared/db/types";

/**
 * Spec 009, T3b (plan §5): cuenta las sentencias SQL que una operación manda a la base. El pool de la app tiene UNA conexión
 * (MEMORY.md: cada consulta es una ida y vuelta), así que el número de sentencias es lo que cuesta una pantalla.
 *
 * Cómo cuenta: arma un `Kysely` con el mismo pool que la app (`poolConfig`: una conexión) y envuelve el `query` de cada conexión
 * de `pg`. Kysely manda todo por ahí, también `begin`, `commit` y `savepoint`, así que se ven igual que en el log del servidor
 * (`alter role app_server set log_statement='all'`, que sirvió para contrastarlo: ver la nota de T3b en tasks.md).
 */
export type Counter = {
  db: Database;
  /** Corre `fn` y devuelve lo que mandó a la base, en orden y con el texto de cada sentencia. */
  measure<T>(fn: (db: Database) => Promise<T>): Promise<{ result: T; statements: string[] }>;
  destroy(): Promise<void>;
};

const textOf = (arg: unknown): string => (typeof arg === "string" ? arg : String((arg as { text?: unknown } | null)?.text ?? ""));

export function countingDatabase(url: string): Counter {
  let sink: string[] | null = null;
  const pool = new Pool(poolConfig(url, undefined));
  pool.on("connect", (client: PoolClient) => {
    const wrapped = client as unknown as { query: (...args: unknown[]) => unknown };
    const original = wrapped.query.bind(client);
    wrapped.query = (...args: unknown[]) => {
      sink?.push(textOf(args[0]).trim());
      return original(...args);
    };
  });
  const db: Database = new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
  return {
    db,
    async measure(fn) {
      const statements: string[] = [];
      sink = statements;
      try {
        const result = await fn(db);
        return { result, statements };
      } finally {
        sink = null;
      }
    },
    destroy: () => db.destroy(),
  };
}

const TRANSACTION_CONTROL = /^(begin|commit|rollback|savepoint|release savepoint)\b/i;
/** Las sentencias que no son de control de la transacción (`begin`, `commit`, `savepoint`…): lo que se consulta de verdad. */
export const queriesOf = (statements: readonly string[]): string[] => statements.filter((s) => !TRANSACTION_CONTROL.test(s));
