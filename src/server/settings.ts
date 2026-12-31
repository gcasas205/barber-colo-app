import "server-only";
import type { NoticeSettingsDeps } from "@/modules/appointments";
import type { BenefitsAdminDeps, ServiceAdminDeps } from "@/modules/pricing";
import { createAppointmentsStore } from "@/modules/appointments/infrastructure/appointments-store";
import { createBenefitRulesStore } from "@/modules/pricing/infrastructure/benefit-rules-store";
import { createServiceAdmin } from "@/modules/pricing/infrastructure/service-admin";
import type { ScheduleAdminDeps, SettingsArea } from "@/modules/schedule";
import { createScheduleAdmin } from "@/modules/schedule/infrastructure/schedule-admin";
import { database, type Database } from "@/shared/db/client";

/** RF-27: una tabla de auditoría para los dos módulos. */
function settingsAudit(db: Database) {
  return {
    async record(change: { area: SettingsArea; userId: string; detail: Record<string, unknown> }) {
      await db
        .insertInto("app.settings_changes")
        .values({ area: change.area, changed_by: change.userId, detail: JSON.stringify(change.detail) })
        .execute();
    },
  };
}

/**
 * Cada caso de uso de Ajustes corre en una transacción que empieza bloqueando la fila de ajustes
 * (clarificación 6): dos cambios a la vez (paso y servicios, dos pestañas) se ordenan y cada uno valida
 * con los valores del momento.
 */
export function scheduleAdminDeps(db: Database = database()): ScheduleAdminDeps {
  return {
    transaction: (fn) =>
      db.transaction().execute((tx) => {
        const services = createServiceAdmin(tx);
        return fn({
          admin: createScheduleAdmin(tx),
          audit: settingsAudit(tx),
          activeServices: async () =>
            (await services.listAll()).filter((s) => s.active).map((s) => ({ name: s.name, durationMinutes: s.durationMinutes })),
          upcomingAppointments: (now) => createAppointmentsStore(tx).upcomingActive(now),
        });
      }),
  };
}

export function serviceAdminDeps(db: Database = database()): ServiceAdminDeps {
  return {
    transaction: (fn) =>
      db.transaction().execute((tx) => {
        const schedule = createScheduleAdmin(tx);
        return fn({
          admin: createServiceAdmin(tx),
          audit: settingsAudit(tx),
          currentStep: async () => (await schedule.lockSettings()).config.stepMinutes,
        });
      }),
  };
}

/**
 * Spec 007 (RF-26, D7-20): horas de los avisos en la misma fila de ajustes, con el mismo bloqueo y la misma
 * auditoría (área "avisos") que el resto de Ajustes.
 */
export function noticeSettingsDeps(db: Database = database()): NoticeSettingsDeps {
  return {
    transaction: (fn) =>
      db.transaction().execute((tx) =>
        fn({
          lock: async () => {
            const r = await tx
              .selectFrom("app.schedule_settings")
              .select(["reminder_minute", "daily_summary_minute"])
              .where("id", "=", 1)
              .forUpdate()
              .executeTakeFirstOrThrow();
            return { reminderMinute: r.reminder_minute, dailySummaryMinute: r.daily_summary_minute };
          },
          save: async (s) => {
            await tx
              .updateTable("app.schedule_settings")
              .set({ reminder_minute: s.reminderMinute, daily_summary_minute: s.dailySummaryMinute, updated_at: new Date() })
              .where("id", "=", 1)
              .execute();
          },
          audit: async (userId, detail) => {
            await tx.insertInto("app.settings_changes").values({ area: "avisos", changed_by: userId, detail: JSON.stringify(detail) }).execute();
          },
        }),
      ),
  };
}

/**
 * Spec 009 (RF-2 a RF-6): beneficios de Ajustes. Leer (`read`) es una sola sentencia sobre la base directa, sin transacción
 * ni `for update`: abrir Ajustes no puede frenar reservas ni marcas, que toman esa fila en modo compartido. Escribir sí
 * empieza bloqueando la fila de ajustes (como el resto de Ajustes), así dos guardados a la vez se ordenan y cada uno valida con
 * la suma del momento. La auditoría (área "beneficios") se inserta directo, como `noticeSettingsDeps`.
 */
export function benefitsAdminDeps(db: Database = database()): BenefitsAdminDeps {
  return {
    read: (fn) => fn(createBenefitRulesStore(db)),
    transaction: (fn) =>
      db.transaction().execute(async (tx) => {
        await tx.selectFrom("app.schedule_settings").select("id").where("id", "=", 1).forUpdate().executeTakeFirstOrThrow();
        return fn({
          rules: createBenefitRulesStore(tx),
          audit: {
            record: async (change) => {
              await tx
                .insertInto("app.settings_changes")
                .values({ area: change.area, changed_by: change.userId, detail: JSON.stringify(change.detail) })
                .execute();
            },
          },
        });
      }),
  };
}
