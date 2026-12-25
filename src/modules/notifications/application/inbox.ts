import type { Actor } from "@/modules/identity";
import { ok, type Result } from "@/shared/kernel";
import { isExpired } from "../domain/delivery";
import { mailboxOf, NOT_ALLOWED } from "./mailbox";
import type { InboxRow, NotificationsDeps } from "./ports";

/** DA-8: la bandeja muestra los avisos de los últimos 90 días. */
export const INBOX_DAYS = 90;
const INBOX_LIMIT = 100;
const DAY_MS = 86_400_000;
const since = (now: Date) => new Date(now.getTime() - INBOX_DAYS * DAY_MS);

/** RF-17: "No llegó al celular" (agotó los reintentos) o "Vencido" (sin acciones). */
export type InboxState = "undelivered" | "expired" | null;

export type InboxItem = {
  id: string;
  kind: string;
  title: string;
  body: string;
  url: string;
  createdAt: Date;
  unread: boolean;
  state: InboxState;
};

function stateOf(r: InboxRow, now: Date): InboxState {
  if (r.pushStatus === "expired" || isExpired(r.expiresAt, now)) return "expired";
  return r.pushStatus === "failed" ? "undelivered" : null;
}

/** RF-14, RF-17: la bandeja propia (o la de Colo, DA-10), del más nuevo al más viejo; `limit` pide solo los últimos (la ventana de la campana). */
export async function getInbox(deps: NotificationsDeps, actor: Actor, now: Date, limit = INBOX_LIMIT): Promise<Result<InboxItem[], "NOT_ALLOWED">> {
  const who = mailboxOf(actor);
  if (!who) return NOT_ALLOWED;
  const rows = await deps.transaction((tx) => tx.inbox(who.mailbox, since(now), Math.min(limit, INBOX_LIMIT)));
  return ok(
    rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, url: r.url, createdAt: r.createdAt, unread: r.readAt === null, state: stateOf(r, now) })),
  );
}

/** RF-14: la cantidad de no leídos para la campana. Sin sesión, 0. */
export async function unreadCount(deps: NotificationsDeps, actor: Actor, now: Date): Promise<number> {
  const who = mailboxOf(actor);
  if (!who) return 0;
  // Una sola consulta y va en cada pantalla (la campana): sin transacción.
  return deps.read((tx) => tx.unreadCount(who.mailbox, since(now)));
}

/** RF-15, DA-7: al abrir la bandeja, marca leídos los que se ven (solo los propios). */
export async function markInboxRead(deps: NotificationsDeps, actor: Actor, ids: string[], now: Date): Promise<Result<void, "NOT_ALLOWED">> {
  const who = mailboxOf(actor);
  if (!who) return NOT_ALLOWED;
  const clean = ids.filter((id) => /^\d{1,18}$/.test(id));
  if (clean.length > 0) await deps.transaction((tx) => tx.markRead(who.mailbox, clean, now));
  return ok(undefined);
}
