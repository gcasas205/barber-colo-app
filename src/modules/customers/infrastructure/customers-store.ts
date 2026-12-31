import { sql, type Selectable } from "kysely";
import { ACTIVE_STATUSES } from "@/modules/appointments";
import type { Database } from "@/shared/db/client";
import type { AppCustomers } from "@/shared/db/types";
import { PhoneConflictError, type CustomerRow, type CustomersStore, type CustomersTx } from "../application/ports";
import { accumulatesVisits } from "../domain/loyalty";
import type { PhoneE164 } from "../domain/phone";

const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === "23505";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toRow(r: Selectable<AppCustomers>): CustomerRow {
  return {
    id: r.id,
    role: r.role,
    accountUserId: r.account_user_id,
    fullName: r.full_name,
    phone: r.phone_e164 as PhoneE164 | null,
    birthday: r.birth_day !== null && r.birth_month !== null ? { day: r.birth_day, month: r.birth_month } : null,
    nickname: r.nickname,
    isDemo: r.is_demo,
    createdAt: new Date(r.created_at),
    linkedTo: r.linked_to,
  };
}

/** Operaciones de Clientes sobre una transacción ya abierta (spec 006: `src/server/customers.ts` les suma avisos). */
export function createCustomersTx(db: Database): CustomersTx {
  const active = () => db.selectFrom("app.customers").where("linked_to", "is", null).where("anonymized_at", "is", null);
  return {
    async lockPhoneOwner(phone) {
      const r = await active().selectAll().where("phone_e164", "=", phone).forUpdate().executeTakeFirst();
      return r ? toRow(r) : null;
    },
    async getCustomer(id) {
      const r = await db.selectFrom("app.customers").selectAll().where("id", "=", id).executeTakeFirst();
      return r ? toRow(r) : null;
    },
    async updateProfile(id, p) {
      try {
        await db
          .updateTable("app.customers")
          .set({
            full_name: p.fullName,
            phone_e164: p.phone,
            birth_day: p.birthday?.day ?? null,
            birth_month: p.birthday?.month ?? null,
            updated_at: sql`now()`,
          })
          .where("id", "=", id)
          .execute();
      } catch (e) {
        if (isUniqueViolation(e)) throw new PhoneConflictError();
        throw e;
      }
    },
    async linkGuest(guestId, holderId) {
      await db.updateTable("app.customers").set({ linked_to: holderId, updated_at: sql`now()` }).where("id", "=", guestId).execute();
    },
    async recordPhoneChange(c) {
      await db
        .insertInto("app.phone_changes")
        .values({ customer_id: c.customerId, old_phone: c.oldPhone, new_phone: c.newPhone, changed_by: c.changedBy })
        .execute();
    },
    async countGuestAttempts(ipHash, since) {
      const r = await db
        .selectFrom("app.guest_attempts")
        .select((eb) => eb.fn.countAll<string>().as("n"))
        .where("ip_hash", "=", ipHash)
        .where("attempted_at", ">=", since)
        .executeTakeFirstOrThrow();
      return Number(r.n);
    },
    async recordGuestAttempt(ipHash, at) {
      await db.insertInto("app.guest_attempts").values({ ip_hash: ipHash, attempted_at: at }).execute();
    },
    async createGuest(g) {
      try {
        const r = await db
          .insertInto("app.customers")
          .values({ role: "guest", registered_by: "self", full_name: g.fullName, phone_e164: g.phone })
          .returning("id")
          .executeTakeFirstOrThrow();
        return r.id;
      } catch (e) {
        if (isUniqueViolation(e)) throw new PhoneConflictError();
        throw e;
      }
    },
    async addGuestDevice(authUserId, customerId) {
      await db
        .insertInto("app.guest_devices")
        .values({ auth_user_id: authUserId, customer_id: customerId })
        .onConflict((oc) => oc.column("auth_user_id").doUpdateSet({ customer_id: customerId }))
        .execute();
    },
    async findDemoAccount(authUserId) {
      const r = await db.selectFrom("app.demo_accounts").select(["kind", "customer_id"]).where("auth_user_id", "=", authUserId).executeTakeFirst();
      return r ? { kind: r.kind, customerId: r.customer_id } : null;
    },
    async saveDemoAccount(authUserId, kind, customerId) {
      // Si la cuenta de prueba se volvió a crear en Supabase (otro id), se reemplaza la anterior.
      await db
        .insertInto("app.demo_accounts")
        .values({ auth_user_id: authUserId, kind, customer_id: customerId })
        .onConflict((oc) => oc.column("kind").doUpdateSet({ auth_user_id: authUserId, customer_id: customerId }))
        .execute();
    },
    async createDemoHolder(authUserId, fullName) {
      const r = await db
        .insertInto("app.customers")
        .values({ role: "holder", registered_by: "self", account_user_id: authUserId, full_name: fullName, is_demo: true })
        .returning("id")
        .executeTakeFirstOrThrow();
      return r.id;
    },
    async registerAccount(authUserId, { fullName, email }) {
      // El índice único del titular decide la carrera: el que llega segundo no inserta y lee el del primero.
      const created = await db
        .insertInto("app.customers")
        .values({ role: "holder", registered_by: "self", account_user_id: authUserId, full_name: fullName, email, is_demo: false })
        .onConflict((oc) => oc.column("account_user_id").where("role", "=", "holder").doNothing())
        .returningAll()
        .executeTakeFirst();
      if (created) return toRow(created);
      const existing = await db.selectFrom("app.customers").selectAll().where("account_user_id", "=", authUserId).where("role", "=", "holder").executeTakeFirstOrThrow();
      return toRow(existing);
    },
    async listCustomers(limit, after) {
      let q = active()
        .select(["id", "role", "full_name", "phone_e164", "nickname", "is_demo", "created_at"])
        .where("role", "<>", "dependent");
      if (after) q = q.where(sql<boolean>`(created_at, id) < (${after.createdAt}, ${after.id}::uuid)`);
      const rows = await q.orderBy("created_at", "desc").orderBy("id", "desc").limit(limit).execute();
      return rows.map((r) => ({
        id: r.id,
        role: r.role,
        fullName: r.full_name,
        phone: r.phone_e164 as PhoneE164 | null,
        nickname: r.nickname,
        isDemo: r.is_demo,
        createdAt: new Date(r.created_at),
      }));
    },
    async lockHolder(accountUserId) {
      const r = await active().selectAll().where("account_user_id", "=", accountUserId).where("role", "=", "holder").forUpdate().executeTakeFirst();
      return r ? toRow(r) : null;
    },
    async listDependents(accountUserId) {
      const rows = await active()
        .selectAll()
        .where("account_user_id", "=", accountUserId)
        .where("role", "=", "dependent")
        .orderBy("created_at")
        .orderBy("id")
        .execute();
      return rows.map(toRow);
    },
    async createDependent(d) {
      const r = await db
        .insertInto("app.customers")
        .values({
          role: "dependent",
          registered_by: "self",
          account_user_id: d.accountUserId,
          full_name: d.fullName,
          birth_day: d.birthday?.day ?? null,
          birth_month: d.birthday?.month ?? null,
          is_demo: d.isDemo,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      return r.id;
    },
    async updateDependent(id, d) {
      await db
        .updateTable("app.customers")
        .set({ full_name: d.fullName, birth_day: d.birthday?.day ?? null, birth_month: d.birthday?.month ?? null, updated_at: sql`now()` })
        .where("id", "=", id)
        .where("role", "=", "dependent")
        .execute();
    },
    async lockDependent(accountUserId, id) {
      if (!UUID.test(id)) return null;
      const r = await active().selectAll().where("id", "=", id).where("account_user_id", "=", accountUserId).where("role", "=", "dependent").forUpdate().executeTakeFirst();
      return r ? toRow(r) : null;
    },
    async hasUpcomingAppointment(customerId, now) {
      // Lectura de solo existencia sobre la tabla de Turnos (004b, RF-4): misma transacción, misma conexión.
      const r = await db
        .selectFrom("app.appointments")
        .select("id")
        .where("customer_id", "=", customerId)
        .where("status", "in", ACTIVE_STATUSES)
        .where(sql<boolean>`upper(period) > ${now}`)
        .limit(1)
        .executeTakeFirst();
      return !!r;
    },
    async lockCustomers(ids) {
      const valid = ids.filter((id) => UUID.test(id));
      if (valid.length === 0) return [];
      const rows = await db.selectFrom("app.customers").selectAll().where("id", "in", valid).where("anonymized_at", "is", null).orderBy("id").forUpdate().execute();
      return rows.map(toRow);
    },
    async moveAppointments(fromId, toId) {
      // Spec 005, plan §4: escribe en la tabla de Turnos, en la misma transacción que la vinculación.
      const rows = await db
        .updateTable("app.appointments")
        .set({ customer_id: toId, link_nonce: null, link_token_hash: null, updated_at: sql`now()` })
        .where("customer_id", "=", fromId)
        .returning("id")
        .execute();
      return rows.map((r) => r.id).sort();
    },
    async moveAppointmentsBack(ids, fromId, toId) {
      if (ids.length === 0) return;
      await db
        .updateTable("app.appointments")
        .set({ customer_id: toId, updated_at: sql`now()` })
        .where("id", "in", ids)
        .where("customer_id", "=", fromId)
        .execute();
    },
    async reissueLinks(customerId, now, newLink) {
      const rows = await db
        .selectFrom("app.appointments")
        .select("id")
        .where("customer_id", "=", customerId)
        .where("status", "in", ACTIVE_STATUSES)
        .where(sql<boolean>`upper(period) > ${now}`)
        .execute();
      for (const { id } of rows) {
        const { nonce, hash } = newLink(id);
        await db.updateTable("app.appointments").set({ link_nonce: Buffer.from(nonce), link_token_hash: Buffer.from(hash) }).where("id", "=", id).execute();
      }
    },
    async unlinkCustomer(id) {
      try {
        await db.updateTable("app.customers").set({ linked_to: null, updated_at: sql`now()` }).where("id", "=", id).execute();
      } catch (e) {
        if (isUniqueViolation(e)) throw new PhoneConflictError();
        throw e;
      }
    },
    async recordLinking(l) {
      await db
        .insertInto("app.customer_links")
        .values({
          manual_customer_id: l.manualId,
          target_customer_id: l.targetId,
          linked_at: l.at,
          linked_by: l.by,
          linked_by_user_id: l.userId,
          moved_appointment_ids: l.movedAppointmentIds,
          approved_at: l.approved ? l.at : null,
        })
        .execute();
    },
    async openLinkingOf(manualId) {
      if (!UUID.test(manualId)) return null;
      const r = await db
        .selectFrom("app.customer_links")
        .select(["id", "manual_customer_id", "target_customer_id", "moved_appointment_ids", "approved_at"])
        .where("manual_customer_id", "=", manualId)
        .where("unlinked_at", "is", null)
        .executeTakeFirst();
      return r
        ? { id: String(r.id), manualId: r.manual_customer_id, targetId: r.target_customer_id, movedAppointmentIds: r.moved_appointment_ids, pending: r.approved_at === null }
        : null;
    },
    async approveLinking(id, at, movedAppointmentIds) {
      await db.updateTable("app.customer_links").set({ approved_at: at, moved_appointment_ids: movedAppointmentIds }).where("id", "=", id).execute();
    },
    async clearPhone(customerId) {
      await db.updateTable("app.customers").set({ phone_e164: null, updated_at: sql`now()` }).where("id", "=", customerId).execute();
    },
    async closeLinking(id, at, userId) {
      await db.updateTable("app.customer_links").set({ unlinked_at: at, unlinked_by_user_id: userId }).where("id", "=", id).execute();
    },
    async pendingLinkings() {
      const rows = await db
        .selectFrom("app.customer_links as l")
        .innerJoin("app.customers as m", "m.id", "l.manual_customer_id")
        .innerJoin("app.customers as t", "t.id", "l.target_customer_id")
        .select(["l.id", "l.manual_customer_id", "l.target_customer_id", "m.full_name as manual_name", "t.full_name as target_name", "l.linked_at"])
        .where("l.unlinked_at", "is", null)
        .where("l.approved_at", "is", null)
        .orderBy("l.linked_at", "desc")
        .orderBy("l.id", "desc")
        .execute();
      return rows.map((r) => ({
        id: String(r.id),
        manualId: r.manual_customer_id,
        manualName: r.manual_name,
        targetId: r.target_customer_id,
        targetName: r.target_name,
        linkedAt: new Date(r.linked_at),
      }));
    },
    async linkedToHolders(holderIds) {
      const ids = holderIds.filter((id) => UUID.test(id));
      if (ids.length === 0) return [];
      // El destino es el titular o una persona a cargo de su cuenta (misma account_user_id).
      const rows = await db
        .selectFrom("app.customer_links as l")
        .innerJoin("app.customers as m", "m.id", "l.manual_customer_id")
        .innerJoin("app.customers as t", "t.id", "l.target_customer_id")
        .innerJoin("app.customers as h", (j) => j.onRef("h.account_user_id", "=", "t.account_user_id").on("h.role", "=", "holder"))
        .select(["h.id as holder_id", "l.manual_customer_id", "m.full_name as manual_name", "t.role as target_role", "t.full_name as target_name"])
        .where("h.id", "in", ids)
        .where("l.unlinked_at", "is", null)
        .where("l.approved_at", "is not", null) // las pendientes no cuelgan todavía del titular
        .orderBy("l.linked_at")
        .orderBy("l.id")
        .execute();
      return rows.map((r) => ({ holderId: r.holder_id, manualId: r.manual_customer_id, name: r.manual_name, via: r.target_role === "dependent" ? r.target_name : null }));
    },
    async searchCustomers(q, limit) {
      // Sin la extensión unaccent: translate saca las tildes comunes; después, minúsculas (como `searchQuery`).
      const plain = sql<string>`lower(regexp_replace(translate(c.full_name, 'ÁÉÍÓÚÜÑÀÈÌÒÙáéíóúüñàèìòù', 'AEIOUUNAEIOUaeiouunaeiou'), '\\s+', ' ', 'g'))`;
      let query = db
        .selectFrom("app.customers as c")
        .leftJoin("app.customers as h", (j) =>
          j
            .onRef("h.account_user_id", "=", "c.account_user_id")
            .on("h.role", "=", "holder")
            .on("c.role", "=", "dependent")
            .on("h.anonymized_at", "is", null),
        )
        .select(["c.id", "c.role", "c.full_name", "c.nickname", "c.phone_e164", "h.full_name as holder_name", "h.phone_e164 as holder_phone"])
        .where("c.linked_to", "is", null)
        .where("c.anonymized_at", "is", null);
      if (q.accountsOnly) query = query.where("c.role", "<>", "guest");
      if (q.name) query = query.where(plain, "like", `%${q.name}%`);
      else if (q.digits) query = query.where(sql<string>`coalesce(h.phone_e164, c.phone_e164)`, "like", `%${q.digits}%`);
      else return [];
      const rows = await query.orderBy("c.full_name").orderBy("c.id").limit(limit).execute();
      return rows.map((r) => ({
        id: r.id,
        kind: r.role,
        name: r.full_name,
        nickname: r.nickname,
        phone: (r.role === "dependent" ? r.holder_phone : r.phone_e164) as PhoneE164 | null,
        holderName: r.role === "dependent" ? r.holder_name : null,
      }));
    },
    async loyaltyProfiles(ids) {
      const valid = ids.filter((id) => UUID.test(id));
      if (valid.length === 0) return [];
      // Una consulta; también trae a una persona dada de baja (sin cumpleaños) y a un cliente ya vinculado: solo importa su rol.
      const rows = await db
        .selectFrom("app.customers")
        .select(["id", "role", "registered_by", "birth_day", "birth_month"])
        .where("id", "in", valid)
        .execute();
      return rows.map((r) => ({
        customerId: r.id,
        earns: accumulatesVisits({ role: r.role, registeredBy: r.registered_by }),
        birthday: r.birth_day !== null && r.birth_month !== null ? { day: r.birth_day, month: r.birth_month } : null,
      }));
    },
    async birthdayCandidates(pairs) {
      if (pairs.length === 0) return [];
      // Una consulta (se corre una vez por día): con cuenta, sin vincular ni dar de baja, y con (mes, día) entre los pedidos.
      const rows = await db
        .selectFrom("app.customers")
        .select(["id", "full_name", "birth_day", "birth_month"])
        .where("role", "in", ["holder", "dependent"])
        .where("linked_to", "is", null)
        .where("anonymized_at", "is", null)
        .where((eb) => eb.or(pairs.map((p) => eb.and([eb("birth_month", "=", p.month), eb("birth_day", "=", p.day)]))))
        .orderBy("id")
        .execute();
      // El `where` ya exige las dos columnas iguales a un valor: ninguna es null (el tipo de la fila todavía lo admite).
      return rows.map((r) => ({ customerId: r.id, fullName: r.full_name, birthday: { day: r.birth_day!, month: r.birth_month! } }));
    },
    async createManualCustomer(c) {
      try {
        const r = await db
          .insertInto("app.customers")
          .values({ role: "guest", registered_by: "barber", full_name: c.fullName, phone_e164: c.phone, is_demo: c.isDemo })
          .returning("id")
          .executeTakeFirstOrThrow();
        return r.id;
      } catch (e) {
        if (isUniqueViolation(e)) throw new PhoneConflictError();
        throw e;
      }
    },
    async anonymize(id) {
      // RNF-2 de la 004b: el historial queda, sin datos personales. "(demo)" se mantiene por el check de la base.
      await db
        .updateTable("app.customers")
        .set({
          full_name: sql`case when is_demo then 'Cliente dado de baja (demo)' else 'Cliente dado de baja' end`,
          birth_day: null,
          birth_month: null,
          nickname: null,
          anonymized_at: sql`now()`,
          updated_at: sql`now()`,
        })
        .where("id", "=", id)
        .execute();
    },
    async setNickname(customerId, nickname) {
      const r = await db
        .updateTable("app.customers")
        .set({ nickname, updated_at: sql`now()` })
        .where("id", "=", customerId)
        .returning("id")
        .executeTakeFirst();
      return !!r;
    },
  };
}

export function createCustomersStore(db: Database): CustomersStore {
  return { transaction: (fn) => db.transaction().execute((trx) => fn(createCustomersTx(trx))), read: (fn) => fn(createCustomersTx(db)) };
}
