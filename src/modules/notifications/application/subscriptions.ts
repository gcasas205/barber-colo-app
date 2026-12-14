import type { Actor } from "@/modules/identity";
import { err, ok, type Result } from "@/shared/kernel";
import { mailboxOf, NOT_ALLOWED } from "./mailbox";
import type { BrowserSubscription, NotificationsDeps } from "./ports";

/** Los mismos límites que la base (`app.push_subscriptions`). */
const LIMITS = { endpoint: 1000, p256dh: 200, auth: 100 } as const;
const within = (s: string, max: number) => s.length > 0 && s.length <= max;

function valid(s: BrowserSubscription): boolean {
  return s.endpoint.startsWith("https://") && within(s.endpoint, LIMITS.endpoint) && within(s.keys.p256dh, LIMITS.p256dh) && within(s.keys.auth, LIMITS.auth);
}

/**
 * RF-6, RF-12: guarda la suscripción de este navegador para la sesión. La audiencia sale de la sesión verificada,
 * nunca del navegador. Si el navegador ya estaba suscripto con otra sesión, queda solo en esta.
 */
export async function subscribe(
  deps: NotificationsDeps,
  actor: Actor,
  sub: BrowserSubscription,
  now: Date,
): Promise<Result<void, "NOT_ALLOWED" | "OFF" | "INVALID">> {
  const who = mailboxOf(actor);
  if (!who) return NOT_ALLOWED;
  if (!deps.push) return err("OFF");
  if (!valid(sub)) return err("INVALID");
  await deps.transaction((tx) =>
    tx.upsertSubscription({
      userId: who.userId,
      audience: who.mailbox.audience,
      endpoint: sub.endpoint,
      p256dh: sub.keys.p256dh,
      authSecret: sub.keys.auth,
      at: now,
    }),
  );
  return ok(undefined);
}

/** RF-10, RF-11: "Desactivar" o cerrar sesión. Solo borra la suscripción si es de esta sesión. */
export async function unsubscribe(deps: NotificationsDeps, actor: Actor, endpoint: string): Promise<Result<void, "NOT_ALLOWED">> {
  const who = mailboxOf(actor);
  if (!who) return NOT_ALLOWED;
  await deps.transaction((tx) => tx.removeSubscription(who.userId, endpoint));
  return ok(undefined);
}
