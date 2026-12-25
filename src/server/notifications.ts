import "server-only";
import { after } from "next/server";
import {
  deliverPending,
  noticesForAppointmentEvent,
  notify,
  type ActionSigner,
  type AppointmentFact,
  type NotificationsDeps,
  type Notifier,
  type PushSender,
  type RecipientDirectory,
} from "@/modules/notifications";
import { createNotificationsStore } from "@/modules/notifications/infrastructure/notifications-store";
import { createWebPushSender } from "@/modules/notifications/infrastructure/web-push-sender";
import type { AppointmentEvent } from "@/modules/appointments";
import { pushEnv } from "@/shared/config/env";
import { database, type Database } from "@/shared/db/client";
import { guarded } from "@/shared/db/guarded";
import { signActionToken, verifyActionToken } from "@/shared/security/action-token";

/** Presupuesto del envío (plan §4): lo que no entra sale en el tic siguiente. */
export const DELIVERY_BUDGET_MS = 8000;

/**
 * RF-32 a RF-34 (plan §5): a quién le llega un aviso de cliente. Titular o persona a cargo → la cuenta (P-16);
 * invitado → solo la sesión que sacó ese turno (002 RF-17); si no (lo cargó Colo, o está dado de baja), nadie.
 */
export function recipientDirectory(db: Database): RecipientDirectory {
  return {
    async resolve(r) {
      if (r.to === "barber") return { audience: "barber" };
      const c = await db
        .selectFrom("app.customers")
        .select(["role", "account_user_id", "full_name", "anonymized_at"])
        .where("id", "=", r.customerId)
        .executeTakeFirst();
      if (!c || c.anonymized_at !== null) return null;
      if (c.role !== "guest") {
        if (!c.account_user_id) return null;
        return { audience: "customer", userIds: [c.account_user_id], customerId: r.customerId, forName: c.role === "dependent" ? c.full_name : null };
      }
      if (!r.appointmentId) return null;
      const device = await db
        .selectFrom("app.appointment_events as e")
        .innerJoin("app.guest_devices as g", "g.auth_user_id", "e.actor_user_id")
        .select("e.actor_user_id")
        .where("e.appointment_id", "=", r.appointmentId)
        .where("e.kind", "=", "booked")
        .where("e.actor", "=", "customer")
        .where("g.customer_id", "=", r.customerId)
        .executeTakeFirst();
      return device?.actor_user_id ? { audience: "customer", userIds: [device.actor_user_id], customerId: r.customerId, forName: null } : null;
    },
  };
}

/**
 * RF-36: de estos turnos, cuáles le llegan al celular de su cliente (mismo criterio que `recipientDirectory`: la
 * cuenta, o el celular del invitado que lo sacó, con una suscripción guardada). Para la marca de la agenda.
 */
export async function reachableAppointments(appointmentIds: string[], db: Database = database()): Promise<Set<string>> {
  if (appointmentIds.length === 0) return new Set();
  const rows = await db
    .selectFrom("app.appointments as a")
    .innerJoin("app.customers as c", "c.id", "a.customer_id")
    .select("a.id")
    .where("a.id", "in", appointmentIds)
    .where("c.anonymized_at", "is", null)
    .where((eb) =>
      eb.or([
        eb.and([
          eb("c.role", "!=", "guest"),
          eb.exists(eb.selectFrom("app.push_subscriptions as s").select("s.id").whereRef("s.auth_user_id", "=", "c.account_user_id")),
        ]),
        eb.and([
          eb("c.role", "=", "guest"),
          eb.exists(
            eb
              .selectFrom("app.appointment_events as e")
              .innerJoin("app.guest_devices as g", "g.auth_user_id", "e.actor_user_id")
              .innerJoin("app.push_subscriptions as s", "s.auth_user_id", "e.actor_user_id")
              .select("e.id")
              .whereRef("e.appointment_id", "=", "a.id")
              .whereRef("g.customer_id", "=", "c.id")
              .where("e.kind", "=", "booked")
              .where("e.actor", "=", "customer"),
          ),
        ]),
      ]),
    )
    .execute();
  return new Set(rows.map((r) => r.id));
}

/** Plan §4: el `Notifier` de la 007 y la 008, con la transacción del que llama (el aviso va con el cambio). */
export function notifierFor(tx: Database): Notifier {
  const store = createNotificationsStore(tx);
  const directory = recipientDirectory(tx);
  return { notify: (input, now) => notify(store, directory, input, now) };
}

type PushConfig = { push: PushSender | null; secret: string | null };

function configFromEnv(): PushConfig {
  const env = pushEnv();
  if (!env) return { push: null, secret: null };
  const keys = { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT };
  return { push: createWebPushSender(keys), secret: env.ACTION_TOKEN_SECRET };
}

const signer = (secret: string): ActionSigner => ({
  sign: (c) => signActionToken(secret, c),
  verify: (token, now) => verifyActionToken(secret, token, now),
});

/** Casos de uso de Avisos con su propia transacción (bandeja, suscripciones, envío). Sin claves: sin push (caso 18). */
export function notificationsDeps(db: Database = database(), config: PushConfig = configFromEnv()): NotificationsDeps {
  return {
    transaction: (fn) => db.transaction().execute((tx) => fn(createNotificationsStore(tx))),
    read: (fn) => fn(createNotificationsStore(db)),
    push: config.push,
    actions: config.secret ? signer(config.secret) : null,
    elapsedMs: () => performance.now(),
  };
}

/** La clave pública VAPID para la tarjeta (va como prop: no hace falta recompilar). Sin claves (caso 18): null. */
export function pushPublicKey(): string | null {
  try {
    return pushEnv()?.VAPID_PUBLIC_KEY ?? null;
  } catch {
    return null; // claves a medio cargar: como sin claves
  }
}

/** Un código para el log, nunca el mensaje (puede traer datos, RNF-3). */
const codeOf = (e: unknown) => String((e as { code?: unknown } | null)?.code ?? (e instanceof Error ? e.name : "ERROR"));

/**
 * RF-18: manda los pendientes después de responder (`after()`), sin que espere quien hizo el cambio. Sin pedido
 * HTTP (tests, scripts) o sin claves, no hace nada: los levanta el tic de cada minuto.
 */
export function deliverSoon(): void {
  try {
    if (!pushEnv()) return;
    after(async () => {
      try {
        await deliverPending(notificationsDeps(), new Date(), DELIVERY_BUDGET_MS);
      } catch (e) {
        console.warn("[avisos] envío inmediato fallido:", codeOf(e));
      }
    });
  } catch {
    // Fuera de un pedido (o claves a medio cargar): lo levanta el tic.
  }
}

/** Lo que hace falta del turno para el texto del aviso (persona, titular, servicio y precio). */
async function appointmentFact(tx: Database, eventId: string, e: AppointmentEvent): Promise<AppointmentFact | null> {
  const a = await tx
    .selectFrom("app.appointments as a")
    .innerJoin("app.customers as c", "c.id", "a.customer_id")
    .innerJoin("app.services as s", "s.id", "a.service_id")
    .select((eb) => [
      "a.customer_id",
      "a.price_cents",
      "a.status",
      "c.full_name",
      "c.role",
      "s.name as service_name",
      eb
        .selectFrom("app.customers as h")
        .select("h.full_name")
        .whereRef("h.account_user_id", "=", "c.account_user_id")
        .where("h.role", "=", "holder")
        .as("holder_name"),
    ])
    .where("a.id", "=", e.appointmentId)
    .executeTakeFirst();
  if (!a) return null;
  return {
    eventId,
    appointmentId: e.appointmentId,
    customerId: a.customer_id,
    personName: a.full_name,
    // RF-32: el titular hizo el cambio por una persona a cargo (los cambios de Colo no lo nombran).
    holderName: a.role === "dependent" && e.actor === "customer" ? (a.holder_name ?? null) : null,
    serviceName: a.service_name,
    priceCents: a.price_cents,
    kind: e.kind,
    actor: e.actor,
    from: e.from ? { start: e.from.start } : null,
    to: e.to ? { start: e.to.start } : null,
    late: e.late,
    reason: e.reason,
    status: a.status,
  };
}

/**
 * RF-25 a RF-30: después de guardar un evento de turno, sus avisos, en la misma transacción. Si algo falla
 * (incluso un error de la base), vuelve al savepoint y el cambio del turno sigue (RF-22). Devuelve si quedó algún
 * aviso para mandar.
 */
export async function noticesForEvent(tx: Database, notifier: Notifier, eventId: string, e: AppointmentEvent): Promise<boolean> {
  return guarded(
    tx,
    async () => {
      const fact = await appointmentFact(tx, eventId, e);
      let queued = false;
      for (const input of fact ? noticesForAppointmentEvent(fact) : []) {
        if ((await notifier.notify(input, e.at)) === "queued") queued = true;
      }
      return queued;
    },
    (err) => {
      console.warn("[avisos] no se pudo crear el aviso del turno:", codeOf(err));
      return false;
    },
  );
}

/** RF-31: Colo se entera cuando una cuenta se registró con el celular de un cliente sin cuenta: tiene que decidir si es el mismo (005 RF-18). */
export async function noticeForLinking(tx: Database, notifier: Notifier, l: { manualId: string; targetId: string; at: Date }): Promise<boolean> {
  return guarded(
    tx,
    async () => {
      const manual = await tx.selectFrom("app.customers").select("full_name").where("id", "=", l.manualId).executeTakeFirst();
      const account = await tx.selectFrom("app.customers").select("full_name").where("id", "=", l.targetId).executeTakeFirst();
      if (!manual || !account) return false;
      const r = await notifier.notify(
        {
          recipient: { to: "barber" },
          kind: "customer_linked",
          data: { personName: manual.full_name, accountName: account.full_name },
          appointmentId: null,
          url: "/colo/clientes",
          // Con los dos clientes: así `forgetCustomer` lo encuentra al dar de baja a cualquiera (RF-44).
          dedupeKey: `customer_linked:${l.targetId}:${l.manualId}:${l.at.getTime()}`,
        },
        l.at,
      );
      return r === "queued";
    },
    (err) => {
      console.warn("[avisos] no se pudo crear el aviso de vinculación:", codeOf(err));
      return false;
    },
  );
}
