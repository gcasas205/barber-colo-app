import type { Actor } from "@/modules/identity";
import { ok, type Result } from "@/shared/kernel";
import { isExpired } from "../domain/delivery";
import type { NoticeAction, NoticeData, NoticeKind, NotifyInput } from "../domain/notice";
import { renderNotice } from "../domain/render";
import { mailboxOf, NOT_ALLOWED } from "./mailbox";
import type { Mailbox, NotificationsDeps, NotificationsTx, NotifyResult, RecipientDirectory } from "./ports";

const MAX_ACTIONS = 2;
const MINUTE_MS = 60_000;

/** Pantalla por defecto de cada bandeja. */
const defaultUrl = (m: Mailbox) => (m.audience === "barber" ? "/colo" : "/turnos");
const keySuffix = (m: Mailbox) => (m.audience === "barber" ? "barber" : m.userId);

type Draft = {
  kind: NoticeKind;
  data: NoticeData;
  customerId: string | null;
  appointmentId: string | null;
  actions: NoticeAction[];
  url: string | undefined;
  dedupeKey: string;
  expiresAt: Date | null;
  urgent: boolean;
};

/** Una fila por bandeja, con su texto y su estado de push (RF-13, RF-21, RF-23). */
async function store(tx: NotificationsTx, mailbox: Mailbox, d: Draft, now: Date): Promise<"inserted" | "duplicate"> {
  const { title, body } = renderNotice(d.kind, mailbox.audience, d.data, now);
  const expired = isExpired(d.expiresAt, now);
  const pending = !expired && (await tx.hasSubscriptions(mailbox));
  return tx.insert({
    mailbox,
    customerId: d.customerId,
    appointmentId: d.appointmentId,
    kind: d.kind,
    title,
    body,
    url: d.url ?? defaultUrl(mailbox),
    actions: d.actions,
    dedupeKey: `${d.dedupeKey}:${keySuffix(mailbox)}`,
    urgent: d.urgent,
    createdAt: now,
    expiresAt: d.expiresAt,
    pushStatus: expired ? "expired" : pending ? "pending" : "skipped",
    nextAttemptAt: pending ? now : null,
  });
}

/**
 * RF-42: el único punto para crear avisos. Resuelve a quién le llega (titular, invitado del turno, Colo o nadie),
 * arma el texto y lo guarda en la bandeja dentro de la transacción del que llama. El push sale después
 * (`deliverPending`). Lanza si el pedido está mal armado (más de 2 acciones, falta un dato del texto): quien llama
 * desde un cambio de turno lo envuelve en `guarded()` (RF-22).
 */
export async function notify(tx: NotificationsTx, directory: RecipientDirectory, input: NotifyInput, now: Date): Promise<NotifyResult> {
  const actions = input.actions ?? [];
  if (actions.length > MAX_ACTIONS) throw new Error(`Aviso ${input.kind} con más de ${MAX_ACTIONS} acciones`);
  const to = await directory.resolve(input.recipient);
  if (to === null) return "no_recipient";
  const base = {
    kind: input.kind,
    appointmentId: input.appointmentId,
    actions,
    url: input.url,
    dedupeKey: input.dedupeKey,
    expiresAt: input.expiresAt ?? null,
    urgent: input.urgent ?? false,
  };
  if (to.audience === "barber") {
    const r = await store(tx, { audience: "barber" }, { ...base, data: input.data, customerId: null }, now);
    return r === "inserted" ? "queued" : "duplicate";
  }
  if (to.userIds.length === 0) return "no_recipient";
  const draft = { ...base, data: { ...input.data, forName: to.forName }, customerId: to.customerId };
  let queued = false;
  for (const userId of to.userIds) {
    if ((await store(tx, { audience: "customer", userId }, draft, now)) === "inserted") queued = true;
  }
  return queued ? "queued" : "duplicate";
}

/** RF-9: "Probar aviso". A la bandeja propia y a sus celulares; uno por minuto para no martillar. */
export async function sendTest(deps: NotificationsDeps, actor: Actor, now: Date): Promise<Result<"queued" | "duplicate", "NOT_ALLOWED">> {
  const who = mailboxOf(actor);
  if (!who) return NOT_ALLOWED;
  const minute = Math.floor(now.getTime() / MINUTE_MS);
  const draft: Draft = {
    kind: "test",
    data: {},
    customerId: null,
    appointmentId: null,
    actions: [],
    url: who.mailbox.audience === "barber" ? "/colo" : "/perfil",
    dedupeKey: `test:${who.userId}:${minute}`,
    expiresAt: null,
    urgent: false,
  };
  const r = await deps.transaction((tx) => store(tx, who.mailbox, draft, now));
  return ok(r === "inserted" ? "queued" : "duplicate");
}

/** RF-44: al anonimizar un cliente o quitar una persona a cargo, en la misma transacción. */
export const forgetCustomer = (tx: NotificationsTx, customerId: string) => tx.forgetCustomer(customerId);
/** RF-44: al borrar una sesión o una cuenta, en la misma transacción. */
export const forgetUser = (tx: NotificationsTx, userId: string) => tx.forgetUser(userId);
