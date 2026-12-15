import "server-only";
import { deliverPending } from "@/modules/notifications";
import { DELIVERY_BUDGET_MS, notificationsDeps } from "./notifications";

/** Un paso del reloj (plan §4). Hace sus cambios en transacciones cortas y responde solo contadores. */
export type TickStep = { name: string; run: (now: Date, budgetMs: number) => Promise<Record<string, number>> };

/** RF-18 a RF-24: manda los avisos pendientes y reintenta los que fallaron. */
export const deliverPendingStep: TickStep = {
  name: "deliverPending",
  run: (now, budgetMs) => deliverPending(notificationsDeps(), now, budgetMs),
};

/**
 * Pasos del reloj, en orden. La 007 y la 008 insertan los suyos **antes** de `deliverPendingStep`, que va
 * siempre último para mandar en el mismo minuto lo que crearon los demás (RNF-3).
 */
export const TICK_STEPS: TickStep[] = [deliverPendingStep];

/** Un código para el log, nunca el mensaje (puede traer datos, RNF-3). */
const codeOf = (e: unknown) => String((e as { code?: unknown } | null)?.code ?? (e instanceof Error ? e.name : "ERROR"));

/**
 * RF-46: corre los pasos uno por uno, cada uno en su `try` (uno que falla no frena a los siguientes, caso 22),
 * con el presupuesto total que queda. Lo que no entra queda para el minuto siguiente.
 */
export async function runTick(
  now: Date,
  steps: readonly TickStep[] = TICK_STEPS,
  budgetMs: number = DELIVERY_BUDGET_MS,
  elapsedMs: () => number = () => performance.now(),
): Promise<Record<string, Record<string, number>>> {
  const started = elapsedMs();
  const out: Record<string, Record<string, number>> = {};
  for (const step of steps) {
    const left = Math.max(0, budgetMs - (elapsedMs() - started));
    try {
      out[step.name] = await step.run(now, left);
    } catch (e) {
      console.warn(`[reloj] falló el paso ${step.name}:`, codeOf(e));
      out[step.name] = { error: 1 };
    }
  }
  return out;
}
