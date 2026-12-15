import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { localDate } from "@/shared/kernel";
import type { AgendaTurno } from "./AgendaDay";

vi.mock("./agenda-actions", () => ({}));
vi.mock("./manual-actions", () => ({}));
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
  ...over,
});
const render = (t: AgendaTurno) => renderToStaticMarkup(<TurnoItem t={t} day={day} onChanged={() => {}} />);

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
