import type { ActionTokenClaims } from "@/shared/security/action-token";
import type { NoticeAction, NoticeAudience, NoticeKind, NotifyInput, Recipient } from "../domain/notice";

/** Lo que devuelve `notify` (plan §4). */
export type NotifyResult = "queued" | "duplicate" | "no_recipient";

/**
 * Puerto para crear avisos (plan §4, contrato de la 007 y la 008). Escribe en la bandeja dentro de la transacción
 * del que llama; nunca manda el push ni lanza por él. `src/server/notifications.ts` lo arma con `notifierFor(tx)`.
 */
export interface Notifier {
  notify(input: NotifyInput, now: Date): Promise<NotifyResult>;
}

/** Bandeja de quién: Colo como rol (DA-10) o un usuario (titular o sesión de invitado). */
export type Mailbox = { audience: "barber" } | { audience: "customer"; userId: string };

/** A quién le llega un aviso (RF-32 a RF-34). null: a nadie (cliente sin cuenta ni sesión que haya sacado el turno). */
export type Resolution =
  | { audience: "barber" }
  | { audience: "customer"; userIds: string[]; customerId: string; forName: string | null }
  | null;

/** Lo implementa el servidor con SQL de Clientes e Identidad (plan §5). */
export interface RecipientDirectory {
  resolve(r: Recipient): Promise<Resolution>;
}

export type PushStatus = "pending" | "sent" | "failed" | "skipped" | "expired";

export type NewNotification = {
  mailbox: Mailbox;
  /** De quién habla el aviso (RF-44). Para Colo, si es null, la base usa el cliente del turno. */
  customerId: string | null;
  appointmentId: string | null;
  kind: NoticeKind;
  title: string;
  body: string;
  url: string;
  actions: NoticeAction[];
  dedupeKey: string;
  urgent: boolean;
  createdAt: Date;
  expiresAt: Date | null;
  pushStatus: "pending" | "skipped" | "expired";
  /** Solo para `pending`. */
  nextAttemptAt: Date | null;
};

/** Un aviso que hay que mandar por push, con el inicio de su turno (para las acciones). */
export type PendingNotification = {
  id: string;
  mailbox: Mailbox;
  appointmentId: string | null;
  appointmentStart: Date | null;
  title: string;
  body: string;
  url: string;
  actions: NoticeAction[];
  urgent: boolean;
  expiresAt: Date | null;
  /** Reintentos ya programados (0 a 5). */
  attempts: number;
};

export type StoredSubscription = { userId: string; endpoint: string; p256dh: string; authSecret: string };

/** Lo que manda el navegador al activar los avisos (PushSubscription.toJSON()). */
export type BrowserSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };

export type InboxRow = {
  id: string;
  kind: string;
  title: string;
  body: string;
  url: string;
  createdAt: Date;
  readAt: Date | null;
  expiresAt: Date | null;
  pushStatus: PushStatus;
};

/** SQL en `infrastructure/notifications-store.ts`; doble en `memory-deps.ts`. */
export interface NotificationsTx {
  /** `on conflict (dedupe_key) do nothing` (RF-23). */
  insert(n: NewNotification): Promise<"inserted" | "duplicate">;
  hasSubscriptions(m: Mailbox): Promise<boolean>;
  /**
   * Toma hasta `limit` pendientes con `next_attempt_at <= now` (`for update skip locked`) y les corre
   * `next_attempt_at` a `leaseUntil`: otro tic que corre a la vez no los toma (caso 13), y si este se corta, el
   * siguiente los retoma. Así no se tiene la transacción abierta mientras se manda el push.
   */
  takeDue(now: Date, limit: number, leaseUntil: Date): Promise<PendingNotification[]>;
  subscriptionsFor(m: Mailbox): Promise<StoredSubscription[]>;
  markSent(id: string, at: Date): Promise<void>;
  /** Vuelve a `pending` con `attempts` reintentos programados. `code`: solo un código (RNF-3). */
  markRetry(id: string, attempts: number, nextAt: Date, code: string): Promise<void>;
  markFinal(id: string, status: "failed" | "expired" | "skipped", code: string | null): Promise<void>;
  /** RF-20: la suscripción ya no existe. */
  deleteSubscription(endpoint: string): Promise<void>;
  recordPushResult(endpoint: string, ok: boolean, at: Date): Promise<void>;
  /** RF-12: si el endpoint ya estaba (otra sesión), pasa a este usuario. */
  upsertSubscription(s: StoredSubscription & { audience: NoticeAudience; at: Date }): Promise<void>;
  /** Solo si es de ese usuario. */
  removeSubscription(userId: string, endpoint: string): Promise<void>;
  subscriptionOwner(endpoint: string): Promise<{ userId: string; audience: NoticeAudience } | null>;
  inbox(m: Mailbox, since: Date, limit: number): Promise<InboxRow[]>;
  unreadCount(m: Mailbox, since: Date): Promise<number>;
  /** Solo los de esa bandeja. */
  markRead(m: Mailbox, ids: string[], at: Date): Promise<void>;
  /**
   * RF-40: marca la acción como usada si el aviso es de esa bandeja, tiene esa acción y un turno, no venció y no
   * se usó. Devuelve el turno, o null si no corresponde (y no marca nada).
   */
  useAction(id: string, action: NoticeAction, m: Mailbox, at: Date): Promise<{ appointmentId: string } | null>;
  /** RF-44: borra los avisos sobre ese cliente (incluidos los de Colo sobre sus turnos). */
  forgetCustomer(customerId: string): Promise<void>;
  /** RF-44: borra las suscripciones y los avisos de ese usuario. */
  forgetUser(userId: string): Promise<void>;
}

/** Manda un push ya cifrado; devuelve el código HTTP del servicio de push o "network". Nunca lanza por la red. */
export interface PushSender {
  send(
    sub: StoredSubscription,
    payload: string,
    opts: { ttl: number; urgency: "normal" | "high"; topic?: string },
  ): Promise<number | "network">;
}

/** Firma y verifica tokens de acciones directas (con el secreto; lo arma el servidor). */
export interface ActionSigner {
  sign(claims: ActionTokenClaims): string;
  verify(token: string, now: Date): ActionTokenClaims | null;
}

export type NotificationsDeps = {
  transaction<T>(fn: (tx: NotificationsTx) => Promise<T>): Promise<T>;
  /** Una sola lectura, sin transacción (dos idas y vueltas menos a la base). Para lo que va en cada pantalla (la campana). */
  read<T>(fn: (tx: NotificationsTx) => Promise<T>): Promise<T>;
  /** null: sin claves de push (caso 18): la bandeja anda, el push no. */
  push: PushSender | null;
  /** null: sin ACTION_TOKEN_SECRET (va junto con las claves de push). */
  actions: ActionSigner | null;
  /** Milisegundos de un reloj monótono, para el presupuesto del envío. */
  elapsedMs(): number;
};
