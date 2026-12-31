import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { benefitsSnapshot, type BenefitsSnapshot, type Service, type SnapshotInput } from "@/modules/pricing";
import { memoryLoyalty, seedBenefitRules, type MemoryVisit } from "@/modules/pricing/application/memory-loyalty";
import type { ScheduleSnapshot } from "@/modules/schedule";
import { instantAt, localDate } from "@/shared/kernel";
import type { ReservarEstimate } from "../_beneficios/estimate";
import type { TurnoView } from "../turnos/turno-view";
import { ReservarClient, Summary, type Member } from "./ReservarClient";

vi.mock("../turnos/actions", () => ({ bookAction: vi.fn(), rescheduleAction: vi.fn() }));

const corte: Service = { id: "1", slug: "corte", name: "Corte", description: "Corte de pelo", durationMinutes: 30, priceCents: 1_800_000, countsForBenefits: true, position: 1 };
// 2026-12-31 es jueves; son las 11:00 en Buenos Aires. Lunes a sábado, 10 a 13 y 14 a 20.
const snapshot: ScheduleSnapshot = {
  serverNow: instantAt(localDate("2026-12-31"), 660).getTime(),
  config: { stepMinutes: 15, minNoticeMinutes: 30, maxAdvanceDays: 30 },
  ranges: ([1, 2, 3, 4, 5, 6] as const).flatMap((weekday) => [
    { weekday, opensAt: 600, closesAt: 780 },
    { weekday, opensAt: 840, closesAt: 1200 },
  ]),
  occupations: [],
  notices: [],
  contactWhatsapp: "+5491138163491",
};
const yo: Member = { customerId: "c1", name: "Vos", isSelf: true };
const contact = { needed: false, name: "Martín", phone: "11 5555-0101" };
const render = (p: Partial<Parameters<typeof ReservarClient>[0]> = {}) =>
  renderToStaticMarkup(<ReservarClient services={[corte]} snapshot={snapshot} members={[yo]} turnos={[]} turno={null} contact={contact} {...p} />);
const aside = (html: string) => html.match(/<aside[^>]*>/)?.[0] ?? "";

describe("Reservar (spec 004c, RF-9 a RF-13)", () => {
  it("pulido C1: el resumen fijo se ancla a la altura real de la barra (--alto-barra), no a un 64 px escrito a mano que dejaba el botón 8 px tapado", () => {
    const tag = aside(render());
    expect(tag).toContain("bottom-[var(--alto-barra)]");
    expect(tag).not.toContain("64px");
    expect(tag).not.toContain("safe-area-inset-bottom");
  });

  it("en computadora (riel lateral) el resumen deja de anclarse abajo y queda en su columna", () => {
    expect(aside(render())).toContain("lg:bottom-auto");
  });

  it("el resumen muestra servicio, «elegí un horario», para quién, el precio y el botón sin habilitar", () => {
    const html = render();
    expect(html).toContain("elegí un horario");
    expect(html).toContain("para vos");
    expect(html).toMatch(/\$\s?18\.000/);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Reservar<\/button>/);
  });

  it("«para vos» no se parte en dos renglones en un celular angosto", () => {
    expect(render()).toMatch(/<span class="whitespace-nowrap[^"]*"> · <!-- -->para vos<\/span>|<span class="whitespace-nowrap[^"]*"> · para vos<\/span>/);
  });

  it("pulido C2: la tira de días arranca hoy (Jue 31), no el lunes de esa semana", () => {
    const html = render();
    expect(html).not.toContain("lunes 28 de diciembre");
    expect(html).not.toContain("miércoles 30 de diciembre");
    expect(html).toMatch(/aria-label="jueves 31 de diciembre, hoy, hay horarios libres"/);
  });

  it("al cambiar el horario de un turno, el título lo dice y el botón también", () => {
    const turno: TurnoView = {
      id: "t1", customerId: "c1", customerName: "Martín", isSelf: true, serviceId: "1", serviceName: "Corte",
      start: instantAt(localDate("2027-01-02"), 600).getTime(), end: instantAt(localDate("2027-01-02"), 630).getTime(),
      status: "reserved", priceCents: 1_800_000, countsForBenefits: true, customerReschedules: 0, bookedAt: snapshot.serverNow - 3_600_000,
      confirmationRequestedAt: null, lateConfirmed: false,
    };
    const html = render({ turno, turnos: [turno] });
    expect(html).toContain("Elegí el horario nuevo");
    expect(html).toContain("Dejarlo como está");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Cambiar horario<\/button>/);
  });
});

// Spec 009, T6: el estimado de descuento en el resumen (RF-24, casos 1, 9, 40).
describe("Reservar con estimado de descuento (spec 009, T6)", () => {
  const ME = "00000000-0000-4000-8000-000000000001";
  const TOMI = "00000000-0000-4000-8000-000000000002";
  const member: Member = { customerId: ME, name: "Vos", isSelf: true };
  const text = (markup: string) => markup.replace(/<svg.*?<\/svg>/g, "").replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const day = (d: string, minute = 600) => instantAt(localDate(d), minute);
  const visits = (customerId: string, ...days: string[]): MemoryVisit[] => days.map((d) => ({ customerId, start: day(d) }));
  const NOW = new Date(snapshot.serverNow);
  const snap = (vs: MemoryVisit[], who: SnapshotInput[]): Promise<BenefitsSnapshot> => benefitsSnapshot(memoryLoyalty({ rules: seedBenefitRules(), visits: vs }).data, who, NOW);
  // Reprogramar un turno del 2/1: el día ya está elegido, así que el estimado aparece al abrir (sin horario).
  const jan2 = day("2027-01-02");
  const turnoOf = (over: Partial<TurnoView> = {}): TurnoView => ({
    id: "t1", customerId: ME, customerName: "Martín", isSelf: true, serviceId: "1", serviceName: "Corte",
    start: jan2.getTime(), end: jan2.getTime() + 30 * 60_000, status: "reserved", priceCents: 1_800_000, countsForBenefits: true,
    customerReschedules: 0, bookedAt: snapshot.serverNow - 3_600_000, confirmationRequestedAt: null, lateConfirmed: false, ...over,
  });
  const cumple = (): Promise<BenefitsSnapshot> => snap([], [{ customerId: ME, earns: true, birthday: { day: 2, month: 1 } }]);
  const renderWith = (benefits: BenefitsSnapshot | null, p: Partial<Parameters<typeof ReservarClient>[0]> = {}) =>
    renderToStaticMarkup(<ReservarClient services={[corte]} snapshot={snapshot} members={[member]} turnos={[]} turno={null} contact={contact} benefits={benefits} {...p} />);

  it("al cambiar el horario de un turno con el cumpleaños en la ventana: el estimado ya está, sin elegir horario, con el precio congelado del turno", async () => {
    const html = renderWith(await cumple(), { turno: turnoOf({ priceCents: 1_500_000 }), turnos: [turnoOf()] });
    const t = text(html);
    expect(t).toContain("Total $ 12.750 −15 % Estimado Ver detalle");
    expect(t).toContain("Precio base $ 15.000");
    expect(t).toContain("Cumpleaños (15 %) − $ 2.250");
    expect(t).toContain("Precio final · 15 % de descuento $ 12.750");
    expect(t).toContain("El descuento se confirma cuando Colo marca tu turno.");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Cambiar horario<\/button>/);
  });

  it("una reserva nueva no muestra estimado hasta elegir el día", async () => {
    const html = renderWith(await snap(visits(ME, "2026-12-07", "2026-12-14", "2026-12-21"), [{ customerId: ME, earns: true, birthday: { day: 2, month: 1 } }]));
    expect(html).not.toContain("Estimado");
    expect(html).not.toContain("El descuento se confirma");
    expect(html).toMatch(/\$\s?18\.000/);
  });

  it("si el turno que se cambia es de un servicio que no suma, el resumen lo dice", async () => {
    const t = text(renderWith(await cumple(), { turno: turnoOf({ serviceId: "9", serviceName: "Claritos", countsForBenefits: false, priceCents: 7_000_000 }), turnos: [turnoOf()] }));
    expect(t).toContain("Claritos no suma para tus beneficios ni tiene descuento.");
    expect(t).not.toContain("Estimado");
  });

  it("sin descuento o sin foto: solo el precio, igual que antes", async () => {
    const lonely = await snap([], [{ customerId: ME, earns: true, birthday: null }]);
    for (const b of [lonely, null]) {
      const html = renderWith(b, { turno: turnoOf(), turnos: [turnoOf()] });
      expect(html).not.toContain("Estimado");
      expect(html).not.toContain("no suma");
      expect(html).toMatch(/\$\s?18\.000/);
    }
  });

  it("de la persona a cargo: el estimado es el de ella y el aviso nombra su turno", async () => {
    const s = await snap([], [{ customerId: ME, earns: true, birthday: null }, { customerId: TOMI, earns: true, birthday: { day: 2, month: 1 } }]);
    const tomi = turnoOf({ customerId: TOMI, customerName: "Tomi", isSelf: false });
    const t = text(renderWith(s, { members: [member, { customerId: TOMI, name: "Tomi", isSelf: false }], turno: tomi, turnos: [tomi] }));
    expect(t).toContain("Total $ 15.300 −15 % Estimado");
    expect(t).toContain("El descuento se confirma cuando Colo marca el turno de Tomi.");
    const mine = text(renderWith(s, { members: [member, { customerId: TOMI, name: "Tomi", isSelf: false }], turno: turnoOf(), turnos: [turnoOf()] }));
    expect(mine).not.toContain("Estimado");
  });
});

describe("Resumen de Reservar: el estimado (spec 009, RF-24)", () => {
  const discount: ReservarEstimate = {
    kind: "discount",
    estimate: { baseCents: 1_800_000, finalCents: 1_620_000, discountCents: 180_000, totalPercent: 10, lines: [{ label: "4.º corte de enero", percent: 10, amountCents: 180_000 }] },
  };
  const text = (markup: string) => markup.replace(/<svg.*?<\/svg>/g, "").replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const summary = (estimate: ReservarEstimate, over: Partial<Parameters<typeof Summary>[0]> = {}) =>
    renderToStaticMarkup(
      <Summary service={corte} start={null} turno={null} forMember={null} forName={null} now={new Date(snapshot.serverNow)} contact={{ needed: false, name: "", phone: "" }} onTaken={() => {}} estimate={estimate} {...over} />,
    );

  it("caso 1: con descuento, el total estimado con el porcentaje, el motivo y la nota de que se confirma al marcar", () => {
    const html = summary(discount);
    const t = text(html);
    expect(t).toContain("Corte · elegí un horario · para vos");
    expect(t).toContain("Total $ 16.200 −10 % Estimado Ver detalle");
    expect(t).toContain("4.º corte de enero (10 %) − $ 1.800");
    expect(t).toContain("El descuento se confirma cuando Colo marca tu turno.");
  });

  it("caso 9: un servicio que no suma lo dice, sin total ni «Estimado»", () => {
    const t = text(summary({ kind: "not_counted" }));
    expect(t).toContain("Corte no suma para tus beneficios ni tiene descuento.");
    expect(t).not.toContain("Estimado");
    expect(t).not.toContain("Total");
  });

  it("de una persona a cargo, el aviso de «no suma» habla de ella", () => {
    expect(text(summary({ kind: "not_counted" }, { forName: "Tomi", forMember: { customerId: "x", name: "Tomi", isSelf: false } }))).toContain(
      "Corte no suma para los beneficios de Tomi ni tiene descuento.",
    );
  });

  it("sin estimado no agrega nada (ni siquiera un renglón vacío en la barra fija)", () => {
    const html = summary(null);
    expect(html).not.toContain("Estimado");
    expect(html).toMatch(/<div aria-live="polite"[^>]*empty:hidden"><\/div>/);
  });

  it("el estimado se anuncia al aparecer y sigue habiendo un solo botón rojo, anclado a la barra", () => {
    const html = summary(discount);
    expect(html).toContain('aria-live="polite"');
    expect(html.match(/(?<![\w:-])bg-poste(?![\w-])/g)).toHaveLength(1);
    expect(html.match(/<aside[^>]*>/)![0]).toContain("bottom-[var(--alto-barra)]");
  });

  it("al cambiar el horario el estimado sigue siendo el del día (el mismo para todos los horarios)", () => {
    const turno: TurnoView = {
      id: "t1", customerId: "c1", customerName: "Martín", isSelf: true, serviceId: "1", serviceName: "Corte",
      start: 1, end: 2, status: "reserved", priceCents: 1_800_000, countsForBenefits: true, customerReschedules: 0, bookedAt: 0, confirmationRequestedAt: null, lateConfirmed: false,
    };
    expect(text(summary(discount, { turno, start: instantAt(localDate("2027-01-02"), 600).getTime() }))).toContain("Total $ 16.200");
  });
});
