import { actionDeadline } from "../domain/action-token";
import { isExpired, nextAttempt, pushOutcome, pushTtlSeconds } from "../domain/delivery";
import { ACTION_LABEL, ACTION_MODE, openActionUrl, type NoticeAction } from "../domain/notice";
import type { ActionSigner, NotificationsDeps, NotificationsTx, PendingNotification, StoredSubscription } from "./ports";

/** Avisos por tanda: con el presupuesto agotado no se toma otra (lo que queda sale en el tic siguiente). */
const BATCH = 10;
/** Mientras se manda una tanda, ningún otro envío la toma (caso 13); si este se corta, se retoma después. */
const LEASE_MS = 60_000;

export type DeliveryCounts = { sent: number; retried: number; failed: number; expired: number; skipped: number; gone: number };

type PayloadAction = { action: NoticeAction; title: string; mode: "direct"; token: string } | { action: NoticeAction; title: string; mode: "open"; url: string };

/** Botones del push (RF-37 a RF-40). Los que no se pueden armar (sin turno, sin secreto) no salen. */
function payloadActions(n: PendingNotification, sub: StoredSubscription, signer: ActionSigner | null): PayloadAction[] {
  const out: PayloadAction[] = [];
  const start = n.appointmentStart;
  if (n.appointmentId === null || start === null) return out;
  for (const action of n.actions) {
    const title = ACTION_LABEL[action];
    if (ACTION_MODE[action] === "open") {
      out.push({ action, title, mode: "open", url: openActionUrl(action, n.appointmentId, n.mailbox.audience, start) });
      continue;
    }
    const deadline = actionDeadline(n.expiresAt, start);
    if (signer && deadline) out.push({ action, title, mode: "direct", token: signer.sign({ n: n.id, a: action, u: sub.userId, e: deadline.getTime() }) });
  }
  return out;
}

/** Contenido del push (lo lee `public/sw.js`). `tag` = id: un reintento que llega dos veces no se duplica. */
export function pushPayload(n: PendingNotification, sub: StoredSubscription, signer: ActionSigner | null): string {
  return JSON.stringify({ id: n.id, tag: n.id, title: n.title, body: n.body, url: n.url, actions: payloadActions(n, sub, signer) });
}

const codeOf = (status: number | "network") => (status === "network" ? "NETWORK" : `HTTP_${status}`);

type Attempt = { endpoint: string; status: number | "network" };

async function sendAll(deps: NotificationsDeps, n: PendingNotification, subs: StoredSubscription[], now: Date): Promise<Attempt[]> {
  const push = deps.push!;
  const opts = { ttl: pushTtlSeconds(n.expiresAt, now), urgency: n.urgent ? ("high" as const) : ("normal" as const) };
  const attempts: Attempt[] = [];
  for (const sub of subs) {
    let status: number | "network";
    try {
      status = await push.send(sub, pushPayload(n, sub, deps.actions), opts);
    } catch {
      status = "network";
    }
    attempts.push({ endpoint: sub.endpoint, status });
  }
  return attempts;
}

/** Guarda el resultado de los envíos de un aviso y dice cómo quedó. */
async function settle(tx: NotificationsTx, n: PendingNotification, attempts: Attempt[], now: Date, c: DeliveryCounts) {
  let sent = false;
  let retry: string | null = null;
  let last = "";
  for (const { endpoint, status } of attempts) {
    const outcome = pushOutcome(status);
    last = codeOf(status);
    if (outcome === "gone") {
      await tx.deleteSubscription(endpoint);
      c.gone++;
      continue;
    }
    await tx.recordPushResult(endpoint, outcome === "sent", now);
    if (outcome === "sent") sent = true;
    if (outcome === "retry") retry = last;
  }
  if (sent) return void (await tx.markSent(n.id, now), c.sent++);
  const next = retry ? nextAttempt(n.attempts, now) : null;
  if (retry && next) return void (await tx.markRetry(n.id, n.attempts + 1, next, retry), c.retried++);
  await tx.markFinal(n.id, "failed", retry ?? last);
  c.failed++;
}

async function deliverOne(deps: NotificationsDeps, n: PendingNotification, subs: StoredSubscription[], now: Date, c: DeliveryCounts) {
  if (isExpired(n.expiresAt, now)) {
    await deps.transaction((tx) => tx.markFinal(n.id, "expired", null));
    c.expired++;
    return;
  }
  if (subs.length === 0) {
    await deps.transaction((tx) => tx.markFinal(n.id, "skipped", null));
    c.skipped++;
    return;
  }
  const attempts = await sendAll(deps, n, subs, now);
  await deps.transaction((tx) => settle(tx, n, attempts, now, c));
}

/**
 * RF-18 a RF-21, RF-24: manda los avisos pendientes. Toma tandas cortas (sin tener la transacción abierta mientras
 * manda: el pool tiene una sola conexión) hasta agotar el presupuesto. Un error en un aviso no frena a los demás:
 * ese aviso se retoma cuando vence su reserva. Sin claves de push no hace nada (caso 18).
 */
export async function deliverPending(deps: NotificationsDeps, now: Date, budgetMs: number): Promise<DeliveryCounts> {
  const c: DeliveryCounts = { sent: 0, retried: 0, failed: 0, expired: 0, skipped: 0, gone: 0 };
  if (!deps.push) return c;
  const started = deps.elapsedMs();
  const leaseUntil = new Date(now.getTime() + LEASE_MS);
  while (deps.elapsedMs() - started < budgetMs) {
    const batch = await deps.transaction(async (tx) => {
      const due = await tx.takeDue(now, BATCH, leaseUntil);
      const subs = new Map<string, StoredSubscription[]>();
      for (const n of due) subs.set(n.id, await tx.subscriptionsFor(n.mailbox));
      return due.map((n) => ({ n, subs: subs.get(n.id)! }));
    });
    for (const { n, subs } of batch) {
      try {
        await deliverOne(deps, n, subs, now, c);
      } catch {
        // Queda tomado hasta que vence la reserva: el tic siguiente lo vuelve a intentar.
      }
    }
    if (batch.length < BATCH) break;
  }
  return c;
}
