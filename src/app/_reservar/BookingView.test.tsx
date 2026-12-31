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

  it("muestra la semana con navegación (RF-4)", () => {
    const html = render();
    expect(html).toContain('aria-label="Semana siguiente"');
    expect(html).not.toContain('aria-label="Semana anterior"');
  });

  it("los días sin horarios no se pueden elegir (RF-5) y lo dicen: «Sin turnos»", () => {
    const html = render();
    expect(html).toMatch(/<span role="img" aria-label="domingo 29 de noviembre, sin turnos"/);
    expect(html).toMatch(/<button[^>]*aria-label="jueves 26 de noviembre, hay horarios libres"/);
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

/** Los botones de día de la tira, en el orden en que salen. */
const dayCells = (html: string) => [...html.matchAll(/<(?:button|span role="img")[^>]*aria-label="([a-záéíóú]+ \d+ de [a-z]+), ([^"]*)"/g)].map((m) => [m[1], m[2]]);

describe("tira de días (pulido C2)", () => {
  it("empieza hoy: los días de antes (y los de más allá de la ventana) no ocupan lugar", () => {
    const html = render();
    expect(html).not.toContain("lunes 23 de noviembre");
    expect(dayCells(html)[0]).toEqual(["martes 24 de noviembre", "hoy, hay horarios libres"]);
    const lastWeek = render({
      window: { first: d("2026-11-24"), last: d("2026-11-26") },
      week: base.week.map((x) => ({ ...x, inWindow: x.date >= d("2026-11-24") && x.date <= d("2026-11-26") })),
    });
    expect(dayCells(lastWeek).map(([day]) => day)).toEqual(["martes 24 de noviembre", "miércoles 25 de noviembre", "jueves 26 de noviembre"]);
  });

  it("hoy se rotula «Hoy» en lugar del día de la semana, y su nombre completo sigue empezando igual para lectores y e2e", () => {
    const html = render();
    expect(html).toMatch(/aria-label="martes 24 de noviembre, hoy, hay horarios libres"[^>]*>(?:(?!<\/button>).)*>Hoy</);
    expect(html).not.toMatch(/>Mar</);
    expect(html).toMatch(/>Mié</);
  });

  it("cada día es un objetivo táctil de al menos 72×76 px y la tira se desplaza con la yema", () => {
    const html = render();
    expect(html.match(/min-w-\[72px\]/g)?.length).toBe(6);
    expect(html.match(/min-h-\[76px\]/g)?.length).toBe(6);
    expect(html).toMatch(/<ul[^>]*overflow-x-auto[^>]*snap-x/);
  });

  it("no cuenta horarios: «N libres» era el mismo número todos los días (pasos de 15 min) y no ayudaba a elegir", () => {
    const html = render();
    expect(html).not.toMatch(/\d+ libres/);
    expect(html).not.toContain("34 horarios libres");
  });

  it("«Sin turnos» aparece solo cuando de verdad no hay horarios (día cerrado, lleno o ya pasada la hora)", () => {
    const html = render({ week: base.week.map((x, i) => ({ ...x, count: i === 1 || i === 6 ? 0 : 34 })) });
    expect(html.match(/>Sin turnos</g)).toHaveLength(2);
    expect(dayCells(html).filter(([, status]) => status!.endsWith("sin turnos")).map(([day]) => day)).toEqual(["martes 24 de noviembre", "domingo 29 de noviembre"]);
  });

  it("un día elegido sin horarios sigue siendo un botón marcado (para ofrecer el próximo con lugar)", () => {
    const html = render({ day: d("2026-11-29"), starts: [], nextDayWithRoom: d("2026-11-30") });
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*aria-label="domingo 29 de noviembre, sin turnos"/);
  });

  it("las flechas de semana miden 52 px, como todo lo táctil", () => {
    const html = render({ previousWeek: d("2026-11-16") });
    expect(html).toMatch(/<button[^>]*aria-label="Semana anterior"[^>]*class="[^"]*h-\[52px\][^"]*w-\[52px\]/);
    expect(html).toMatch(/<button[^>]*aria-label="Semana siguiente"[^>]*class="[^"]*h-\[52px\][^"]*w-\[52px\]/);
    expect(html).not.toContain("h-12 w-12");
  });
});

describe("lo elegido y el borde de los controles (DESIGN.md)", () => {
  it("lo elegido usa la constante compartida SELECTED: anillo claro en oscuro y colores del sistema en contraste forzado", () => {
    const html = render({}, corte);
    expect(html).toMatch(/aria-pressed="true"[^>]*class="[^"]*dark:ring-sobre-esmalte-suave[^"]*forced-colors:bg-\[Highlight\]/);
  });

  it("servicios, días y horarios sin elegir se dibujan con el borde de control (3:1), no con la línea de divisiones", () => {
    const html = render();
    expect(html.match(/aria-pressed="false"/g)?.length ?? 0).toBeGreaterThanOrEqual(5);
    for (const m of html.matchAll(/<button[^>]*aria-pressed="false"[^>]*class="([^"]*)"/g)) {
      expect(m[1]).toContain("var(--borde-control)");
      expect(m[1]).not.toContain("--shadow-chapa-clara");
    }
  });

  it("los títulos de franja usan las cifras de los botones de horario (no mezclan ceros)", () => {
    expect(render()).toMatch(/<h3 class="cifra[^"]*">De 10:00 a 13:00<\/h3>/);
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
