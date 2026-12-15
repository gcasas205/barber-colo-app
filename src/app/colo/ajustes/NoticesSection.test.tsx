import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({ saveNoticeAction: vi.fn() }));
const { NoticesSection, NOTICE_HOURS } = await import("./NoticesSection");

// Spec 007, T7: Ajustes → Avisos (RF-26).
describe("sección Avisos", () => {
  it("dos selectores de hora con las horas guardadas y la barra de guardar", () => {
    const html = renderToStaticMarkup(<NoticesSection reminderMinute={1200} dailySummaryMinute={480} />);
    expect(html).toContain("Recordatorio del día anterior");
    expect(html).toContain("Resumen del día");
    expect(html).toMatch(/<option value="1200" selected="">20:00<\/option>/);
    expect(html).toMatch(/<option value="480" selected="">08:00<\/option>/);
    expect(html).toContain("Guardar avisos");
  });

  it("las opciones van de 00:00 a 23:45 de a 15 minutos", () => {
    expect(NOTICE_HOURS).toHaveLength(96);
    expect(NOTICE_HOURS[0]).toEqual({ value: 0, label: "00:00" });
    expect(NOTICE_HOURS.at(-1)).toEqual({ value: 1425, label: "23:45" });
  });
});
