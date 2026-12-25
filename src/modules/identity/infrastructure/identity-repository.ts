import type { ExpressionBuilder } from "kysely";
import type { Database } from "@/shared/db/client";
import type { DB } from "@/shared/db/types";
import type { IdentityRepository, StoredIdentity } from "../application/resolve-session";

export function createIdentityRepository(db: Database): IdentityRepository {
  return {
    async load(userId): Promise<StoredIdentity> {
      // Una sola consulta (una ida y vuelta a la base): el pool tiene una sola conexión, así que cuatro consultas
      // "en paralelo" salían una detrás de otra, en cada pantalla y en cada acción del servidor.
      const demo = (eb: ExpressionBuilder<DB, never>) => eb.selectFrom("app.demo_accounts").where("auth_user_id", "=", userId);
      const device = (eb: ExpressionBuilder<DB, never>) => eb.selectFrom("app.guest_devices").where("auth_user_id", "=", userId);
      const holder = (eb: ExpressionBuilder<DB, never>) => eb.selectFrom("app.customers").where("account_user_id", "=", userId).where("role", "=", "holder");
      const activity = (eb: ExpressionBuilder<DB, never>) => eb.selectFrom("app.user_activity").where("auth_user_id", "=", userId);
      const r = await db
        .selectNoFrom((eb) => [
          eb.exists(demo(eb).select("auth_user_id")).as("has_demo"),
          demo(eb).select("kind").limit(1).as("demo_kind"),
          demo(eb).select("customer_id").limit(1).as("demo_customer_id"),
          device(eb).select("customer_id").limit(1).as("device_customer_id"),
          holder(eb).select("id").limit(1).as("holder_id"),
          holder(eb).select("phone_e164").limit(1).as("holder_phone"),
          activity(eb).select("last_seen_at").limit(1).as("last_seen_at"),
        ])
        .executeTakeFirstOrThrow();
      return {
        demoAccount: r.has_demo && r.demo_kind ? { kind: r.demo_kind, customerId: r.demo_customer_id } : null,
        guestDevice: r.device_customer_id ? { customerId: r.device_customer_id } : null,
        holder: r.holder_id ? { customerId: r.holder_id, profileComplete: r.holder_phone !== null } : null,
        lastSeenAt: r.last_seen_at ? new Date(r.last_seen_at) : null,
      };
    },
    async touch(userId, at) {
      await db
        .insertInto("app.user_activity")
        .values({ auth_user_id: userId, last_seen_at: at })
        .onConflict((oc) => oc.column("auth_user_id").doUpdateSet({ last_seen_at: at }))
        .execute();
    },
  };
}
