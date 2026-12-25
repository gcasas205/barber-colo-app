import type { NoticeAudience } from "../domain/notice";
import type {
  ActionSigner,
  Mailbox,
  NewNotification,
  NotificationsDeps,
  NotificationsTx,
  PendingNotification,
  PushSender,
  PushStatus,
  RecipientDirectory,
  Resolution,
  StoredSubscription,
} from "./ports";

/**
 * Doble de test de Avisos (en memoria), con las mismas garantías que la base: `dedupe_key` y `endpoint` únicos,
 * `takeDue` que no entrega dos veces el mismo aviso y `useAction` de una sola vez. Lo usan los tests de casos de uso.
 */
export type MemoryNotice = NewNotification & {
  id: string;
  pushStatus: PushStatus;
  attempts: number;
  sentAt: Date | null;
  lastError: string | null;
  readAt: Date | null;
  actionUsedAt: Date | null;
};
export type MemorySubscription = StoredSubscription & { audience: NoticeAudience; failures: number; lastSuccessAt: Date | null };

const owns = (m: Mailbox, n: Pick<NewNotification, "mailbox">) =>
  m.audience === "barber" ? n.mailbox.audience === "barber" : n.mailbox.audience === "customer" && n.mailbox.userId === m.userId;
const subMatches = (m: Mailbox, s: MemorySubscription) =>
  m.audience === "barber" ? s.audience === "barber" : s.audience === "customer" && s.userId === m.userId;

export function memoryNotifications(opts: { appointments?: Map<string, { start: Date; customerId: string }> } = {}) {
  const appointments = opts.appointments ?? new Map<string, { start: Date; customerId: string }>();
  const notices: MemoryNotice[] = [];
  const subs: MemorySubscription[] = [];
  let nextId = 1;
  const find = (id: string) => notices.find((n) => n.id === id);

  const tx: NotificationsTx = {
    insert: async (n) => {
      if (notices.some((x) => x.dedupeKey === n.dedupeKey)) return "duplicate";
      const customerId = n.customerId ?? (n.appointmentId ? (appointments.get(n.appointmentId)?.customerId ?? null) : null);
      notices.push({ ...n, customerId, id: String(nextId++), attempts: 0, sentAt: null, lastError: null, readAt: null, actionUsedAt: null });
      return "inserted";
    },
    hasSubscriptions: async (m) => subs.some((s) => subMatches(m, s)),
    takeDue: async (now, limit, leaseUntil) => {
      const due = notices
        .filter((n) => n.pushStatus === "pending" && n.nextAttemptAt !== null && n.nextAttemptAt <= now)
        .sort((a, b) => a.nextAttemptAt!.getTime() - b.nextAttemptAt!.getTime())
        .slice(0, limit);
      return due.map((n): PendingNotification => {
        n.nextAttemptAt = leaseUntil;
        return {
          id: n.id,
          mailbox: n.mailbox,
          appointmentId: n.appointmentId,
          appointmentStart: n.appointmentId ? (appointments.get(n.appointmentId)?.start ?? null) : null,
          title: n.title,
          body: n.body,
          url: n.url,
          actions: [...n.actions],
          urgent: n.urgent,
          expiresAt: n.expiresAt,
          attempts: n.attempts,
        };
      });
    },
    subscriptionsFor: async (m) => subs.filter((s) => subMatches(m, s)).map(({ userId, endpoint, p256dh, authSecret }) => ({ userId, endpoint, p256dh, authSecret })),
    markSent: async (id, at) => void Object.assign(find(id)!, { pushStatus: "sent", sentAt: at, nextAttemptAt: null, lastError: null }),
    markRetry: async (id, attempts, nextAt, code) => void Object.assign(find(id)!, { pushStatus: "pending", attempts, nextAttemptAt: nextAt, lastError: code }),
    markFinal: async (id, status, code) => void Object.assign(find(id)!, { pushStatus: status, nextAttemptAt: null, lastError: code }),
    deleteSubscription: async (endpoint) => {
      const i = subs.findIndex((s) => s.endpoint === endpoint);
      if (i >= 0) subs.splice(i, 1);
    },
    recordPushResult: async (endpoint, ok, at) => {
      const s = subs.find((x) => x.endpoint === endpoint);
      if (s) Object.assign(s, ok ? { failures: 0, lastSuccessAt: at } : { failures: s.failures + 1 });
    },
    upsertSubscription: async ({ userId, audience, endpoint, p256dh, authSecret }) => {
      const s = { userId, audience, endpoint, p256dh, authSecret };
      const old = subs.find((x) => x.endpoint === endpoint);
      if (old) Object.assign(old, s);
      else subs.push({ ...s, failures: 0, lastSuccessAt: null });
    },
    removeSubscription: async (userId, endpoint) => {
      const i = subs.findIndex((s) => s.endpoint === endpoint && s.userId === userId);
      if (i >= 0) subs.splice(i, 1);
    },
    subscriptionOwner: async (endpoint) => {
      const s = subs.find((x) => x.endpoint === endpoint);
      return s ? { userId: s.userId, audience: s.audience } : null;
    },
    inbox: async (m, since, limit) =>
      notices
        .filter((n) => owns(m, n) && n.createdAt >= since)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || Number(b.id) - Number(a.id))
        .slice(0, limit)
        .map((n) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, url: n.url, createdAt: n.createdAt, readAt: n.readAt, expiresAt: n.expiresAt, pushStatus: n.pushStatus })),
    unreadCount: async (m, since) => notices.filter((n) => owns(m, n) && n.createdAt >= since && n.readAt === null).length,
    markRead: async (m, ids, at) => {
      for (const n of notices) if (ids.includes(n.id) && owns(m, n) && n.readAt === null) n.readAt = at;
    },
    useAction: async (id, action, m, at) => {
      const n = find(id);
      if (!n || !owns(m, n) || n.actionUsedAt !== null || !n.actions.includes(action) || n.appointmentId === null) return null;
      if (n.expiresAt !== null && n.expiresAt <= at) return null;
      n.actionUsedAt = at;
      return { appointmentId: n.appointmentId };
    },
    forgetCustomer: async (customerId) => {
      for (let i = notices.length - 1; i >= 0; i--) if (notices[i]!.customerId === customerId) notices.splice(i, 1);
    },
    forgetUser: async (userId) => {
      for (let i = notices.length - 1; i >= 0; i--) {
        const mb = notices[i]!.mailbox;
        if (mb.audience === "customer" && mb.userId === userId) notices.splice(i, 1);
      }
      for (let i = subs.length - 1; i >= 0; i--) if (subs[i]!.userId === userId) subs.splice(i, 1);
    },
  };

  return { tx, notices, subs, appointments };
}

/** Servicio de push falso: registra lo enviado y responde lo que diga `respond` (por defecto 201). */
export function fakePush(respond: (sub: StoredSubscription) => number | "network" | Promise<number | "network"> = () => 201) {
  const sent: { endpoint: string; payload: unknown; ttl: number; urgency: string }[] = [];
  const sender: PushSender = {
    send: async (sub, payload, opts) => {
      const status = await respond(sub);
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload), ttl: opts.ttl, urgency: opts.urgency });
      return status;
    },
  };
  return { sender, sent };
}

/** Firma falsa y legible: "tok:<aviso>:<acción>:<usuario>:<vencimiento>". */
export const fakeSigner: ActionSigner = {
  sign: (c) => `tok:${c.n}:${c.a}:${c.u}:${c.e}`,
  verify: (token, now) => {
    const [tag, n, a, u, e] = token.split(":");
    if (tag !== "tok" || !n || !a || !u || !e) return null;
    return now.getTime() < Number(e) ? { n, a, u, e: Number(e) } : null;
  },
};

/** Directorio fijo: Colo siempre; cada cliente, lo que diga el mapa (sin entrada = nadie, RF-34). */
export function fixedDirectory(customers: Record<string, Exclude<Resolution, null | { audience: "barber" }>>): RecipientDirectory {
  return {
    resolve: async (r) => (r.to === "barber" ? { audience: "barber" } : (customers[r.customerId] ?? null)),
  };
}

export function memoryDeps(m: ReturnType<typeof memoryNotifications>, push: PushSender | null, actions: ActionSigner | null = fakeSigner): NotificationsDeps {
  let clock = 0;
  return { transaction: (fn) => fn(m.tx), read: (fn) => fn(m.tx), push, actions, elapsedMs: () => clock++ };
}
