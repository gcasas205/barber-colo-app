import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ScheduleSnapshot, WeeklyRange } from "@/modules/schedule";
import { ChangeTime } from "./ChangeTime";
import type { LinkTurno } from "./link-turno";
import { AccountInvite, CancelledByColo, CancelledByYou, InvalidLink, LoadFailed, SHOW_ACCOUNT_INVITE } from "./LinkPieces";
import { TurnoCard } from "./TurnoCard";

vi.mock("./actions", () => ({ openLinkAction: vi.fn(), cancelLinkAction: vi.fn(), rescheduleLinkAction: vi.fn(), scheduleLinkAction: vi.fn() }));

const at = (hhmm: string, day = "2026-12-03") => new Date(`${day}T${hhmm}:00-03:00`).getTime();
const WA = "+5491138163491";
const noop = () => {};
const turno: LinkTurno = {
  firstName: "Ana",
  serviceName: "Corte",
  start: at("16:00"),
  end: at("16:30"),
  status: "reserved",
  priceCents: 1_800_000,
  canReschedule: true,
  changeIsLate: false,
  notice: null,
};
const card = (t: Partial<LinkTurno> = {}, flash: string | null = null) =>
  renderToStaticMarkup(<TurnoCard turno={{ ...turno, ...t }} flash={flash} cancel={async () => ({ ok: true, late: false })} onCancelled={noop} onChange={noop} onInvalid={noop} />);

describe("el turno del enlace (spec 005, RF-11, RF-12, RF-16)", () => {
  it("RF-11: el nombre de pila, el día, la hora, el servicio, el precio y el estado con ícono y palabra", () => {
    const html = card();
    expect(html).toContain("Hola, Ana");
    expect(html).toContain("Jue 3 · 16:00");
    expect(html).toContain("Corte · 16:00 a 16:30");
    expect(html).toContain("$ 18.000");
    expect(html).toContain("Reservado");
    expect(card({ status: "confirmed" })).toContain("Confirmado");
  });

  it("RF-12: ofrece cambiar el horario y cancelar", () => {
    const html = card();
    expect(html).toContain("Cambiar horario");
    expect(html).toContain("Cancelar turno");
    expect(html).not.toContain("¿Cancelás el turno?"); // la confirmación aparece al tocar
  });

  it("sin cambios disponibles (empezó o ya los usó): lo explica, y cancelar sigue", () => {
    const html = card({ canReschedule: false });
    expect(html).not.toContain("Cambiar horario");
    expect(html).toContain("ya no se puede cambiar desde acá");
    expect(html).toContain("Cancelar turno");
  });

  it("RF-16: si Colo lo movió, lo dice con las dos horas y el motivo", () => {
    const html = card({ notice: { kind: "rescheduled", fromStart: at("16:00"), toStart: at("17:00"), reason: "Se me cruzó algo" } });
    expect(html).toContain("Colo cambió tu turno");
    expect(html).toContain("Era el jueves 3 de diciembre, 16:00 y ahora es el jueves 3 de diciembre, 17:00");
    expect(html).toContain("Se me cruzó algo");
  });

  it("lo que acaba de hacer la persona se anuncia", () => {
    expect(card({}, "Cambiaste tu turno.")).toMatch(/<p role="status"[^>]*>Cambiaste tu turno\.<\/p>/);
    expect(card()).not.toContain('role="status"');
  });

  it("no muestra el celular ni nada que no sea del turno (RNF-2)", () => {
    expect(card()).not.toMatch(/\+549|wa\.me|11 \d{4}-\d{4}/);
  });
});

describe("las demás pantallas del enlace", () => {
  it("RF-14: el enlace no válido no dice nada del turno y manda a Colo", () => {
    const html = renderToStaticMarkup(<InvalidLink whatsapp={WA} />);
    expect(html).toContain("Este enlace ya no es válido");
    expect(html).toContain("Si Colo te mandó otro enlace, usá ese.");
    expect(html).toContain("wa.me/5491138163491");
    expect(html).not.toMatch(/Corte|Hola,|\$ /);
  });

  it("RF-16: Colo canceló: lo dice con el motivo, sin botones para cambiarlo", () => {
    const html = renderToStaticMarkup(<CancelledByColo turno={{ ...turno, status: "cancelled", canReschedule: false, notice: { kind: "cancelled", reason: "Me enfermé" } }} whatsapp={WA} />);
    expect(html).toContain("Colo canceló tu turno");
    expect(html).toContain("Cancelado");
    expect(html).toContain("Me enfermé");
    expect(html).toContain("Jueves 3 de diciembre, 16:00");
    expect(html).not.toContain("Cambiar horario");
    expect(html).toContain("wa.me/5491138163491");
  });

  it("cancelaste: lo confirma; si fue tarde, lo dice", () => {
    expect(renderToStaticMarkup(<CancelledByYou turno={turno} late={false} whatsapp={WA} />)).not.toContain("cancelación tarde");
    const late = renderToStaticMarkup(<CancelledByYou turno={turno} late whatsapp={WA} />);
    expect(late).toContain("Cancelaste tu turno");
    expect(late).toContain("Quedó registrado como cancelación tarde");
  });

  it("sin conexión: se puede reintentar", () => {
    const html = renderToStaticMarkup(<LoadFailed onRetry={noop} />);
    expect(html).toContain("No pudimos abrir tu turno");
    expect(html).toContain("Probar de nuevo");
  });

  it("RF-17 en pausa (decisión del 2026-12-25): la invitación está apagada hasta que esté Google", () => {
    expect(SHOW_ACCOUNT_INVITE).toBe(false);
  });

  it("RF-17: la invitación a crear cuenta explica el beneficio y no obliga (cuando se vuelva a mostrar)", () => {
    const html = renderToStaticMarkup(<AccountInvite />);
    expect(html).toContain("Creá tu cuenta");
    expect(html).toContain("este turno pasa a tu cuenta");
    expect(html).toContain('href="/"');
    expect(html).not.toContain("bg-poste"); // no compite con la acción principal
  });
});

describe("cambiar el horario desde el enlace (RF-12)", () => {
  const ranges: WeeklyRange[] = [1, 2, 3, 4, 5, 6].flatMap((d) => [
    { weekday: d as WeeklyRange["weekday"], opensAt: 600, closesAt: 780 },
    { weekday: d as WeeklyRange["weekday"], opensAt: 840, closesAt: 1200 },
  ]);
  const snapshot: ScheduleSnapshot = {
    serverNow: at("09:00", "2026-12-01"),
    config: { stepMinutes: 15, minNoticeMinutes: 30, maxAdvanceDays: 30 },
    ranges,
    // El turno propio (16:00) y el de otra persona (17:00).
    occupations: [
      [at("16:00"), at("16:30")],
      [at("17:00"), at("17:30")],
    ],
    notices: [],
    contactWhatsapp: WA,
  };
  const html = renderToStaticMarkup(<ChangeTime turno={turno} snapshot={snapshot} reschedule={async () => ({ ok: false, error: "INVALID" })} onDone={noop} onBack={noop} onInvalid={noop} />);

  it("el servicio no se cambia y el título dice que es el horario nuevo", () => {
    expect(html).toContain("Elegí el horario nuevo");
    expect(html).toContain("Tu turno ahora: jueves 3 de diciembre, 16:00.");
    expect(html).not.toContain("Hoy:"); // el turno puede no ser de hoy
    expect(html).toContain("Dejarlo como está");
    expect(html).toContain("Tu servicio · 30 min");
    expect(html.match(/aria-pressed/g)?.length).toBeGreaterThan(1);
  });

  it("su propio horario cuenta como libre; el de otra persona y lo que lo pisaría, no", () => {
    const slot = (hhmm: string) => `aria-label="${hhmm}, elegir este horario"`;
    expect(html).toContain(slot("16:00")); // el suyo
    expect(html).toContain(slot("16:30"));
    expect(html).not.toContain(slot("16:45")); // 16:45 a 17:15 pisa el de las 17:00
    expect(html).not.toContain(slot("17:00")); // el de otra persona
    expect(html).not.toContain(slot("17:15"));
    expect(html).toContain(slot("17:30"));
  });

  it("sin horario elegido, el botón está deshabilitado y lo dice", () => {
    expect(html).toContain("elegí un horario");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Cambiar horario/);
    expect(html.match(/bg-poste /g)).toHaveLength(1); // un solo botón rojo
  });
});
