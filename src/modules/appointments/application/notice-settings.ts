import type { Actor } from "@/modules/identity";
import { err, ok, type Result } from "@/shared/kernel";
import { validateNoticeMinute, type NoticeSettings } from "../domain/deadlines";

/**
 * Spec 007 (RF-26, D7-20): las horas viven en la fila de ajustes de la 003. El servidor la bloquea (`lock`) como
 * en el resto de Ajustes y anota el cambio con el área "avisos".
 */
export type NoticeSettingsDeps = {
  transaction<T>(
    fn: (tx: { lock(): Promise<NoticeSettings>; save(s: NoticeSettings): Promise<void>; audit(userId: string, detail: Record<string, unknown>): Promise<void> }) => Promise<T>,
  ): Promise<T>;
};

const NOT_ALLOWED = err("NOT_ALLOWED" as const);

export async function getNoticeSettings(deps: NoticeSettingsDeps, actor: Actor): Promise<Result<NoticeSettings, "NOT_ALLOWED">> {
  if (actor.kind !== "barber") return NOT_ALLOWED;
  return ok(await deps.transaction((tx) => tx.lock()));
}

export type NoticeSettingsErrors = Partial<Record<keyof NoticeSettings, "NOTICE_MINUTE">>;

/** RF-26: hora del recordatorio del día anterior y del resumen del día, de 00:00 a 23:45 en pasos de 15 min. */
export async function saveNoticeSettings(
  deps: NoticeSettingsDeps,
  actor: Actor,
  input: { reminderMinute: number; dailySummaryMinute: number },
): Promise<Result<void, "NOT_ALLOWED" | NoticeSettingsErrors>> {
  if (actor.kind !== "barber") return NOT_ALLOWED;
  const reminder = validateNoticeMinute(input.reminderMinute);
  const summary = validateNoticeMinute(input.dailySummaryMinute);
  if (!reminder.ok || !summary.ok) {
    const errors: NoticeSettingsErrors = {};
    if (!reminder.ok) errors.reminderMinute = reminder.error;
    if (!summary.ok) errors.dailySummaryMinute = summary.error;
    return err(errors);
  }
  const to: NoticeSettings = { reminderMinute: reminder.value, dailySummaryMinute: summary.value };
  await deps.transaction(async (tx) => {
    const from = await tx.lock();
    if (from.reminderMinute === to.reminderMinute && from.dailySummaryMinute === to.dailySummaryMinute) return;
    await tx.save(to);
    await tx.audit(actor.userId, { from, to });
  });
  return ok(undefined);
}
