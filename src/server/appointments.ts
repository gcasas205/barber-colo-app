import "server-only";
import type { AppointmentEvent, AppointmentsDeps, AppointmentsTx } from "@/modules/appointments";
import type { Notifier } from "@/modules/notifications";
import { consecutiveNoShows, eligibility } from "@/modules/conduct";
import { createAppointmentsStore } from "@/modules/appointments/infrastructure/appointments-store";
import { createConductStore } from "@/modules/conduct/infrastructure/conduct-store";
import { settleAttendance } from "@/modules/pricing";
import { createServiceAdmin } from "@/modules/pricing/infrastructure/service-admin";
import { createBlockOccupations, createScheduleRepository } from "@/modules/schedule/infrastructure/schedule-repository";
import { database, type Database } from "@/shared/db/client";
import { guarded } from "@/shared/db/guarded";
import { sql } from "kysely";
import { loyaltyDataFor } from "./loyalty";
import { deliverSoon, noticesForEvent, notifierFor, reachableAppointments } from "./notifications";

/** Eventos que avisan por `noticesForAppointmentEvent` de la 006. */
const EVENT_NOTICES = new Set<AppointmentEvent["kind"]>(["booked", "cancelled", "rescheduled"]);
/** Un código para el log, nunca el mensaje (RNF-5). */
const codeOf = (e: unknown) => String((e as { code?: unknown } | null)?.code ?? (e instanceof Error ? e.name : "ERROR"));

/**
 * Turnos (spec 004). Cada caso de uso corre en una transacción; Agenda y Precios se leen con la misma
 * transacción para que el servidor recalcule los horarios libres con los datos del momento (RF-9).
 * Spec 006: cada evento de turno crea sus avisos en la misma transacción (Turnos no conoce a Avisos) y, después
 * del commit, se mandan. `notifier` solo cambia en los tests.
 */
export function appointmentsDeps(db: Database = database(), opts: { notifier?: (tx: Database) => Notifier } = {}): AppointmentsDeps {
  const notifierOf = opts.notifier ?? notifierFor;
  /** Las operaciones de Turnos sobre una conexión: la de una transacción o, para una sola lectura, la base directa. */
  const compose = (tx: Database, flags: { queued: boolean }): AppointmentsTx => {
    const store = createAppointmentsStore(tx);
    const schedule = createScheduleRepository(tx);
    const blocks = createBlockOccupations(tx);
    const services = createServiceAdmin(tx);
    const notifier = notifierOf(tx);
    const conduct = createConductStore(tx);
    return {
      ...store,
      addEvent: async (e) => {
        const eventId = await store.addEvent(e);
        // Los eventos de la 007 avisan con `notify` explícito (plan §1.1): no hace falta buscar el turno.
        if (EVENT_NOTICES.has(e.kind) && (await noticesForEvent(tx, notifier, eventId, e))) flags.queued = true;
      },
      // Spec 007: "Recibe avisos" de la 006 (D7-21), con la misma transacción.
      reachable: (ids) => reachableAppointments(ids, tx),
      // Spec 007: avisos en la misma transacción; si fallan, vuelve al savepoint y el cambio sigue (RNF-3).
      notify: async (input, now) => {
        const r = await guarded(tx, () => notifier.notify(input, now), (err) => {
          console.warn("[avisos] no se pudo crear el aviso:", codeOf(err));
          return "no_recipient" as const;
        });
        if (r === "queued") flags.queued = true;
        return r;
      },
      // Clarificación 4: compartido entre reservas, exclusivo contra Ajustes (que usa `for update`).
      lockScheduleShared: async () => {
        await sql`select 1 from app.schedule_settings where id = 1 for share`.execute(tx);
      },
      slotContext: async (range, exclude) => {
        const [settings, ranges, blocked, taken] = await Promise.all([
          schedule.settings(),
          schedule.weeklyRanges(),
          blocks.occupations(range),
          store.activeIntervals(range, exclude),
        ]);
        return { ranges, config: settings.config, occupations: [...blocked, ...taken] };
      },
      // Spec 009 (RF-11 a RF-19, RF-33): la liquidación con Precios, dentro de esta misma transacción (una sola conexión: no se
      // abre otra). Precios devuelve `baseCents`/`finalCents`; Turnos los llama `basePriceCents`/`finalPriceCents`.
      settle: async (q) => {
        const { baseCents, finalCents, ...rest } = await settleAttendance(loyaltyDataFor(tx), q);
        return { ...rest, basePriceCents: baseCents, finalPriceCents: finalCents };
      },
      // Spec 008: Conducta decide con el bloqueo (suyo o del titular) y las marcas que le pasa Turnos.
      eligibilityOf: async (customerId) => {
        const state = await conduct.blockState(customerId);
        const n = consecutiveNoShows(await store.marksOf(customerId));
        return { eligibility: eligibility({ ...state, consecutiveNoShows: n }), consecutiveNoShows: n };
      },
      service: async (id) => {
        const s = (await services.listAll()).find((x) => x.id === id);
        return s ? { id: s.id, name: s.name, durationMinutes: s.durationMinutes, priceCents: s.priceCents, active: s.active, countsForBenefits: s.countsForBenefits } : null;
      },
    };
  };
  return {
    transaction: async (fn) => {
      const flags = { queued: false };
      const out = await db.transaction().execute((tx) => fn(compose(tx, flags)));
      if (flags.queued) deliverSoon();
      return out;
    },
    // Una sola lectura, sin transacción (dos idas y vueltas menos). No es para escribir: los avisos y los bloqueos
    // necesitan la transacción.
    read: (fn) => fn(compose(db, { queued: false })),
  };
}

/** Lapsos ocupados por turnos activos, para la foto de la agenda (sin quién: S-7). */
export function appointmentOccupations(db: Database = database()) {
  const store = createAppointmentsStore(db);
  return (range: { start: Date; end: Date }) => store.activeIntervals(range, null);
}
