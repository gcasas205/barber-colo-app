import { describe, expect, it } from "vitest";
import { ACTION_LABEL, ACTION_MODE, appointmentUrl, isNoticeAction, openActionUrl, type NoticeAction } from "./notice";

const ID = "3f0c1d2e-0000-4000-8000-000000000001";
const at = (hhmm: string, day: string) => new Date(`${day}T${hhmm}:00-03:00`);

describe("ACTION_MODE (DA-2, DA-3, RF-43)", () => {
  it("lo que cancela o libera un horario abre la app; el resto es directo", () => {
    expect(ACTION_MODE).toEqual({
      confirm: "direct",
      keep: "direct",
      approve: "direct",
      cancel: "open",
      release: "open",
      reject: "open",
    });
  });

  it("cada acción tiene su texto de botón", () => {
    expect(ACTION_LABEL).toEqual({
      cancel: "Cancelar turno",
      confirm: "Confirmar",
      keep: "Mantener",
      release: "Liberar",
      approve: "Aprobar",
      reject: "Rechazar",
    });
  });

  it("isNoticeAction reconoce solo las acciones conocidas", () => {
    for (const a of Object.keys(ACTION_MODE)) expect(isNoticeAction(a)).toBe(true);
    expect(isNoticeAction("delete")).toBe(false);
    expect(isNoticeAction("toString")).toBe(false);
    expect(isNoticeAction("")).toBe(false);
  });
});

describe("appointmentUrl", () => {
  it("el cliente va a Inicio; Colo, a la agenda del día local del turno", () => {
    expect(appointmentUrl("customer", at("16:00", "2026-12-17"))).toBe("/turnos");
    expect(appointmentUrl("barber", at("16:00", "2026-12-17"))).toBe("/colo?dia=2026-12-17");
  });

  it("un turno a las 23:30 o a las 00:00 se ubica en su día de Buenos Aires, no en UTC", () => {
    expect(appointmentUrl("barber", at("23:30", "2026-12-17"))).toBe("/colo?dia=2026-12-17");
    expect(appointmentUrl("barber", at("00:00", "2026-12-18"))).toBe("/colo?dia=2026-12-18");
  });
});

describe("openActionUrl (RF-38, casos 8 a 10)", () => {
  const start = at("23:30", "2026-12-17");

  it("las tres acciones que abren la app llevan a su pantalla, sin token", () => {
    expect(openActionUrl("cancel", ID, "customer", start)).toBe(`/turnos?cancelar=${ID}`);
    expect(openActionUrl("release", ID, "barber", start)).toBe(`/colo?dia=2026-12-17&liberar=${ID}`);
    expect(openActionUrl("reject", ID, "barber", start)).toBe(`/colo?dia=2026-12-17&rechazar=${ID}`);
    for (const a of ["cancel", "release", "reject"] as NoticeAction[]) {
      expect(openActionUrl(a, ID, "barber", start)).not.toMatch(/token/);
    }
  });

  it("una acción directa que ya no vale abre el turno según quién la toca (RF-39)", () => {
    expect(openActionUrl("confirm", ID, "customer", start)).toBe("/turnos");
    expect(openActionUrl("keep", ID, "barber", start)).toBe("/colo?dia=2026-12-17");
    expect(openActionUrl("approve", ID, "barber", start)).toBe("/colo?dia=2026-12-17");
  });

  it("codifica el id para que no rompa la dirección", () => {
    expect(openActionUrl("cancel", "a&b=c", "customer", start)).toBe("/turnos?cancelar=a%26b%3Dc");
  });
});
