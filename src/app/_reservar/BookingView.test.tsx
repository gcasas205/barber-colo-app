import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Service } from "@/modules/pricing";
import type { Availability, BlockNotice } from "@/modules/schedule";
import { instantAt, localDate } from "@/shared/kernel";
import { BookingView, type BookingActions } from "./BookingView";
import { NoServices } from "./Notices";

const corte: Service = {
  id: "1", slug: "corte", name: "Corte", description: "Corte de pelo",
  durationMinutes: 30, priceCents: 1_800_000, countsForBenefits: true, position: 1,
};
const claritos: Service = { ...corte, id: "3", slug: "claritos", name: "Claritos", description: "Reflejos", durationMinutes: 120, priceCents: 7_000_000, position: 3 };

const d = (s: string) => localDate(s);
const start = (date: string, minute: number, opensAt: number, closesAt: number) => ({
  start: instantAt(d(date), minute),
  label: `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`,
  range: { opensAt, closesAt },
});

const base: Availability = {
  window: { first: d("2026-11-24"), last: d("2026-12-24") },
  contactWhatsapp: "+5491138163491",
  day: d("2026-11-26"),
  starts: [start("2026-11-26", 600, 600, 780), start("2026-11-26", 615, 600, 780), start("2026-11-26", 840, 840, 1200)],
  nextDayWithRoom: null,
  noRoomInWindow: false,
  week: ["23", "24", "25", "26", "27", "28", "29"].map((n, i) => ({
    date: d(`2026-11-${n}`),
    count: i === 6 ? 0 : 34,
    inWindow: i >= 1,
  })),
  previousWeek: null,
  nextWeek: d("2026-11-30"),
};

const actions: BookingActions = { onService: () => {}, onDay: () => {}, onWeek: () => {} };
const render = (a: Partial<Availability> = {}, service = corte, notices: BlockNotice[] = []) =>
  renderToStaticMarkup(
    <BookingView
      services={[corte, claritos]}
      service={service}
      availability={{ ...base, ...a }}
      today={d("2026-11-24")}
      actions={actions}
      notices={notices}
    />,
  );

describe("BookingView", () => {
  it("muestra los servicios con descripción, duración y precio, y marca el elegido (RF-1, RF-3)", () => {
    const html = render();
    expect(html).toContain("Corte de pelo · 30 min");
    expect(html).toContain("$ 18.000");
    expect(html).toContain("Reflejos · 2 h");
    expect(html).toMatch(/aria-pressed="true"[^>]*>.{0,200}Corte</);
  });

  it("spec 005: un servicio sin descripción (el turno del enlace) muestra solo la duración", () => {
    const html = renderToStaticMarkup(
      <BookingView services={[]} service={{ ...corte, description: "" }} availability={base} today={d("2026-11-24")} actions={actions} serviceLocked />,
    );
    expect(html).toMatch(/>30 min</);
    expect(html).not.toContain(" · 30 min");
  });

  it("no usa enlaces: elegir no cambia la dirección (RF-15)", () => {
    expect(render()).not.toContain("<a ");
  });

  it("agrupa los horarios por franja (RF-7)", () => {
    const html = render();
    expect(html).toContain("De 10:00 a 13:00");
    expect(html).toContain("De 14:00 a 20:00");
    expect(html.indexOf("10:15")).toBeLessThan(html.indexOf("De 14:00 a 20:00"));
  });

  it("muestra la semana con la cantidad de libres y navegación (RF-4)", () => {
    const html = render();
    expect(html).toContain("34 libres");
    expect(html).toContain('aria-label="Semana siguiente"');
    expect(html).not.toContain('aria-label="Semana anterior"');
  });

  it("los días sin lugar o fuera de la ventana no se pueden elegir (RF-5)", () => {
    const html = render();
    expect(html).toMatch(/<span role="img" aria-label="domingo 29 de noviembre, sin lugar"/);
    expect(html).toMatch(/<span role="img" aria-label="lunes 23 de noviembre, fuera de fecha"/);
    expect(html).toMatch(/<button[^>]*aria-label="jueves 26 de noviembre, 34 horarios libres"/);
  });

  it("un día elegido sin lugar ofrece ir al próximo con lugar (RF-6)", () => {
    const html = render({ day: d("2026-11-29"), starts: [], nextDayWithRoom: d("2026-11-30") });
    expect(html).toContain("Ese día no hay lugar para corte.");
    expect(html).toContain("Ver el lunes 30 de noviembre");
  });

  it("sin lugar en toda la ventana, lo dice y ofrece WhatsApp (RF-6b)", () => {
    const html = render({ noRoomInWindow: true, starts: [] }, claritos);
    expect(html).toContain("No hay lugar para claritos en los próximos 30 días");
    expect(html).toContain("https://wa.me/5491138163491?text=");
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain("De 10:00 a 13:00");
  });

  it("dice Hoy cuando el día elegido es hoy", () => {
    expect(render({ day: d("2026-11-24") })).toContain("Hoy, martes 24 de noviembre");
  });

  it("sin servicios activos muestra el aviso con WhatsApp (RF-2b)", () => {
    const html = renderToStaticMarkup(<NoServices whatsapp="+5491138163491" />);
    expect(html).toContain("Por ahora no hay turnos online");
    expect(html).toContain("11 3816-3491");
  });
});

describe("avisos de Colo (spec 003, RF-14)", () => {
  const vacaciones: BlockNotice = { start: Date.parse("2026-11-28T03:00:00Z"), end: Date.parse("2026-12-05T03:00:00Z"), text: "Vacaciones" };
  const tramite: BlockNotice = { start: Date.parse("2026-11-25T13:00:00Z"), end: Date.parse("2026-11-25T15:00:00Z"), text: "Trámite" };

  it("lista los avisos de los días de la semana, cerrados y por horario", () => {
    const html = render({}, corte, [vacaciones, tramite]);
    expect(html).toContain("Avisos de Colo");
    expect(html).toMatch(/Mié 25<\/span> · <!-- -->10:00 a 12:00: Trámite|Mié 25<\/span> · 10:00 a 12:00: Trámite/);
    expect(html).toContain("Cerrado: Vacaciones");
  });

  it("sin avisos no muestra nada", () => {
    expect(render()).not.toContain("Avisos de Colo");
  });

  it("si no hay lugar en toda la ventana, muestra el texto del aviso una sola vez", () => {
    const html = render({ noRoomInWindow: true }, corte, [vacaciones, { ...vacaciones, start: vacaciones.start + 1 }]);
    expect(html.match(/Aviso de Colo: Vacaciones/g)).toHaveLength(1);
  });
});
