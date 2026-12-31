import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Service } from "@/modules/pricing";
import type { ScheduleSnapshot } from "@/modules/schedule";
import { instantAt, localDate } from "@/shared/kernel";
import type { TurnoView } from "../turnos/turno-view";
import { ReservarClient, type Member } from "./ReservarClient";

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
      status: "reserved", priceCents: 1_800_000, customerReschedules: 0, bookedAt: snapshot.serverNow - 3_600_000,
      confirmationRequestedAt: null, lateConfirmed: false,
    };
    const html = render({ turno, turnos: [turno] });
    expect(html).toContain("Elegí el horario nuevo");
    expect(html).toContain("Dejarlo como está");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Cambiar horario<\/button>/);
  });
});
