import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { localDate } from "@/shared/kernel";
import type { AgendaTurno } from "./AgendaDay";

vi.mock("./agenda-actions", () => ({}));
vi.mock("./confirm-actions", () => ({ keepTurnoAction: vi.fn(), releaseTurnoAction: vi.fn(), nudgeTurnoAction: vi.fn() }));
vi.mock("./manual-actions", () => ({ shareTurnoAction: vi.fn() }));
const { TurnoItem } = await import("./AgendaDay");

const day = localDate("2026-12-03");
const at = (hhmm: string) => new Date(`2026-12-03T${hhmm}:00-03:00`).getTime();
const turno = (over: Partial<AgendaTurno>): AgendaTurno => ({
  id: "a1",
  serviceName: "Corte",
  start: at("16:00"),
  end: at("16:30"),
  status: "reserved",
  priceCents: 1_800_000,
  customer: { name: "Juan", nickname: null, phone: "+5491122334455", isGuest: true, holderName: null },
  isNew: false,
  origin: "customer",
  canDecide: false,
  nudge: null,
  ...over,
});
const render = (t: AgendaTurno, askRelease = false) => renderToStaticMarkup(<TurnoItem t={t} day={day} onChanged={() => {}} askRelease={askRelease} />);

describe("marca de avisos en la agenda (spec 006, RF-36)", () => {
  it("'Recibe avisos' o 'Sin avisos', con ícono y palabra", () => {
    const yes = render(turno({ reachable: true }));
    expect(yes).toContain("Recibe avisos");
    expect(yes).not.toContain("Sin avisos");
    const no = render(turno({ reachable: false }));
    expect(no).toContain("Sin avisos");
    expect(no).toMatch(/<svg[^>]*>[\s\S]*?<\/svg>\s*Sin avisos/);
  });

  it("sin el dato, no marca nada", () => {
    const html = render(turno({}));
    expect(html).not.toContain("Recibe avisos");
    expect(html).not.toContain("Sin avisos");
  });
});

// Spec 007, T7: estado, Mantener/Liberar y WhatsApp en la agenda (RF-6, RF-10, RF-17 a RF-20, RF-33).
describe("confirmación en la agenda (spec 007)", () => {
  it("RF-20: estado con ícono y palabra (Reservado, Confirmado, Sin confirmar)", () => {
    expect(render(turno({}))).toMatch(/<svg[\s\S]*?<\/svg>Reservado/);
    expect(render(turno({ status: "confirmed" }))).toContain("Confirmado");
    expect(render(turno({ status: "unconfirmed" }))).toContain("Sin confirmar");
  });

  it("Mantener y Liberar solo si Colo puede decidir (SinConfirmar antes del inicio)", () => {
    const can = render(turno({ status: "unconfirmed", canDecide: true }));
    expect(can).toMatch(/<button[^>]*>Mantener<\/button>/);
    expect(can).toMatch(/<button[^>]*>Liberar<\/button>/);
    const started = render(turno({ status: "unconfirmed", canDecide: false }));
    expect(started).not.toContain("Mantener");
    expect(started).not.toContain("Liberar");
  });

  it("RF-33: con ?liberar= abre la confirmación sin liberar", () => {
    const html = render(turno({ status: "unconfirmed", canDecide: true }), true);
    expect(html).toContain("¿Liberás el horario de las 16:00?");
    expect(html).toMatch(/<button[^>]*>Sí, liberar<\/button>/);
    expect(html).toMatch(/<button[^>]*>Volver<\/button>/);
  });

  it("RF-6 y RF-10: el botón de WhatsApp según `nudge`", () => {
    expect(render(turno({ nudge: "reminder", reachable: false }))).toContain("Recordar por WhatsApp");
    expect(render(turno({ nudge: "confirm", reachable: false }))).toContain("Pedir confirmación por WhatsApp");
    const none = render(turno({ nudge: null }));
    expect(none).not.toContain("Recordar por WhatsApp");
    expect(none).not.toContain("Pedir confirmación");
  });
});
