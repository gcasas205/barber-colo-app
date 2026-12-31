import { sql } from "kysely";
import type { Database } from "@/shared/db/client";
import type { BlockReads, BlockState, ConductTx } from "../application/ports";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NONE: BlockState = { blocked: false, holderBlocked: false };

/** La consulta de bloqueo de `blockState` y `blockStates`: una sola definición de "bloqueado" (propio o del titular, P-16). */
const blockRows = (db: Database) =>
  db
    .selectFrom("app.customers as c")
    .leftJoin("app.customers as h", (j) =>
      j.onRef("h.account_user_id", "=", "c.account_user_id").on("h.role", "=", "holder").on("c.role", "=", "dependent"),
    )
    .select([
      "c.id",
      sql<boolean>`exists (select 1 from app.customer_blocks b where b.customer_id = c.id and b.unblocked_at is null)`.as("blocked"),
      // Sin titular (h.id null) no hay bloqueo del titular.
      sql<boolean>`exists (select 1 from app.customer_blocks b where b.customer_id = h.id and b.unblocked_at is null)`.as("holder_blocked"),
    ]);

/** Bloqueos de clientes (`app.customer_blocks`, spec 008). `db` es la transacción que abre `src/server/`. */
export function createConductStore(db: Database): ConductTx &
  BlockReads & {
    blockState(customerId: string): Promise<BlockState>;
    forgetBlockNotes(customerId: string): Promise<void>;
  } {
  return {
    async lockCustomer(customerId) {
      if (!UUID.test(customerId)) return false;
      const r = await db
        .selectFrom("app.customers")
        .select("id")
        .where("id", "=", customerId)
        .where("anonymized_at", "is", null)
        .forUpdate()
        .executeTakeFirst();
      return !!r;
    },
    async openBlock(customerId) {
      if (!UUID.test(customerId)) return null;
      const r = await db
        .selectFrom("app.customer_blocks")
        .select(["blocked_at", "note"])
        .where("customer_id", "=", customerId)
        .where("unblocked_at", "is", null)
        .executeTakeFirst();
      return r ? { blockedAt: new Date(r.blocked_at), note: r.note } : null;
    },
    async block(customerId, userId, note, at) {
      await db.insertInto("app.customer_blocks").values({ customer_id: customerId, blocked_by_user_id: userId, note, blocked_at: at }).execute();
    },
    async unblock(customerId, userId, at) {
      await db
        .updateTable("app.customer_blocks")
        .set({ unblocked_at: at, unblocked_by_user_id: userId })
        .where("customer_id", "=", customerId)
        .where("unblocked_at", "is", null)
        .execute();
    },
    /** RF-19, P-16: si la persona tiene un bloqueo abierto y si lo tiene su titular (si es una persona a cargo). */
    async blockState(customerId: string): Promise<BlockState> {
      if (!UUID.test(customerId)) return NONE;
      const r = await blockRows(db).where("c.id", "=", customerId).executeTakeFirst();
      return r ? { blocked: !!r.blocked, holderBlocked: !!r.holder_blocked } : NONE;
    },
    /** Spec 009, T8: lo mismo para muchas personas en UNA consulta (`id = any(...)`): no una por persona. */
    async blockStates(customerIds: string[]): Promise<Map<string, BlockState>> {
      const states = new Map<string, BlockState>(customerIds.map((id) => [id, NONE]));
      const valid = [...new Set(customerIds.filter((id) => UUID.test(id)))];
      if (valid.length === 0) return states;
      for (const r of await blockRows(db).where("c.id", "in", valid).execute()) states.set(r.id, { blocked: !!r.blocked, holderBlocked: !!r.holder_blocked });
      return states;
    },
    /** RNF-7 (DA-18): la baja del cliente borra la nota de sus bloqueos; quién y cuándo quedan. */
    async forgetBlockNotes(customerId: string): Promise<void> {
      await db.updateTable("app.customer_blocks").set({ note: null }).where("customer_id", "=", customerId).execute();
    },
  };
}
