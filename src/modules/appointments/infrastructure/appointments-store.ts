import { sql } from "kysely";
import type { Interval } from "@/modules/schedule";
import { addDays, instantAt, type LocalDate } from "@/shared/kernel";
import type { Database } from "@/shared/db/client";
import { guarded } from "@/shared/db/guarded";
import { MARKABLE_STATUSES } from "../domain/attendance";
import { ACTIVE_STATUSES, DEADLINE_STATUSES, type AppointmentStatus } from "../domain/policy";
import type {
  AgendaItem,
  Appointment,
  AppointmentEvent,
  AppointmentsTx,
  BarberNotice,
  SettlementDiscount,
  VisitReads,
  VisitTotals,
} from "../application/ports";

const range = (i: Interval) => sql<string>`tstzrange(${i.start}, ${i.end}, '[)')`;
const isUuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
/** La restricción de exclusión frenó el turno (RF-12). */
const isOverlap = (e: unknown) => (e as { code?: string }).code === "23P01";

const ACTIVE = ACTIVE_STATUSES;

/** 002 RF-17: el turno `a` lo sacó la sesión de invitado `userId` (su evento `booked` como cliente). */
const bookedByIs = (userId: string) =>
  sql<boolean>`exists (select 1 from app.appointment_events b where b.appointment_id = a.id and b.kind = 'booked'
    and b.actor = 'customer' and b.actor_user_id = ${userId})`;

type Row = {
  id: string;
  customer_id: string;
  service_id: number;
  service_name: string;
  customer_name: string;
  start: Date;
  end: Date;
  status: AppointmentStatus;
  price_cents: number;
  customer_reschedules: number;
  booked_at: Date;
  slot_set_at: Date;
  reminder_sent_at: Date | null;
  confirmation_requested_at: Date | null;
  late_confirmed_at: Date | null;
  marked_at: Date | null;
  final_price_cents: number | null;
  service_counts_for_benefits: boolean;
  discount_cents: number | null;
  discounts: DiscountRow[] | null;
};
/** Una fila de `settlement_discounts` tal como la arma el `json_agg` (las claves van en minúscula con guion bajo). */
type DiscountRow = { rule_id: string; kind: string; n: number | null; percent: number; amount_cents: number };
type HistoryEventRow = {
  at: string;
  kind: AppointmentEvent["kind"];
  actor: AppointmentEvent["actor"];
  late: boolean;
  reason: string | null;
  from_service: string | null;
  to_service: string | null;
  from_price: number | null;
  to_price: number | null;
};
const dateOrNull = (d: Date | null) => (d ? new Date(d) : null);
const toDiscount = (d: DiscountRow): SettlementDiscount => ({ ruleId: d.rule_id, kind: d.kind, n: d.n, percent: d.percent, amountCents: d.amount_cents });
const toAppointment = (r: Row): Appointment => ({
  id: r.id,
  customerId: r.customer_id,
  customerName: r.customer_name,
  serviceId: String(r.service_id),
  serviceName: r.service_name,
  start: new Date(r.start),
  end: new Date(r.end),
  status: r.status,
  priceCents: r.price_cents,
  customerReschedules: r.customer_reschedules,
  bookedAt: new Date(r.booked_at),
  slotSetAt: new Date(r.slot_set_at),
  reminderSentAt: dateOrNull(r.reminder_sent_at),
  confirmationRequestedAt: dateOrNull(r.confirmation_requested_at),
  lateConfirmedAt: dateOrNull(r.late_confirmed_at),
  markedAt: dateOrNull(r.marked_at),
  finalPriceCents: r.final_price_cents,
  serviceCountsForBenefits: r.service_counts_for_benefits,
  discountCents: r.discount_cents,
  discounts: (r.discounts ?? []).map(toDiscount),
});

/** Resumen de visitas de una persona sin visitas (también el de una llave que no es un UUID). */
const noVisits = (): VisitTotals => ({
  lifetimeBefore: 0,
  inMonthBefore: 0,
  lifetimeTotal: 0,
  inMonthNow: 0,
  birthdayYearsUsed: [],
  discounts: { count: 0, cents: 0 },
});
/** Lo que devuelve la consulta de `visitSummaries`: los conteos llegan como texto (bigint). */
type SummaryRow = {
  i: number;
  lifetime_before: string;
  in_month_before: string;
  lifetime_total: string;
  in_month_now: string;
  birthday_years: number[];
  discounts_count: string;
  discounts_cents: string;
};

/**
 * Turnos (spec 004). `db` es la transacción que abre `src/server/appointments.ts`. Lee clientes y servicios
 * solo para mostrar (nombre del servicio, datos del cliente en la agenda) y para bloquear la fila del cliente.
 */
export function createAppointmentsStore(
  db: Database,
): Omit<AppointmentsTx, "lockScheduleShared" | "slotContext" | "service" | "addEvent" | "notify" | "reachable" | "settle" | "eligibilityOf"> &
  VisitReads & {
  /** Spec 006: devuelve el id del evento (los avisos lo usan como clave, RF-23). */
  addEvent(e: AppointmentEvent): Promise<string>;
  activeIntervals(r: Interval, exclude: string | null): Promise<Interval[]>;
  upcomingActive(now: Date): Promise<{ id: string; start: Date; end: Date; customerName: string; serviceName: string }[]>;
} {
  const base = () =>
    db
      .selectFrom("app.appointments as a")
      .innerJoin("app.services as s", "s.id", "a.service_id")
      .innerJoin("app.customers as c", "c.id", "a.customer_id")
      .select([
        "a.id",
        "a.customer_id",
        "a.service_id",
        "s.name as service_name",
        "c.full_name as customer_name",
        sql<Date>`lower(a.period)`.as("start"),
        sql<Date>`upper(a.period)`.as("end"),
        "a.status",
        "a.price_cents",
        "a.customer_reschedules",
        "a.booked_at",
        "a.slot_set_at",
        "a.reminder_sent_at",
        "a.confirmation_requested_at",
        "a.late_confirmed_at",
        "a.marked_at",
        "a.final_price_cents",
        // Spec 009: el flag del servicio sale del join que ya está (0 consultas), el descuento es una columna y el detalle
        // por beneficio, un subselect por turno (clave primaria `(appointment_id, benefit_rule_id)`).
        "s.counts_for_benefits as service_counts_for_benefits",
        "a.discount_cents",
        (eb) =>
          eb
            .selectFrom("app.settlement_discounts as d")
            .select(
              sql<DiscountRow[]>`coalesce(json_agg(json_build_object('rule_id', d.benefit_rule_id::text, 'kind', d.kind, 'n', d.n,
                'percent', d.percent, 'amount_cents', d.amount_cents) order by d.benefit_rule_id), '[]'::json)`.as("d"),
            )
            .whereRef("d.appointment_id", "=", "a.id")
            .as("discounts"),
      ]);

  return {
    async activeIntervals(r, exclude) {
      let q = db
        .selectFrom("app.appointments")
        .select([sql<Date>`lower(period)`.as("start"), sql<Date>`upper(period)`.as("end")])
        .where("status", "in", ACTIVE)
        .where(sql<boolean>`period && ${range(r)}`);
      if (exclude && isUuid(exclude)) q = q.where("id", "<>", exclude);
      const rows = await q.execute();
      return rows.map((x) => ({
        start: new Date(x.start),
        end: new Date(x.end),
      }));
    },

    /** Spec 004, RF-27: turnos activos que todavía no terminaron, para avisar a Colo en Ajustes. */
    async upcomingActive(now) {
      const rows = await base()
        .where("a.status", "in", ACTIVE)
        .where(sql<boolean>`upper(a.period) > ${now}`)
        .orderBy(sql`lower(a.period)`)
        .execute();
      return rows.map((r) => ({
        id: r.id,
        start: new Date(r.start),
        end: new Date(r.end),
        customerName: r.customer_name,
        serviceName: r.service_name,
      }));
    },

    async lockCustomer(customerId) {
      if (!isUuid(customerId)) return false;
      const row = await db
        .selectFrom("app.customers")
        .select("id")
        .where("id", "=", customerId)
        .where("anonymized_at", "is", null)
        .forUpdate()
        .executeTakeFirst();
      return !!row;
    },

    async upcomingFor(customerId, now, bookedBy) {
      if (!isUuid(customerId) || (bookedBy && !isUuid(bookedBy))) return null;
      let q = base().where("a.customer_id", "=", customerId);
      if (bookedBy) q = q.where(bookedByIs(bookedBy));
      const row = await q
        .where("a.status", "in", ACTIVE)
        .where(sql<boolean>`upper(a.period) > ${now}`)
        .orderBy(sql`lower(a.period)`)
        .executeTakeFirst();
      return row ? toAppointment(row as Row) : null;
    },

    async bookedBy(appointmentId) {
      if (!isUuid(appointmentId)) return null;
      const row = await db
        .selectFrom("app.appointment_events")
        .select("actor_user_id")
        .where("appointment_id", "=", appointmentId)
        .where("kind", "=", "booked")
        .where("actor", "=", "customer")
        .executeTakeFirst();
      return row?.actor_user_id ?? null;
    },

    async get(id) {
      if (!isUuid(id)) return null;
      const row = await base().where("a.id", "=", id).forUpdate("a").executeTakeFirst();
      return row ? toAppointment(row as Row) : null;
    },

    async insert(a) {
      return guarded(
        db,
        async () => {
          const row = await db
            .insertInto("app.appointments")
            .values({
              customer_id: a.customerId,
              service_id: Number(a.serviceId),
              period: range(a.period),
              status: a.status,
              price_cents: a.priceCents,
              booked_at: a.bookedAt,
              slot_set_at: a.bookedAt, // spec 007, RN-29: momento de referencia
              origin: a.origin,
            })
            .returning("id")
            .executeTakeFirstOrThrow();
          return row.id;
        },
        (e) => (isOverlap(e) ? ("OVERLAP" as const) : undefined),
      );
    },

    async setLink(id, link) {
      await db
        .updateTable("app.appointments")
        .set({ link_nonce: Buffer.from(link.nonce), link_token_hash: Buffer.from(link.hash), updated_at: new Date() })
        .where("id", "=", id)
        .execute();
    },

    async clearLink(id) {
      await db.updateTable("app.appointments").set({ link_nonce: null, link_token_hash: null }).where("id", "=", id).execute();
    },

    /**
     * `linked`: el cliente se vinculó a una cuenta y Colo lo aprobó. Una vinculación pendiente (la cuenta se registró con
     * su celular y Colo todavía no decidió) no invalida el enlace: el turno sigue siendo del cliente.
     */
    async findByLinkHash(hash) {
      const r = await db
        .selectFrom("app.appointments as a")
        .innerJoin("app.customers as c", "c.id", "a.customer_id")
        .select([
          "a.id",
          "c.linked_to",
          sql<boolean>`exists (select 1 from app.customer_links l where l.manual_customer_id = c.id and l.unlinked_at is null and l.approved_at is null)`.as("pending"),
        ])
        .where("a.link_token_hash", "=", Buffer.from(hash))
        .executeTakeFirst();
      return r ? { id: r.id, linked: r.linked_to !== null && !r.pending } : null;
    },

    async countLinkFailures(ipHash, after) {
      const r = await db
        .selectFrom("app.link_attempts")
        .select((eb) => eb.fn.countAll<string>().as("n"))
        .where("ip_hash", "=", ipHash)
        .where("attempted_at", ">", after)
        .executeTakeFirstOrThrow();
      return Number(r.n);
    },

    async recordLinkFailure(ipHash, at) {
      await db.insertInto("app.link_attempts").values({ ip_hash: ipHash, attempted_at: at }).execute();
    },

    async lastBarberMove(appointmentId) {
      const r = await db
        .selectFrom("app.appointment_events")
        .select([sql<Date>`lower(from_period)`.as("from_start"), sql<Date>`lower(to_period)`.as("to_start"), "reason"])
        .where("appointment_id", "=", appointmentId)
        .where("actor", "=", "barber")
        .where("kind", "=", "rescheduled")
        .orderBy("at", "desc")
        .orderBy("id", "desc")
        .executeTakeFirst();
      return r ? { fromStart: new Date(r.from_start), toStart: new Date(r.to_start), reason: r.reason ?? "" } : null;
    },

    async lastBarberCancel(appointmentId) {
      const r = await db
        .selectFrom("app.appointment_events")
        .select(["actor", "kind", "reason"])
        .where("appointment_id", "=", appointmentId)
        .orderBy("at", "desc")
        .orderBy("id", "desc")
        .executeTakeFirst();
      return r && r.actor === "barber" && r.kind === "cancelled" ? r.reason : null;
    },

    async linkNonce(id) {
      if (!isUuid(id)) return null;
      const r = await db.selectFrom("app.appointments").select("link_nonce").where("id", "=", id).executeTakeFirst();
      return r?.link_nonce ? new Uint8Array(r.link_nonce) : null;
    },

    /** Spec 005: de una persona a cargo, el celular y el nombre de su titular (la misma cuenta). */
    async contactFor(customerId) {
      if (!isUuid(customerId)) return null;
      const r = await db
        .selectFrom("app.customers as c")
        .leftJoin("app.customers as h", (j) =>
          j.onRef("h.account_user_id", "=", "c.account_user_id").on("h.role", "=", "holder").on("c.role", "=", "dependent"),
        )
        .select(["c.full_name", "c.phone_e164", "c.role", "c.linked_to", "h.full_name as holder_name", "h.phone_e164 as holder_phone"])
        .where("c.id", "=", customerId)
        .where("c.anonymized_at", "is", null)
        .executeTakeFirst();
      if (!r) return null;
      const dependent = r.role === "dependent";
      return {
        name: r.full_name,
        phone: dependent ? r.holder_phone : r.phone_e164,
        hasAccount: r.role !== "guest",
        holderName: dependent ? r.holder_name : null,
        linked: r.linked_to !== null,
      };
    },

    async move(id, period, status, customerReschedules, at) {
      return guarded(
        db,
        async () => {
          await db
            .updateTable("app.appointments")
            .set({
              period: range(period),
              status,
              customer_reschedules: customerReschedules,
              // Spec 007, RF-21: el cambio es el nuevo momento de referencia; recordatorio y pedido de nuevo.
              slot_set_at: at,
              reminder_sent_at: null,
              confirmation_requested_at: null,
              late_confirmed_at: null,
              updated_at: new Date(),
            })
            .where("id", "=", id)
            .execute();
          return "ok" as const;
        },
        (e) => (isOverlap(e) ? ("OVERLAP" as const) : undefined),
      );
    },

    async setStatus(id, status) {
      await db.updateTable("app.appointments").set({ status, updated_at: new Date() }).where("id", "=", id).execute();
    },

    async addEvent(e) {
      const r = await db
        .insertInto("app.appointment_events")
        .values({
          appointment_id: e.appointmentId,
          at: e.at,
          actor: e.actor,
          actor_user_id: e.actorUserId,
          kind: e.kind,
          from_period: e.from ? range(e.from) : null,
          to_period: e.to ? range(e.to) : null,
          late: e.late,
          reason: e.reason,
          from_service_id: e.serviceChange ? Number(e.serviceChange.fromServiceId) : null,
          to_service_id: e.serviceChange ? Number(e.serviceChange.toServiceId) : null,
          from_price_cents: e.serviceChange?.fromPriceCents ?? null,
          to_price_cents: e.serviceChange?.toPriceCents ?? null,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      return String(r.id);
    },

    async unseenBarberNotice(customerIds, bookedBy): Promise<BarberNotice | null> {
      const ids = customerIds.filter(isUuid);
      if (ids.length === 0 || (bookedBy && !isUuid(bookedBy))) return null;
      let q = db
        .selectFrom("app.appointment_events as e")
        .innerJoin("app.appointments as a", "a.id", "e.appointment_id")
        .innerJoin("app.services as s", "s.id", "a.service_id")
        .innerJoin("app.customers as c", "c.id", "a.customer_id")
        .select([
          "e.id",
          "e.kind",
          "e.reason",
          "a.customer_id",
          "c.full_name as customer_name",
          "s.name as service_name",
          sql<Date>`lower(e.from_period)`.as("from_start"),
          sql<Date | null>`lower(e.to_period)`.as("to_start"),
        ])
        .where("a.customer_id", "in", ids)
        .where("e.actor", "=", "barber")
        .where("e.kind", "in", ["cancelled", "rescheduled", "released"])
        .where("e.seen_by_customer_at", "is", null);
      if (bookedBy) q = q.where(bookedByIs(bookedBy));
      const row = await q
        .orderBy("e.at", "desc")
        .executeTakeFirst();
      if (!row || (row.kind !== "cancelled" && row.kind !== "rescheduled" && row.kind !== "released")) return null;
      return {
        eventId: String(row.id),
        customerId: row.customer_id,
        customerName: row.customer_name,
        kind: row.kind,
        serviceName: row.service_name,
        fromStart: new Date(row.from_start),
        toStart: row.to_start ? new Date(row.to_start) : null,
        reason: row.reason ?? "",
      };
    },

    async markNoticeSeen(eventId, customerIds, at) {
      const ids = customerIds.filter(isUuid);
      if (!/^\d{1,18}$/.test(eventId) || ids.length === 0) return;
      // Solo los avisos de turnos de la cuenta.
      await db
        .updateTable("app.appointment_events")
        .set({ seen_by_customer_at: at })
        .where("id", "=", eventId)
        .where("appointment_id", "in", (eb) => eb.selectFrom("app.appointments").select("id").where("customer_id", "in", ids))
        .execute();
    },

    /** Spec 004b: el titular y sus personas a cargo activas, titular primero. */
    async accountMembers(accountUserId) {
      if (!isUuid(accountUserId)) return [];
      const rows = await db
        .selectFrom("app.customers")
        .select(["id", "full_name", "role"])
        .where("account_user_id", "=", accountUserId)
        .where("role", "in", ["holder", "dependent"])
        .where("anonymized_at", "is", null)
        .where("linked_to", "is", null)
        .orderBy(sql`role = 'holder'`, "desc")
        .orderBy("created_at")
        .execute();
      return rows.map((r) => ({ customerId: r.id, name: r.full_name, isHolder: r.role === "holder" }));
    },

    async agenda(r): Promise<AgendaItem[]> {
      const rows = await base()
        // Spec 004b, RF-16: de una persona a cargo, el titular de la cuenta y su celular.
        .leftJoin("app.customers as h", (j) =>
          j.onRef("h.account_user_id", "=", "c.account_user_id").on("h.role", "=", "holder").on("c.role", "=", "dependent"),
        )
        .select([
          "c.full_name",
          "c.nickname",
          "c.phone_e164",
          "c.role",
          "h.full_name as holder_name",
          "h.phone_e164 as holder_phone",
          "a.origin",
          (eb) =>
            eb
              .selectFrom("app.appointment_events as e")
              .select(sql<Date>`max(e.at)`.as("m"))
              .whereRef("e.appointment_id", "=", "a.id")
              .where("e.actor", "=", "customer")
              .where("e.kind", "in", ["booked", "rescheduled"])
              .as("last_customer_change_at"),
        ])
        .where(sql<boolean>`a.period && ${range(r)}`)
        .orderBy(sql`lower(a.period)`)
        .execute();
      return rows.map((x) => ({
        ...toAppointment(x as Row),
        customer: {
          name: x.full_name,
          nickname: x.nickname,
          phone: x.phone_e164 ?? x.holder_phone,
          isGuest: x.role === "guest",
          holderName: x.holder_name,
        },
        lastCustomerChangeAt: x.last_customer_change_at ? new Date(x.last_customer_change_at) : null,
        origin: x.origin,
      }));
    },

    async agendaSeen(userId, since) {
      const rows = await db
        .selectFrom("app.agenda_views")
        .select([sql<string>`to_char(day, 'YYYY-MM-DD')`.as("day"), "seen_at"])
        .where("auth_user_id", "=", userId)
        .where("day", ">=", sql<Date>`${since}::date`)
        .execute();
      return new Map(rows.map((r) => [r.day as LocalDate, new Date(r.seen_at)]));
    },

    async setAgendaSeen(userId, day, at) {
      await db
        .insertInto("app.agenda_views")
        .values({ auth_user_id: userId, day, seen_at: at })
        .onConflict((oc) => oc.columns(["auth_user_id", "day"]).doUpdateSet({ seen_at: at }))
        .execute();
    },

    async noticeSettings() {
      const r = await db.selectFrom("app.schedule_settings").select(["reminder_minute", "daily_summary_minute"]).executeTakeFirstOrThrow();
      return { reminderMinute: r.reminder_minute, dailySummaryMinute: r.daily_summary_minute };
    },

    // Spec 008.
    async marksOf(customerId) {
      if (!isUuid(customerId)) return [];
      // Índice appointments_customer_marks_idx.
      const rows = await db
        .selectFrom("app.appointments")
        .select(["status", sql<Date>`lower(period)`.as("start")])
        .where("customer_id", "=", customerId)
        .where("status", "in", ["attended", "no_show"])
        .execute();
      return rows.map((r) => ({ start: new Date(r.start), outcome: r.status as "attended" | "no_show" }));
    },

    async visitSummaries(keys, currentMonthStart) {
      const summaries = keys.map(noVisits);
      const askable = keys.flatMap((k, i) => (isUuid(k.customerId) ? [{ k, i }] : []));
      if (askable.length === 0) return summaries;
      // Una sola consulta: las llaves entran como columnas de un `unnest` y cada una cuenta sus propios turnos Asistió que suman.
      // Índice appointments_customer_marks_idx (customer_id, lower(period)).
      const { rows } = await sql<SummaryRow>`
        with k as (
          select * from unnest(${askable.map((x) => x.i)}::int[], ${askable.map((x) => x.k.customerId)}::uuid[],
                               ${askable.map((x) => x.k.start)}::timestamptz[], ${askable.map((x) => x.k.monthStart)}::timestamptz[])
            as t(i, customer_id, turn_start, month_start)
        )
        select k.i,
          count(a.id) filter (where lower(a.period) < k.turn_start) as lifetime_before,
          count(a.id) filter (where lower(a.period) < k.turn_start and lower(a.period) >= k.month_start) as in_month_before,
          count(a.id) as lifetime_total,
          count(a.id) filter (where lower(a.period) >= ${currentMonthStart}) as in_month_now,
          coalesce(array_agg(distinct a.birthday_year) filter (where a.birthday_year is not null), '{}') as birthday_years,
          count(a.id) filter (where a.discount_cents > 0) as discounts_count,
          coalesce(sum(a.discount_cents) filter (where a.discount_cents > 0), 0) as discounts_cents
        from k
        left join app.appointments a on a.customer_id = k.customer_id and a.status = 'attended' and a.counts_for_benefits
        group by k.i`.execute(db);
      for (const r of rows) {
        summaries[r.i] = {
          lifetimeBefore: Number(r.lifetime_before),
          inMonthBefore: Number(r.in_month_before),
          lifetimeTotal: Number(r.lifetime_total),
          inMonthNow: Number(r.in_month_now),
          birthdayYearsUsed: r.birthday_years,
          discounts: { count: Number(r.discounts_count), cents: Number(r.discounts_cents) },
        };
      }
      return summaries;
    },

    async setMark(id, m) {
      // Spec 009, T4b (plan §2, §4.2): una sola sentencia deja el turno y borra el detalle viejo (un `delete` dentro de un `with`),
      // así rehacer la liquidación no suma una ida y vuelta. Asistió guarda la liquidación completa y Faltó la borra y libera el año
      // del cumpleaños: los checks `appointments_settlement_detail` y `appointments_birthday_year` exigen que todo vaya junto.
      // En el `set`, `price_cents` es el valor viejo: si cambió el servicio, la base es la del servicio nuevo (la liquidación se
      // calculó con ella, y `appointments_discount_amount` exige `final = price − descuento` con el precio que queda).
      const settlement = m.status === "attended" ? m.settlement : null;
      const service = m.status === "attended" ? m.service : undefined;
      await db
        .with("previous_detail", (qb) => qb.deleteFrom("app.settlement_discounts").where("appointment_id", "=", id))
        .updateTable("app.appointments")
        .set({
          status: m.status,
          marked_at: m.markedAt,
          final_price_cents: settlement?.finalPriceCents ?? null,
          discount_cents: settlement?.discountCents ?? null,
          counts_for_benefits: settlement?.countsForBenefits ?? null,
          birthday_year: settlement?.birthdayYear ?? null,
          ...(service ? { service_id: Number(service.id), period: range(service.period), price_cents: service.priceCents } : {}),
          updated_at: new Date(),
        })
        .where("id", "=", id)
        .execute();
      if (settlement && settlement.discounts.length > 0) {
        // Copia de los valores del momento (RNF-8): editar la regla después no cambia lo guardado.
        await db
          .insertInto("app.settlement_discounts")
          .values(
            settlement.discounts.map((d) => ({
              appointment_id: id,
              benefit_rule_id: Number(d.ruleId),
              kind: d.kind,
              n: d.n,
              percent: d.percent,
              amount_cents: d.amountCents,
            })),
          )
          .execute();
      }
    },

    async activeOverlapping(period, exclude) {
      let q = base().where("a.status", "in", ACTIVE).where(sql<boolean>`a.period && ${range(period)}`);
      if (isUuid(exclude)) q = q.where("a.id", "<>", exclude);
      const rows = await q.orderBy(sql`lower(a.period)`).execute();
      return rows.map((r) => ({ id: r.id, start: new Date(r.start), end: new Date(r.end), customerName: r.customer_name }));
    },

    async customerHistory(customerId, limit) {
      if (!isUuid(customerId)) return [];
      const rows = await base()
        .select((eb) => [
          eb
            .selectFrom("app.appointment_events as e")
            .leftJoin("app.services as fs", "fs.id", "e.from_service_id")
            .leftJoin("app.services as ts", "ts.id", "e.to_service_id")
            .select(
              sql<HistoryEventRow[]>`coalesce(json_agg(json_build_object('at', e.at, 'kind', e.kind, 'actor', e.actor, 'late', e.late,
                'reason', e.reason, 'from_service', fs.name, 'to_service', ts.name, 'from_price', e.from_price_cents,
                'to_price', e.to_price_cents) order by e.at, e.id), '[]'::json)`.as("events"),
            )
            .whereRef("e.appointment_id", "=", "a.id")
            .as("events"),
        ])
        .where("a.customer_id", "=", customerId)
        .orderBy(sql`lower(a.period)`, "desc")
        .limit(limit)
        .execute();
      return rows.map((r) => {
        const a = toAppointment(r as Row);
        return {
          id: a.id,
          start: a.start,
          end: a.end,
          serviceName: a.serviceName,
          priceCents: a.priceCents,
          finalPriceCents: a.finalPriceCents,
          discountCents: a.discountCents,
          discounts: a.discounts,
          status: a.status,
          events: (r.events ?? []).map((e) => ({
            at: new Date(e.at),
            kind: e.kind,
            actor: e.actor,
            late: e.late,
            reason: e.reason,
            serviceChange:
              e.from_service !== null && e.to_service !== null && e.from_price !== null && e.to_price !== null
                ? { fromServiceName: e.from_service, toServiceName: e.to_service, fromPriceCents: e.from_price, toPriceCents: e.to_price }
                : null,
          })),
        };
      });
    },

    async unmarkedBefore(before) {
      // Índice appointments_unmarked_idx. RF-26: lo que todavía hay que marcar de días anteriores.
      const rows = await db
        .selectFrom("app.appointments")
        .select(["status", sql<Date>`lower(period)`.as("start")])
        .where("status", "in", MARKABLE_STATUSES)
        .where(sql<boolean>`upper(period) <= ${before}`)
        .execute();
      return rows.map((r) => ({ status: r.status, start: new Date(r.start) }));
    },

    async bookingNotice() {
      const r = await db
        .selectFrom("app.schedule_settings")
        .select(["min_notice_minutes", "approval_min_notice_minutes"])
        .executeTakeFirstOrThrow();
      return { minNoticeMinutes: r.min_notice_minutes, approvalMinNoticeMinutes: r.approval_min_notice_minutes };
    },

    async pendingApprovalCandidates(now, limit) {
      // Índice appointments_pending_idx. RF-15: vence a 1 h del inicio (lo fino lo decide `approvalExpired`).
      const rows = await db
        .selectFrom("app.appointments")
        .select("id")
        .where("status", "=", "pending_approval")
        .where(sql<boolean>`lower(period) <= ${now}::timestamptz + interval '1 hour'`)
        .orderBy(sql`lower(period)`)
        .limit(limit)
        .execute();
      return rows.map((r) => r.id);
    },

    async lockPendingApproval(id) {
      if (!isUuid(id)) return null;
      const row = await base().where("a.id", "=", id).where("a.status", "=", "pending_approval").forUpdate("a").skipLocked().executeTakeFirst();
      return row ? toAppointment(row as Row) : null;
    },

    async setStatusIf(id, from, to) {
      const r = await db
        .updateTable("app.appointments")
        .set({ status: to, updated_at: new Date() })
        .where("id", "=", id)
        .where("status", "=", from)
        .executeTakeFirst();
      return Number(r.numUpdatedRows) === 1;
    },

    async markLateConfirmed(id, at) {
      const r = await db
        .updateTable("app.appointments")
        .set({ late_confirmed_at: at })
        .where("id", "=", id)
        .where("late_confirmed_at", "is", null)
        .executeTakeFirst();
      return Number(r.numUpdatedRows) === 1;
    },

    async deadlineCandidates(now, limit) {
      // Índice appointments_due_idx. Lo fino (qué toca y cuándo) lo decide `dueAction`.
      const rows = await db
        .selectFrom("app.appointments")
        .select("id")
        .where("status", "in", DEADLINE_STATUSES)
        .where(sql<boolean>`lower(period) > ${now}::timestamptz - interval '1 day'`)
        .where(sql<boolean>`lower(period) < ${now}::timestamptz + interval '2 days'`)
        .where((eb) => eb.or([eb("reminder_sent_at", "is", null), eb("status", "=", "reserved")]))
        .orderBy(sql`lower(period)`)
        .limit(limit)
        .execute();
      return rows.map((r) => r.id);
    },

    async lockForDeadline(id) {
      if (!isUuid(id)) return null;
      const row = await base().where("a.id", "=", id).forUpdate("a").skipLocked().executeTakeFirst();
      return row ? toAppointment(row as Row) : null;
    },

    async markReminded(id, at) {
      const r = await db.updateTable("app.appointments").set({ reminder_sent_at: at }).where("id", "=", id).where("reminder_sent_at", "is", null).executeTakeFirst();
      return Number(r.numUpdatedRows) === 1;
    },

    async markConfirmationRequested(id, at) {
      const r = await db
        .updateTable("app.appointments")
        .set({ confirmation_requested_at: at })
        .where("id", "=", id)
        .where("confirmation_requested_at", "is", null)
        .executeTakeFirst();
      return Number(r.numUpdatedRows) === 1;
    },

    async claimRun(job, day) {
      const r = await db
        .insertInto("app.scheduled_runs")
        .values({ job, day })
        .onConflict((oc) => oc.columns(["job", "day"]).doNothing())
        .returning("job")
        .executeTakeFirst();
      return !!r;
    },

    async dayAppointments(day) {
      const rows = await db
        .selectFrom("app.appointments")
        .select(["id", sql<Date>`lower(period)`.as("start")])
        .where("status", "in", ACTIVE)
        // Los que empiezan ese día en Buenos Aires (el kernel calcula los bordes, skill fechas-locales).
        .where(sql<boolean>`lower(period) >= ${instantAt(day, 0)}`)
        .where(sql<boolean>`lower(period) < ${instantAt(addDays(day, 1), 0)}`)
        .orderBy(sql`lower(period)`)
        .execute();
      return rows.map((r) => ({ id: r.id, start: new Date(r.start) }));
    },

    async lastTickAt() {
      const r = await db.selectFrom("app.system_status").select("last_tick_at").executeTakeFirst();
      return r?.last_tick_at ? new Date(r.last_tick_at) : null;
    },

    async touchTick(at) {
      await db.updateTable("app.system_status").set({ last_tick_at: at }).where("id", "=", 1).execute();
    },
  };
}
