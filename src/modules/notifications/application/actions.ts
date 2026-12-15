import { err, ok, type Result } from "@/shared/kernel";
import { ACTION_MODE, isNoticeAction, type NoticeAction, type NoticeAudience } from "../domain/notice";
import type { Mailbox, NotificationsDeps } from "./ports";

export type UsedAction = { action: NoticeAction; appointmentId: string; userId: string; audience: NoticeAudience };

const INVALID = err("INVALID" as const);

/**
 * RF-38 a RF-40: una acción directa tocada en la notificación. Vale una sola vez, solo para el usuario del token
 * desde un celular suyo y hasta el vencimiento. Las acciones que abren la app ("Cancelar turno", DA-2) no pasan
 * por acá. Responde lo mismo para cualquier motivo de rechazo (no revela cuál).
 */
export async function useNoticeAction(deps: NotificationsDeps, token: string, endpoint: string, now: Date): Promise<Result<UsedAction, "INVALID">> {
  const claims = deps.actions?.verify(token, now) ?? null;
  if (!claims || !isNoticeAction(claims.a) || ACTION_MODE[claims.a] !== "direct") return INVALID;
  const action = claims.a;
  return deps.transaction(async (tx) => {
    const owner = await tx.subscriptionOwner(endpoint);
    if (!owner || owner.userId !== claims.u) return INVALID;
    const mailbox: Mailbox = owner.audience === "barber" ? { audience: "barber" } : { audience: "customer", userId: owner.userId };
    const used = await tx.useAction(claims.n, action, mailbox, now);
    if (!used) return INVALID;
    return ok({ action, appointmentId: used.appointmentId, userId: owner.userId, audience: owner.audience });
  });
}
