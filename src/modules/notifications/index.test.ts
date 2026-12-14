import { describe, expect, expectTypeOf, it } from "vitest";
import * as api from "./index";
import type { NoticeAction, NoticeData, NoticeKind, Notifier, NotifyInput, NotifyResult, Recipient } from "./index";

// Spec 006, T3: contrato fijo para la 007 y la 008 (plan §4). Si este test cambia, hay que corregir las tres specs.
describe("API pública de Avisos", () => {
  it("exporta ACTION_MODE con las acciones directas y las que abren la app (DA-2, DA-3)", () => {
    expect(api.ACTION_MODE).toEqual({ confirm: "direct", keep: "direct", approve: "direct", cancel: "open", release: "open", reject: "open" });
  });

  it("los tipos del contrato tienen la forma del plan §4", () => {
    expectTypeOf<Recipient>().toEqualTypeOf<{ to: "barber" } | { to: "customer"; customerId: string; appointmentId: string | null }>();
    expectTypeOf<NotifyResult>().toEqualTypeOf<"queued" | "duplicate" | "no_recipient">();
    expectTypeOf<Notifier["notify"]>().toEqualTypeOf<(input: NotifyInput, now: Date) => Promise<NotifyResult>>();
    expectTypeOf<NotifyInput>().toEqualTypeOf<{
      recipient: Recipient;
      kind: NoticeKind;
      data: NoticeData;
      appointmentId: string | null;
      actions?: NoticeAction[];
      url?: string;
      dedupeKey: string;
      expiresAt?: Date | null;
      urgent?: boolean;
    }>();
    expectTypeOf<NoticeAction>().toEqualTypeOf<"confirm" | "keep" | "approve" | "cancel" | "release" | "reject">();
  });

  it("los casos de uso que arma src/server", () => {
    for (const name of ["notify", "deliverPending", "subscribe", "unsubscribe", "sendTest", "getInbox", "unreadCount", "markInboxRead", "useNoticeAction", "forgetCustomer", "forgetUser", "noticesForAppointmentEvent", "isNoticeAction", "openActionUrl", "pushSetupState"]) {
      expect(typeof (api as Record<string, unknown>)[name], name).toBe("function");
    }
  });
});
