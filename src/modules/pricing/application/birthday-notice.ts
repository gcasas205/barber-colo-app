import { instantAt, type LocalDate } from "@/shared/kernel";
import { monthStartOf, type BenefitRule, type VisitSummary } from "../domain/benefits";
import { birthdayOccurrence, birthdayPairsInWindow, birthdayWindow, birthdayYear, type MonthDay } from "../domain/birthday";
import type { VisitKey } from "./loyalty-ports";

/**
 * Aviso de cumpleaños (spec 009, T8; RF-35 a RF-37, RNF-5). El paso del reloj (`src/server/birthday.ts`) calcula el día con
 * `dailyJobDay(now, BIRTHDAY_NOTICE_MINUTE)` de Turnos y se lo pasa a `runBirthdayNotices`: acá no se repite esa lógica.
 */

/** Una persona con cuenta (titular o a cargo) con el cumpleaños cargado. Misma forma que el candidato de Clientes. */
export type BirthdayCandidate = { customerId: string; fullName: string; birthday: MonthDay };

/**
 * El pedido de aviso, con la forma que acepta `notify` de Avisos (Precios no importa a Avisos). Sin turno (`appointmentId: null`).
 * `windowEnd` es el último día de la ventana, inclusive; `expiresAt`, las 00:00 del día siguiente (hora local).
 */
export type BirthdayNotice = {
  kind: "birthday_week";
  recipient: { to: "customer"; customerId: string; appointmentId: null };
  appointmentId: null;
  data: { personName: string; percent: number; windowEnd: LocalDate };
  url: string;
  dedupeKey: string;
  expiresAt: Date;
};

/** Lo que el aviso usa dentro de UNA transacción; cada método es una consulta (o una escritura) y las arma `src/server/birthday.ts`. */
export interface BirthdayNoticeTx {
  /** `true` solo la primera vez para ese día (`claimRun("birthday_week", day)` de Turnos). */
  claimRun(day: LocalDate): Promise<boolean>;
  activeRules(): Promise<BenefitRule[]>;
  /** UNA consulta: las personas con cuenta y cumpleaños cargado cuyo (día, mes) está en `pairs`. */
  candidates(pairs: MonthDay[]): Promise<BirthdayCandidate[]>;
  /** UNA consulta para todos (S-15, RF-36): quiénes están bloqueados, por sí o por su titular. */
  blockedAmong(customerIds: string[]): Promise<Set<string>>;
  /** UNA consulta, alineada con `keys`: de ahí salen los años de cumpleaños que ya se usaron. */
  visitSummaries(keys: VisitKey[], currentMonthStart: Date): Promise<VisitSummary[]>;
  notify(input: BirthdayNotice, now: Date): Promise<"queued" | "duplicate" | "no_recipient">;
}

export type BirthdayNoticeDeps = { transaction<T>(fn: (tx: BirthdayNoticeTx) => Promise<T>): Promise<T> };

/**
 * RF-35 a RF-37: avisa a las personas con cuenta cuya ventana de cumpleaños contiene `day`, una sola vez por día.
 * No avisa sin regla de cumpleaños activa, a una persona bloqueada (propia o de su titular), ni a quien ya usó el descuento de
 * ese cumpleaños; la clave `birthday:<cliente>:<año>` frena un segundo aviso del mismo cumpleaños aunque el reloj corra otro día.
 * Todo en una transacción: reclamo, reglas, candidatos, bloqueos y visitas son una consulta cada uno, sin importar cuántas
 * personas haya (el pool tiene una sola conexión). Devuelve cuántos avisos nuevos se crearon.
 */
export async function runBirthdayNotices(deps: BirthdayNoticeDeps, run: { day: LocalDate; now: Date }): Promise<{ sent: number }> {
  const { day, now } = run;
  return deps.transaction(async (tx) => {
    if (!(await tx.claimRun(day))) return { sent: 0 };
    const rule = (await tx.activeRules()).find((r) => r.kind === "birthday");
    if (!rule || rule.windowDays === null) return { sent: 0 };
    const windowDays = rule.windowDays;

    const candidates = await tx.candidates(birthdayPairsInWindow(day, windowDays));
    if (candidates.length === 0) return { sent: 0 };
    const blocked = await tx.blockedAmong(candidates.map((c) => c.customerId));
    const open = candidates.filter((c) => !blocked.has(c.customerId));
    if (open.length === 0) return { sent: 0 };

    // Solo importan los años de cumpleaños ya usados: la llave sirve para pedir el resumen de cada persona (el mes de hoy, sin reloj de la máquina).
    const monthStart = instantAt(monthStartOf(day), 0);
    const summaries = await tx.visitSummaries(
      open.map((c) => ({ customerId: c.customerId, start: now, monthStart })),
      monthStart,
    );

    let sent = 0;
    for (const [i, c] of open.entries()) {
      const occurrence = birthdayOccurrence(c.birthday, day, windowDays);
      if (occurrence === null) continue;
      const year = birthdayYear(occurrence);
      const summary = summaries[i];
      if (summary === undefined) throw new Error("visitSummaries devolvió menos resúmenes que llaves");
      if (summary.birthdayYearsUsed.includes(year)) continue;
      const { to, expiresAt } = birthdayWindow(occurrence, windowDays);
      const result = await tx.notify(
        {
          kind: "birthday_week",
          recipient: { to: "customer", customerId: c.customerId, appointmentId: null },
          appointmentId: null,
          data: { personName: c.fullName, percent: rule.percent, windowEnd: to },
          url: "/reservar",
          dedupeKey: `birthday:${c.customerId}:${year}`,
          expiresAt,
        },
        now,
      );
      if (result === "queued") sent += 1;
    }
    return { sent };
  });
}
