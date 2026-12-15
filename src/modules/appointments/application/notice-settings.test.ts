import { describe, expect, it } from "vitest";
import type { NoticeSettings } from "../domain/deadlines";
import { colo, lucas } from "./memory-deps";
import { getNoticeSettings, saveNoticeSettings, type NoticeSettingsDeps } from "./notice-settings";

// Spec 007, T7: horas de los avisos en Ajustes (RF-26, D7-20).
function deps() {
  const state = { settings: { reminderMinute: 1200, dailySummaryMinute: 480 } as NoticeSettings, locked: 0, audit: [] as { userId: string; detail: unknown }[] };
  const d: NoticeSettingsDeps = {
    transaction: (fn) =>
      fn({
        lock: async () => (state.locked++, { ...state.settings }),
        save: async (s) => void (state.settings = s),
        audit: async (userId, detail) => void state.audit.push({ userId, detail }),
      }),
  };
  return { state, d };
}

describe("horas de los avisos (RF-26)", () => {
  it("Colo las lee y las guarda con la fila bloqueada y auditoría 'avisos'", async () => {
    const { state, d } = deps();
    expect(await getNoticeSettings(d, colo)).toEqual({ ok: true, value: { reminderMinute: 1200, dailySummaryMinute: 480 } });
    expect(await saveNoticeSettings(d, colo, { reminderMinute: 1080, dailySummaryMinute: 465 })).toEqual({ ok: true, value: undefined });
    expect(state.settings).toEqual({ reminderMinute: 1080, dailySummaryMinute: 465 });
    expect(state.audit).toEqual([{ userId: "colo", detail: { from: { reminderMinute: 1200, dailySummaryMinute: 480 }, to: { reminderMinute: 1080, dailySummaryMinute: 465 } } }]);
  });

  it("sin cambios no audita", async () => {
    const { state, d } = deps();
    await saveNoticeSettings(d, colo, { reminderMinute: 1200, dailySummaryMinute: 480 });
    expect(state.audit).toEqual([]);
  });

  it("valida cada hora (00:00 a 23:45, de a 15 min) y dice cuál está mal", async () => {
    const { state, d } = deps();
    expect(await saveNoticeSettings(d, colo, { reminderMinute: 1440, dailySummaryMinute: 7 })).toEqual({ ok: false, error: { reminderMinute: "NOTICE_MINUTE", dailySummaryMinute: "NOTICE_MINUTE" } });
    expect(await saveNoticeSettings(d, colo, { reminderMinute: 0, dailySummaryMinute: 1425 })).toMatchObject({ ok: true });
    expect(state.settings).toEqual({ reminderMinute: 0, dailySummaryMinute: 1425 });
  });

  it("solo Colo", async () => {
    const { state, d } = deps();
    expect(await getNoticeSettings(d, lucas)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await saveNoticeSettings(d, lucas, { reminderMinute: 1080, dailySummaryMinute: 480 })).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(state.locked).toBe(0);
  });
});
