import type { Client } from "pg";

/**
 * Spec 009, T3b: ayudantes de los tests de integración de fidelización. Se usan con la conexión de administración
 * (`postgres`): `app_server` no puede borrar reglas ni liquidaciones.
 */

/** Los tres beneficios iniciales (S-12, `20261230100000_loyalty.sql`): 4.º corte del mes 10 %, corte n.º 10 15 % y cumpleaños 15 % con 3 días. */
export const SEED_BENEFITS = [
  { kind: "nth_in_month", n: 4, percent: 10, window_days: null },
  { kind: "every_nth", n: 10, percent: 15, window_days: null },
  { kind: "birthday", n: null, percent: 15, window_days: 3 },
] as const;

/**
 * Deja los beneficios como los sembró la migración: los tres iniciales, con sus valores y activos, y nada más. Todo test que edite
 * beneficios lo llama en `afterEach` (también si falla). La fila inicial de cada tipo es la de menor id (la migración las insertó
 * primero); las demás se borran junto con sus descuentos guardados (los tests las crearon).
 */
export async function restoreBenefitSeed(admin: Client): Promise<void> {
  await admin.query("begin");
  try {
    const keep = "(select min(id) from app.benefit_rules group by kind)";
    await admin.query(`delete from app.settlement_discounts where benefit_rule_id not in ${keep}`);
    await admin.query(`delete from app.benefit_rules where id not in ${keep}`);
    for (const s of SEED_BENEFITS) {
      await admin.query(
        `update app.benefit_rules set n = $2, percent = $3, window_days = $4, deactivated_at = null, updated_at = now()
         where id = (select min(id) from app.benefit_rules where kind = $1)`,
        [s.kind, s.n, s.percent, s.window_days],
      );
    }
    await admin.query("commit");
  } catch (e) {
    await admin.query("rollback");
    throw e;
  }
}

export type VisitRow = {
  customerId: string;
  /** Inicio del turno. */
  start: Date;
  /** Por defecto, Corte $ 18.000 y media hora. */
  service?: string;
  /** Descuento en centavos (0 si no hay). Solo vale si la visita cuenta. */
  discountCents?: number;
  /** `counts_for_benefits`: por defecto, cuenta. */
  counts?: boolean;
  birthdayYear?: number | null;
  /** Por defecto, `attended`. Un `no_show` no lleva liquidación. */
  status?: "attended" | "no_show";
};

/** Carga un turno ya marcado por SQL (la app no deja cargar turnos en el pasado). Devuelve su id. */
export async function addVisit(admin: Client, v: VisitRow): Promise<string> {
  const status = v.status ?? "attended";
  const end = new Date(v.start.getTime() + 30 * 60_000);
  const common = [v.customerId, v.service ?? "Corte", v.start, end];
  if (status === "no_show") {
    const { rows } = await admin.query(
      `insert into app.appointments (customer_id, service_id, period, status, price_cents, booked_at, marked_at)
       select $1, id, tstzrange($3::timestamptz, $4::timestamptz, '[)'), 'no_show', price_cents, $3::timestamptz - interval '3 days', $4::timestamptz
       from app.services where name = $2 returning id`,
      common,
    );
    return rows[0].id as string;
  }
  const discount = v.discountCents ?? 0;
  const { rows } = await admin.query(
    `insert into app.appointments (customer_id, service_id, period, status, price_cents, booked_at, marked_at,
                                   final_price_cents, discount_cents, counts_for_benefits, birthday_year)
     select $1, id, tstzrange($3::timestamptz, $4::timestamptz, '[)'), 'attended', price_cents, $3::timestamptz - interval '3 days', $4::timestamptz,
            price_cents - $5::int, $5::int, $6::boolean, $7::smallint
     from app.services where name = $2 returning id`,
    [...common, discount, v.counts ?? true, v.birthdayYear ?? null],
  );
  return rows[0].id as string;
}
