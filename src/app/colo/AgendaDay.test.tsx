import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { localDate } from "@/shared/kernel";
import type { AgendaTurno } from "./AgendaDay";

vi.mock("./agenda-actions", () => ({}));
vi.mock("./confirm-actions", () => ({ keepTurnoAction: vi.fn(), releaseTurnoAction: vi.fn(), nudgeTurnoAction: vi.fn() }));
vi.mock("./manual-actions", () => ({ shareTurnoAction: vi.fn() }));
vi.mock("./attendance-actions", () => ({}));
const { TurnoItem, AgendaDay } = await import("./AgendaDay");

const day = localDate("2026-12-03");
const at = (hhmm: string) => new Date(`2026-12-03T${hhmm}:00-03:00`).getTime();
const turno = (over: Partial<AgendaTurno>): AgendaTurno => ({
  id: "a1",
  serviceName: "Corte",
  start: at("16:00"),
  end: at("16:30"),
  status: "reserved",
  tab: "upcoming",
  customerId: "c1",
  finalPriceCents: null,
  priceCents: 1_800_000,
  customer: { name: "Juan", nickname: null, phone: "+5491122334455", isGuest: true, holderName: null },
  isNew: false,
  origin: "customer",
  canDecide: false,
  nudge: null,
  canMark: false,
  canCorrect: false,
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

// Spec 008, T6: pestañas con número, tarjetas con estado y enlace a la ficha (RF-22, RF-23, RF-28).
describe("pestañas de la agenda (spec 008)", () => {
  const renderDay = (turnos: AgendaTurno[], counts = { upcoming: 0, attended: 0, cancelled_or_no_show: 0 }, tab?: "attended") =>
    renderToStaticMarkup(<AgendaDay day={day} turnos={turnos} counts={counts} blocks={[]} onChanged={() => {}} initialTab={tab} />);

  it("tres pestañas accesibles con su número; abre en Próximos", () => {
    const html = renderDay([turno({})], { upcoming: 1, attended: 0, cancelled_or_no_show: 2 });
    expect(html).toContain('role="tablist"');
    expect(html).toMatch(/<button[^>]*role="tab"[^>]*aria-selected="true"[^>]*>Próximos<span[^>]*>1<\/span><\/button>/);
    expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*>Atendidos<span[^>]*>0<\/span>/);
    expect(html).toMatch(/>Cancelados y faltas<span[^>]*>2<\/span>/);
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain("Juan");
  });

  it("las tres pestañas entran en el ancho del celular: sin barra de desplazamiento y con 52 px o más de alto", () => {
    const html = renderDay([turno({})], { upcoming: 1, attended: 0, cancelled_or_no_show: 2 });
    const bar = html.match(/<div role="tablist"[^>]*class="([^"]*)"/)![1]!;
    expect(bar).toContain("grid-cols-3");
    expect(bar).not.toMatch(/overflow-x/);
    const tab = html.match(/<button[^>]*role="tab"[^>]*class="([^"]*)"/)![1]!;
    expect(tab).toContain("min-h-[64px]");
    expect(tab).not.toContain("whitespace-nowrap"); // el texto largo ('Cancelados y faltas') baja de línea, no se corta
  });

  it("caso 22: un día sin atendidos dice 'Atendidos 0' y, al abrirla, que todavía no hay", () => {
    const html = renderDay([turno({})], { upcoming: 1, attended: 0, cancelled_or_no_show: 0 }, "attended");
    expect(html).toContain("Todavía no hay turnos atendidos este día.");
    expect(html).not.toContain("Juan");
  });

  it("RF-23: Asistió muestra el precio final; un turno final no ofrece Mover ni Cancelar; RF-28: enlace a la ficha", () => {
    const html = render(turno({ status: "attended", tab: "attended", finalPriceCents: 2_000_000 }));
    expect(html).toContain("Asistió");
    expect(html).toContain("$ 20.000");
    expect(html).not.toContain(">Mover<");
    expect(html).not.toContain(">Cancelar<");
    expect(html).toMatch(/href="\/colo\/clientes\/c1"[^>]*>[\s\S]*?Ver ficha/);
    expect(render(turno({ status: "rejected", tab: "cancelled_or_no_show" }))).toContain("Rechazado");
    expect(render(turno({ status: "no_show", tab: "cancelled_or_no_show" }))).toContain("Faltó");
  });
});

// Spec 008, T7: "Ahora" y acciones de asistencia y aprobación (RF-1, RF-8, RF-13, RF-14, RF-24, RF-25, RF-32).
describe("acciones de asistencia (spec 008)", () => {
  const reds = (html: string) => (html.match(/<button[^>]*bg-poste[^>]*>/g) ?? []).length;

  it("RF-25: 'Ahora' arriba con Asistió como único botón rojo; en la lista, Asistió es secundario", () => {
    const t = turno({ canMark: true });
    const html = renderToStaticMarkup(
      <AgendaDay day={day} turnos={[t]} counts={{ upcoming: 1, attended: 0, cancelled_or_no_show: 0 }} blocks={[]} onChanged={() => {}} current="a1" />,
    );
    expect(html).toMatch(/<h2[^>]*>[\s\S]*?Ahora<\/h2>/);
    expect(reds(html)).toBe(1);
    expect(html).toMatch(/bg-poste[^>]*>[\s\S]*?Asistió<\/button>/);
    expect(html.match(/No vino/g)).toHaveLength(2);
    expect(reds(render(t))).toBe(0);
  });

  it("RF-1: sin empezar no ofrece marcar; RF-24: nunca 'Eliminar'", () => {
    const html = render(turno({ canMark: false }));
    expect(html).not.toContain("Asistió");
    expect(html).not.toContain("No vino");
    expect(html).not.toContain("Eliminar");
  });

  it("RF-8: 'Corregir' solo dentro de las 48 h", () => {
    expect(render(turno({ status: "attended", tab: "attended", canCorrect: true }))).toMatch(/<button[^>]*>Corregir<\/button>/);
    expect(render(turno({ status: "attended", tab: "attended", canCorrect: false }))).not.toContain("Corregir");
  });

  it("Por aprobar: Aprobar y Rechazar; con ?rechazar= abre el rechazo con motivo opcional sin rechazar (caso 23)", () => {
    const pending = turno({ status: "pending_approval" });
    const closed = render(pending);
    expect(closed).toContain("Por aprobar");
    expect(closed).toMatch(/<button[^>]*>Aprobar<\/button>/);
    expect(closed).toMatch(/<button[^>]*>Rechazar<\/button>/);
    const asked = renderToStaticMarkup(<TurnoItem t={pending} day={day} onChanged={() => {}} askReject />);
    expect(asked).toContain("¿Rechazás la reserva de las 16:00? Le avisamos a Juan.");
    expect(asked).toContain("Motivo (opcional)");
    expect(asked).toMatch(/<button[^>]*>Rechazar la reserva<\/button>/);
  });
});
