import type { Database } from "@/shared/db/client";

/** Bloqueos de clientes (`app.customer_blocks`, spec 008). */
export function createConductStore(db: Database) {
  return {
    /** RNF-7 (DA-18): la baja del cliente borra la nota de sus bloqueos; quién y cuándo quedan. */
    async forgetBlockNotes(customerId: string): Promise<void> {
      await db.updateTable("app.customer_blocks").set({ note: null }).where("customer_id", "=", customerId).execute();
    },
  };
}
