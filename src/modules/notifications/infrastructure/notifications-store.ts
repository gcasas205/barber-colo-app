import { sql, type ExpressionBuilder } from "kysely";
import type { Database } from "@/shared/db/client";
import type { DB } from "@/shared/db/types";
import type { NoticeAction } from "../domain/notice";
import type { InboxRow, Mailbox, NotificationsTx, PendingNotification, StoredSubscription } from "../application/ports";

/** Los ids de la base son bigint: lo que no sea un número no se consulta (un cast fallido abortaría la transacción). */
const isId = (id: string) => /^\d{1,18}$/.test(id);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type NotificationsEb = ExpressionBuilder<DB, "app.notifications">;
type SubscriptionsEb = ExpressionBuilder<DB, "app.push_subscriptions">;

/** Avisos de esa bandeja (DA-10: los de Colo son de cualquier sesión de barbero). */
const inMailbox = (m: Mailbox) => (eb: NotificationsEb) =>
  m.audience === "barber"
    ? eb("app.notifications.audience", "=", "barber")
    : eb.and([eb("app.notifications.audience", "=", "customer"), eb("app.notifications.recipient_user_id", "=", m.userId)]);

const subsOf = (m: Mailbox) => (eb: SubscriptionsEb) =>
  m.audience === "barber"
    ? eb("audience", "=", "barber")
    : eb.and([eb("audience", "=", "customer"), eb("auth_user_id", "=", m.userId)]);

const mailboxOf = (audience: "barber" | "customer", userId: string | null): Mailbox =>
  audience === "barber" ? { audience: "barber" } : { audience: "customer", userId: userId! };

/** Avisos (spec 006). `db` es la transacción que abre `src/server/notifications.ts` (o la del cambio de turno). */
export function createNotificationsStore(db: Database): NotificationsTx {
  return {
    async insert(n) {
      const r = await db
        .insertInto("app.notifications")
        .values({
          audience: n.mailbox.audience,
          recipient_user_id: n.mailbox.audience === "customer" ? n.mailbox.userId : null,
          // A Colo: el cliente del turno, para poder borrarlo al anonimizar (RF-44).
          customer_id:
            n.customerId ??
            (n.appointmentId
              ? sql<string>`(select customer_id from app.appointments where id = ${n.appointmentId})`
              : null),
          appointment_id: n.appointmentId,
          kind: n.kind,
          title: n.title,
          body: n.body,
          url: n.url,
          actions: n.actions,
          dedupe_key: n.dedupeKey,
          urgent: n.urgent,
          created_at: n.createdAt,
          expires_at: n.expiresAt,
          push_status: n.pushStatus,
          next_attempt_at: n.nextAttemptAt,
        })
        .onConflict((oc) => oc.column("dedupe_key").doNothing())
        .returning("id")
        .executeTakeFirst();
      return r ? "inserted" : "duplicate";
    },

    async hasSubscriptions(m) {
      const r = await db.selectFrom("app.push_subscriptions").select("id").where(subsOf(m)).limit(1).executeTakeFirst();
      return !!r;
    },

    async takeDue(now, limit, leaseUntil) {
      const { rows } = await sql<{
        id: string;
        audience: "barber" | "customer";
        recipient_user_id: string | null;
        appointment_id: string | null;
        appointment_start: Date | null;
        title: string;
        body: string;
        url: string;
        actions: string[];
        urgent: boolean;
        expires_at: Date | null;
        attempts: number;
      }>`
        with due as (
          select id from app.notifications
          where push_status = 'pending' and next_attempt_at <= ${now}
          order by next_attempt_at
          limit ${limit}
          for update skip locked
        )
        update app.notifications n set next_attempt_at = ${leaseUntil}
        from due where n.id = due.id
        returning n.id, n.audience, n.recipient_user_id, n.appointment_id,
          (select lower(a.period) from app.appointments a where a.id = n.appointment_id) as appointment_start,
          n.title, n.body, n.url, n.actions, n.urgent, n.expires_at, n.attempts`.execute(db);
      return rows
        .map(
          (r): PendingNotification => ({
            id: String(r.id),
            mailbox: mailboxOf(r.audience, r.recipient_user_id),
            appointmentId: r.appointment_id,
            appointmentStart: r.appointment_start ? new Date(r.appointment_start) : null,
            title: r.title,
            body: r.body,
            url: r.url,
            actions: r.actions as NoticeAction[],
            urgent: r.urgent,
            expiresAt: r.expires_at ? new Date(r.expires_at) : null,
            attempts: r.attempts,
          }),
        )
        .sort((a, b) => Number(a.id) - Number(b.id));
    },

    async subscriptionsFor(m) {
      const rows = await db
        .selectFrom("app.push_subscriptions")
        .select(["auth_user_id", "endpoint", "p256dh", "auth_secret"])
        .where(subsOf(m))
        .orderBy("id")
        .execute();
      return rows.map((r): StoredSubscription => ({ userId: r.auth_user_id, endpoint: r.endpoint, p256dh: r.p256dh, authSecret: r.auth_secret }));
    },

    async markSent(id, at) {
      await db
        .updateTable("app.notifications")
        .set({ push_status: "sent", sent_at: at, next_attempt_at: null, last_error: null })
        .where("id", "=", id)
        .execute();
    },

    async markRetry(id, attempts, nextAt, code) {
      await db
        .updateTable("app.notifications")
        .set({ push_status: "pending", attempts, next_attempt_at: nextAt, last_error: code })
        .where("id", "=", id)
        .execute();
    },

    async markFinal(id, status, code) {
      await db.updateTable("app.notifications").set({ push_status: status, next_attempt_at: null, last_error: code }).where("id", "=", id).execute();
    },

    async deleteSubscription(endpoint) {
      await db.deleteFrom("app.push_subscriptions").where("endpoint", "=", endpoint).execute();
    },

    async recordPushResult(endpoint, ok, at) {
      await db
        .updateTable("app.push_subscriptions")
        .set(ok ? { failure_count: 0, last_success_at: at } : { failure_count: sql`least(failure_count + 1, 32767)` })
        .where("endpoint", "=", endpoint)
        .execute();
    },

    async upsertSubscription(s) {
      const values = { auth_user_id: s.userId, audience: s.audience, endpoint: s.endpoint, p256dh: s.p256dh, auth_secret: s.authSecret, created_at: s.at };
      await db
        .insertInto("app.push_subscriptions")
        .values(values)
        .onConflict((oc) =>
          oc.column("endpoint").doUpdateSet({
            auth_user_id: s.userId,
            audience: s.audience,
            p256dh: s.p256dh,
            auth_secret: s.authSecret,
            created_at: s.at,
            failure_count: 0,
            last_success_at: null,
          }),
        )
        .execute();
    },

    async removeSubscription(userId, endpoint) {
      if (!UUID.test(userId)) return;
      await db.deleteFrom("app.push_subscriptions").where("auth_user_id", "=", userId).where("endpoint", "=", endpoint).execute();
    },

    async subscriptionOwner(endpoint) {
      const r = await db.selectFrom("app.push_subscriptions").select(["auth_user_id", "audience"]).where("endpoint", "=", endpoint).executeTakeFirst();
      return r ? { userId: r.auth_user_id, audience: r.audience } : null;
    },

    async inbox(m, since, limit) {
      const rows = await db
        .selectFrom("app.notifications")
        .select(["id", "kind", "title", "body", "url", "created_at", "read_at", "expires_at", "push_status"])
        .where(inMailbox(m))
        .where("created_at", ">=", since)
        .orderBy("created_at", "desc")
        .orderBy("id", "desc")
        .limit(limit)
        .execute();
      return rows.map(
        (r): InboxRow => ({
          id: String(r.id),
          kind: r.kind,
          title: r.title,
          body: r.body,
          url: r.url,
          createdAt: new Date(r.created_at),
          readAt: r.read_at ? new Date(r.read_at) : null,
          expiresAt: r.expires_at ? new Date(r.expires_at) : null,
          pushStatus: r.push_status,
        }),
      );
    },

    async unreadCount(m, since) {
      const r = await db
        .selectFrom("app.notifications")
        .select((eb) => eb.fn.countAll<string>().as("n"))
        .where(inMailbox(m))
        .where("created_at", ">=", since)
        .where("read_at", "is", null)
        .executeTakeFirstOrThrow();
      return Number(r.n);
    },

    async markRead(m, ids, at) {
      const valid = ids.filter(isId);
      if (valid.length === 0) return;
      await db.updateTable("app.notifications").set({ read_at: at }).where(inMailbox(m)).where("id", "in", valid).where("read_at", "is", null).execute();
    },

    async useAction(id, action, m, at) {
      if (!isId(id)) return null;
      const r = await db
        .updateTable("app.notifications")
        .set({ action_used_at: at })
        .where("id", "=", id)
        .where(inMailbox(m))
        .where("action_used_at", "is", null)
        .where("appointment_id", "is not", null)
        .where(sql<boolean>`${action} = any (actions)`)
        .where((eb) => eb.or([eb("expires_at", "is", null), eb("expires_at", ">", at)]))
        .returning("appointment_id")
        .executeTakeFirst();
      return r?.appointment_id ? { appointmentId: r.appointment_id } : null;
    },

    async forgetCustomer(customerId) {
      if (!UUID.test(customerId)) return;
      // RF-44: los avisos sobre esa persona: los suyos, los de Colo sobre sus turnos y el de su vinculación.
      await db
        .deleteFrom("app.notifications")
        .where((eb) =>
          eb.or([
            eb("customer_id", "=", customerId),
            eb("appointment_id", "in", eb.selectFrom("app.appointments").select("id").where("customer_id", "=", customerId)),
            eb.and([eb("kind", "=", "customer_linked"), eb("dedupe_key", "like", `%${customerId}%`)]),
          ]),
        )
        .execute();
    },

    async forgetUser(userId) {
      if (!UUID.test(userId)) return;
      await db.deleteFrom("app.notifications").where("recipient_user_id", "=", userId).execute();
      await db.deleteFrom("app.push_subscriptions").where("auth_user_id", "=", userId).execute();
    },
  };
}
