import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { localDate } from "@/shared/kernel";
import type { AgendaData } from "./AgendaScreen";

vi.mock("./agenda-actions", () => ({ loadAgendaDayAction: vi.fn(), markAgendaSeenAction: vi.fn(), cancelTurnoAction: vi.fn(), freeStartsAction: vi.fn(), moveTurnoAction: vi.fn() }));
vi.mock("./confirm-actions", () => ({ keepTurnoAction: vi.fn(), releaseTurnoAction: vi.fn(), nudgeTurnoAction: vi.fn() }));
vi.mock("./manual-actions", () => ({ shareTurnoAction: vi.fn(), searchCustomersAction: vi.fn(), createCustomerAction: vi.fn(), customerWarningAction: vi.fn(), loadStartsAction: vi.fn(), loadTurnoAction: vi.fn() }));
vi.mock("./attendance-actions", () => ({}));
const { AgendaScreen } = await import("./AgendaScreen");

const today = localDate("2026-12-03");
const base: AgendaData = {
  day: today,
  turnos: [],
  blocks: [],
  counts: { upcoming: 0, attended: 0, cancelled_or_no_show: 0 },
  current: null,
  unmarkedDays: [],
  newElsewhere: [],
  tickStale: false,
};
const render = (data: Partial<AgendaData> = {}, day = today) => renderToStaticMarkup(<AgendaScreen initial={{ ...base, day, ...data }} today={today} renderedAt={0} services={[]} />);

// Pulido D (Colo): el encabezado de la agenda es un solo grupo (sin el hueco de 28 px entre cada pieza), los avisos
// informativos van en esmalte (el ámbar es de los estados) y todo lo tocable mide 52 px.
describe("agenda de Colo: encabezado y avisos (D3, D8)", () => {
  it("el día, las flechas, 'Volver a hoy' y 'Cargar turno' forman un grupo compacto, y las flechas llevan borde de control", () => {
    const html = render({}, localDate("2026-12-04"));
    expect(html.startsWith('<div class="flex flex-col gap-4">')).toBe(true);
    expect(html).toContain('aria-label="Día anterior"');
    expect(html.match(/class="[^"]*var\(--borde-control\)[^"]*" aria-label="Día (anterior|siguiente)"/g)).toHaveLength(2);
  });

  it("'Volver a hoy' mide 52 px y solo aparece en otro día", () => {
    const other = render({}, localDate("2026-12-04"));
    expect(other).toMatch(/<button[^>]*min-h-\[52px\][^>]*>Volver a hoy<\/button>/);
    expect(render()).not.toContain("Volver a hoy");
  });

  it("'Turnos nuevos en otros días' y 'Turnos sin marcar' son avisos de esmalte con enlaces de 52 px, sin ámbar ni 44 px", () => {
    const html = render({
      newElsewhere: [{ date: localDate("2026-12-05"), count: 2 }],
      unmarkedDays: [{ date: localDate("2026-12-01"), count: 1 }],
    });
    expect(html).toContain("Turnos nuevos en otros días");
    expect(html).toContain("Turnos sin marcar");
    expect(html).toContain("1 turno");
    expect(html).toContain("2 turnos");
    expect(html).not.toContain("var(--espera)");
    expect(html).not.toContain("min-h-[44px]");
    expect(html.match(/bg-esmalte-100/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("'Los avisos automáticos están detenidos' sí sigue en ámbar: pide una acción (estado de espera)", () => {
    const html = render({ tickStale: true });
    expect(html).toMatch(/role="status"[^>]*>[\s\S]*?Los avisos automáticos están detenidos\./);
    expect(html).toContain("var(--espera)");
  });
});
