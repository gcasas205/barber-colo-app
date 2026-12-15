import "server-only";
import { useNoticeAction as consumeNoticeAction, type NoticeAction, type NoticeAudience, type NotificationsDeps } from "@/modules/notifications";
import { notificationsDeps } from "./notifications";

/** Plan §4: lo que recibe el handler de una acción directa (ya verificada y marcada como usada, RF-40). */
export type ActionContext = { action: NoticeAction; userId: string; audience: NoticeAudience; appointmentId: string; now: Date };
export type ActionOutcome =
  | { done: true; title: string; body: string; url: string } // se muestra como notificación de resultado
  | { done: false; url: string }; // no cambió nada: se abre la app ahí
export type ActionHandler = (ctx: ActionContext) => Promise<ActionOutcome>;

/**
 * Plan §4 (RF-43): acciones directas de la notificación. La 006 no registra ninguna: "Cancelar turno" es "open" y
 * no pasa por acá (DA-2). La 007 suma `confirm` y `keep`; la 008, `approve`. `release` y `reject` son "open"
 * (DA-3): nunca tienen handler.
 */
export const NOTICE_ACTIONS: Partial<Record<NoticeAction, ActionHandler>> = {};

/**
 * La misma respuesta para cualquier rechazo (token inválido, usado, vencido, de otro celular o sin handler): no
 * revela cuál. Sin `url`, el service worker abre la pantalla del aviso (el turno, RF-39).
 */
export const REJECTED = { done: false } as const;
export type ActionResponse = ActionOutcome | typeof REJECTED;

const codeOf = (e: unknown) => String((e as { code?: unknown } | null)?.code ?? (e instanceof Error ? e.name : "ERROR"));

/** RF-39, RF-40: verifica el token, marca la acción usada (una vez) y corre su handler. */
export async function runNoticeAction(
  input: { token: string; endpoint: string },
  now: Date,
  deps: NotificationsDeps = notificationsDeps(),
  registry: Partial<Record<NoticeAction, ActionHandler>> = NOTICE_ACTIONS,
): Promise<ActionResponse> {
  // Alias: no es un hook de React (el nombre confunde a ESLint).
  const used = await consumeNoticeAction(deps, input.token, input.endpoint, now);
  if (!used.ok) return REJECTED;
  const handler = registry[used.value.action];
  if (!handler) return REJECTED;
  try {
    return await handler({ ...used.value, now });
  } catch (e) {
    console.warn("[avisos] falló una acción de la notificación:", codeOf(e));
    return REJECTED;
  }
}
