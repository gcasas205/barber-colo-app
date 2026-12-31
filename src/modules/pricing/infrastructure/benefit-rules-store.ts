import { sql, type Selectable } from "kysely";
import type { Database } from "@/shared/db/client";
import { guarded } from "@/shared/db/guarded";
import type { AppBenefitRules } from "@/shared/db/types";
import type { BenefitRulesStore } from "../application/loyalty-ports";
import type { BenefitRule } from "../domain/benefits";

const isId = (id: string) => /^\d{1,5}$/.test(id);
/** El índice único `benefit_rules_active_idx` frenó el cambio: ya hay un beneficio activo igual (RF-3). */
const isDuplicate = (e: unknown) => (e as { code?: string }).code === "23505";
// Con `guarded`, la transacción sigue viva después del rechazo (si no, Kysely no puede confirmarla).

const toRule = (r: Selectable<AppBenefitRules>): BenefitRule => ({
  id: String(r.id),
  kind: r.kind as BenefitRule["kind"],
  n: r.n,
  percent: r.percent,
  windowDays: r.window_days,
  active: r.deactivated_at === null,
});

/**
 * Reglas de beneficio (spec 009): las lee marcar, las pantallas y el reloj, y las escribe Ajustes (T5a). `db` es una
 * transacción para escribir; para leer sirve la base directa (`read` de Ajustes: una sentencia, sin transacción ni bloqueo).
 */
export function createBenefitRulesStore(db: Database): BenefitRulesStore {
  return {
    async listActive() {
      const rows = await db.selectFrom("app.benefit_rules").selectAll().where("deactivated_at", "is", null).orderBy("id").execute();
      return rows.map(toRule);
    },

    async listAll() {
      const rows = await db
        .selectFrom("app.benefit_rules")
        .selectAll()
        .orderBy((eb) => eb("deactivated_at", "is not", null))
        .orderBy("id")
        .execute();
      return rows.map(toRule);
    },

    async insert(draft, active, now) {
      return guarded(
        db,
        async () => {
          const row = await db
            .insertInto("app.benefit_rules")
            .values({
              kind: draft.kind,
              n: draft.n,
              percent: draft.percent,
              window_days: draft.windowDays,
              deactivated_at: active ? null : now,
              created_at: now,
              updated_at: now,
            })
            .returning("id")
            .executeTakeFirstOrThrow();
          return String(row.id);
        },
        (e) => (isDuplicate(e) ? ("DUPLICATE" as const) : undefined),
      );
    },

    async update(id, edit, now) {
      if (!isId(id)) return "NOT_FOUND";
      return guarded(
        db,
        async () => {
          const result = await db
            .updateTable("app.benefit_rules")
            .set({ n: edit.n, percent: edit.percent, window_days: edit.windowDays, updated_at: now })
            .where("id", "=", Number(id))
            .executeTakeFirst();
          return Number(result.numUpdatedRows) > 0 ? ("ok" as const) : ("NOT_FOUND" as const);
        },
        (e) => (isDuplicate(e) ? ("DUPLICATE" as const) : undefined),
      );
    },

    async setActive(id, active, now) {
      if (!isId(id)) return "NOT_FOUND";
      return guarded(
        db,
        async () => {
          const result = await db
            .updateTable("app.benefit_rules")
            // Apagar uno ya apagado no cambia cuándo se apagó.
            .set({ deactivated_at: active ? null : sql<Date>`coalesce(deactivated_at, ${now})`, updated_at: now })
            .where("id", "=", Number(id))
            .executeTakeFirst();
          return Number(result.numUpdatedRows) > 0 ? ("ok" as const) : ("NOT_FOUND" as const);
        },
        (e) => (isDuplicate(e) ? ("DUPLICATE" as const) : undefined),
      );
    },
  };
}
