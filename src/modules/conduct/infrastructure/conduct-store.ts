import { sql } from "kysely";
import type { Database } from "@/shared/db/client";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Bloqueos de clientes (`app.customer_blocks`, spec 008). */
export function createConductStore(db: Database) {
  return {
    /** RF-19, P-16: si la persona tiene un bloqueo abierto y si lo tiene su titular (si es una persona a cargo). */
    async blockState(customerId: string): Promise<{ blocked: boolean; holderBlocked: boolean }> {
      if (!UUID.test(customerId)) return { blocked: false, holderBlocked: false };
      const r = await db
        .selectFrom("app.customers as c")
        .leftJoin("app.customers as h", (j) =>
          j.onRef("h.account_user_id", "=", "c.account_user_id").on("h.role", "=", "holder").on("c.role", "=", "dependent"),
        )
        .select([
          sql<boolean>`exists (select 1 from app.customer_blocks b where b.customer_id = c.id and b.unblocked_at is null)`.as("blocked"),
          // Sin titular (h.id null) no hay bloqueo del titular.
          sql<boolean>`exists (select 1 from app.customer_blocks b where b.customer_id = h.id and b.unblocked_at is null)`.as("holder_blocked"),
        ])
        .where("c.id", "=", customerId)
        .executeTakeFirst();
      return { blocked: !!r?.blocked, holderBlocked: !!r?.holder_blocked };
    },
    /** RNF-7 (DA-18): la baja del cliente borra la nota de sus bloqueos; quién y cuándo quedan. */
    async forgetBlockNotes(customerId: string): Promise<void> {
      await db.updateTable("app.customer_blocks").set({ note: null }).where("customer_id", "=", customerId).execute();
    },
  };
}
