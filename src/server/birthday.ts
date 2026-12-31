import "server-only";
import { dailyJobDay } from "@/modules/appointments";
import { createAppointmentsStore } from "@/modules/appointments/infrastructure/appointments-store";
import { eligibility } from "@/modules/conduct";
import { createConductStore } from "@/modules/conduct/infrastructure/conduct-store";
import { createCustomersTx } from "@/modules/customers/infrastructure/customers-store";
import type { Notifier } from "@/modules/notifications";
import { BIRTHDAY_NOTICE_MINUTE, runBirthdayNotices, type BirthdayNoticeDeps } from "@/modules/pricing";
import { createBenefitRulesStore } from "@/modules/pricing/infrastructure/benefit-rules-store";
import { database, type Database } from "@/shared/db/client";
import { guarded } from "@/shared/db/guarded";
import { notifierFor } from "./notifications";

/** Un código para el log, nunca el mensaje (puede traer el nombre y la fecha de una persona, RNF-7). */
const codeOf = (e: unknown) => String((e as { code?: unknown } | null)?.code ?? (e instanceof Error ? e.name : "ERROR"));

/**
 * Spec 009, plan §4.4: arma el aviso de cumpleaños con el store de cada módulo, todos sobre la MISMA transacción (el pool
 * tiene una sola conexión: nunca abrir otra adentro). El reclamo del día es `claimRun` de Turnos (se usa el store solo por
 * esa operación). Quien está bloqueado se decide con la misma `eligibility` de Conducta que usan las reservas, pero con UNA
 * consulta para todos (`blockStates`). Un aviso que falla vuelve a su savepoint: el resto sigue y la transacción se confirma.
 * `notifier` solo cambia en los tests.
 */
export function birthdayDeps(db: Database = database(), opts: { notifier?: (tx: Database) => Notifier } = {}): BirthdayNoticeDeps {
  const notifierOf = opts.notifier ?? notifierFor;
  return {
    transaction: (fn) =>
      db.transaction().execute((tx) => {
        const rules = createBenefitRulesStore(tx);
        const appointments = createAppointmentsStore(tx);
        const customers = createCustomersTx(tx);
        const conduct = createConductStore(tx);
        const notifier = notifierOf(tx);
        return fn({
          claimRun: (day) => appointments.claimRun("birthday_week", day),
          activeRules: () => rules.listActive(),
          candidates: (pairs) => customers.birthdayCandidates(pairs),
          blockedAmong: async (ids) => {
            const states = await conduct.blockStates(ids);
            // Las faltas seguidas no importan acá: solo si está bloqueada (RF-36).
            return new Set(ids.filter((id) => eligibility({ ...states.get(id)!, consecutiveNoShows: 0 }) === "blocked"));
          },
          visitSummaries: (keys, currentMonthStart) => appointments.visitSummaries(keys, currentMonthStart),
          notify: (input, now) =>
            guarded(
              tx,
              () => notifier.notify(input, now),
              (err) => {
                console.warn("[avisos] no se pudo crear el aviso de cumpleaños:", codeOf(err));
                return "no_recipient" as const;
              },
            ),
        });
      }),
  };
}

/**
 * RF-35: el paso del reloj. El día sale de `dailyJobDay(now, BIRTHDAY_NOTICE_MINUTE)` de Turnos (hoy, si ya pasaron las 10:00
 * locales; nunca el día anterior): antes de esa hora devuelve sin armar las dependencias, o sea sin tocar la base. Después, la
 * única sentencia de cada minuto es el reclamo del día (las demás corren una sola vez por día).
 */
export async function runBirthdayStep(now: Date, deps: () => BirthdayNoticeDeps = birthdayDeps): Promise<{ sent: number }> {
  const day = dailyJobDay(now, BIRTHDAY_NOTICE_MINUTE);
  if (day === null) return { sent: 0 };
  return runBirthdayNotices(deps(), { day, now });
}
