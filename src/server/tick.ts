import "server-only";
import { expirePendingApprovals, processDueActions, runDailyJobs, touchTick } from "@/modules/appointments";
import { deliverPending } from "@/modules/notifications";
import { appointmentsDeps } from "./appointments";
import { runBirthdayStep } from "./birthday";
import { DELIVERY_BUDGET_MS, notificationsDeps } from "./notifications";

/** Un código para el log, nunca el mensaje (puede traer datos, RNF-3). */
const codeOf = (e: unknown) => String((e as { code?: unknown } | null)?.code ?? (e instanceof Error ? e.name : "ERROR"));

/** Un paso del reloj (plan §4). Hace sus cambios en transacciones cortas y responde solo contadores. */
export type TickStep = { name: string; run: (now: Date, budgetMs: number) => Promise<Record<string, number>> };

/** RF-18 a RF-24: manda los avisos pendientes y reintenta los que fallaron. */
export const deliverPendingStep: TickStep = {
  name: "deliverPending",
  run: (now, budgetMs) => deliverPending(notificationsDeps(), now, budgetMs),
};

/** Spec 007, RF-29: la corrida de este minuto (la agenda avisa si el reloj se detuvo). */
export const touchTickStep: TickStep = {
  name: "touchTick",
  run: async (now) => (await touchTick(appointmentsDeps(), now), { ok: 1 }),
};

/** Spec 007, RF-2 a RF-16: recordatorios, pedidos de confirmación y vencimientos. */
export const processDueActionsStep: TickStep = {
  name: "processDueActions",
  run: (now) =>
    processDueActions(appointmentsDeps(), now, {
      // El id del turno y un código; nunca el mensaje (RNF-5).
      onError: (id, e) => console.warn(`[reloj] falló el turno ${id}:`, codeOf(e)),
    }),
};

/** Spec 007, RF-5, RF-24, RF-25: resumen del día y aviso de clientes sin avisos. */
export const runDailyJobsStep: TickStep = {
  name: "runDailyJobs",
  run: (now) => runDailyJobs(appointmentsDeps(), now),
};

/** Spec 008, RF-15: rechaza las reservas Por aprobar que llegaron a 1 h del inicio sin decisión. */
export const expirePendingApprovalsStep: TickStep = {
  name: "expirePendingApprovals",
  run: (now) =>
    expirePendingApprovals(appointmentsDeps(), now, {
      onError: (id, e) => console.warn(`[reloj] falló la reserva por aprobar ${id}:`, codeOf(e)),
    }),
};

/** Spec 009, RF-35: el aviso de cumpleaños (desde las 10:00 locales, una vez por día). Antes de esa hora no toca la base. */
export const birthdayNoticesStep: TickStep = {
  name: "birthdayNotices",
  run: (now) => runBirthdayStep(now),
};

/**
 * Pasos del reloj, en orden. La 007, la 008 y la 009 insertan los suyos **antes** de `deliverPendingStep`, que va
 * siempre último para mandar en el mismo minuto lo que crearon los demás (RNF-3).
 */
export const TICK_STEPS: TickStep[] = [
  touchTickStep,
  processDueActionsStep,
  runDailyJobsStep,
  expirePendingApprovalsStep,
  birthdayNoticesStep,
  deliverPendingStep,
];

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
