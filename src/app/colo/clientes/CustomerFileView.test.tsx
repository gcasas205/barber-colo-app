import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApprovalNotice } from "../../_reservar/ConductNotice";
import type { BenefitRule } from "@/modules/pricing";
import type { FileBenefits, FileView } from "./file-view";

vi.mock("./file-actions", () => ({}));
const { CustomerFileView } = await import("./CustomerFileView");

// Spec 008, T8: la ficha (RF-18, RF-20, RF-27) y el aviso de aprobación al reservar (RF-11).
const at = (hhmm: string, day = "2026-12-03") => new Date(`${day}T${hhmm}:00-03:00`).getTime();
const file = (over: Partial<FileView>): FileView => ({
  id: "c1",
  name: "Juan Pérez",
  nickname: "el de la moto",
  phone: "+5491122334455",
  holderName: null,
  counts: { attended: 4, noShows: 3, lateCancels: 1, lateReschedules: 2 },
  consecutiveNoShows: 3,
  eligibility: "requires_approval",
  block: null,
  upcoming: null,
  items: [
    {
      id: "a1",
      start: at("10:00"),
      end: at("10:30"),
      serviceName: "Completo",
      priceCents: 2_000_000,
      finalPriceCents: 2_000_000,
      status: "attended",
      events: [{ at: at("10:05"), kind: "attended", actor: "barber", late: false, reason: null, change: "Corte $ 18.000 → Completo $ 20.000" }],
    },
  ],
  ...over,
});

describe("ficha del cliente (spec 008)", () => {
  it("RF-27: cifras, faltas seguidas, habilitación e historial con quién y el cambio de servicio", () => {
    const html = renderToStaticMarkup(<CustomerFileView file={file({})} />);
    expect(html).toContain("el de la moto");
    expect(html).toContain("Requiere aprobación");
    expect(html).toMatch(/<dt>Faltas seguidas<\/dt><dd[^>]*>3<\/dd>/);
    expect(html).toMatch(/<dt>Cancelaciones tarde<\/dt><dd[^>]*>1<\/dd>/);
    expect(html).toContain("Asistió · Colo · Corte $ 18.000 → Completo $ 20.000");
    expect(html).toMatch(/<button[^>]*>[\s\S]*?Bloquear<\/button>/);
  });

  it("RF-18, RF-20: bloqueado muestra la nota, el turno que sigue reservado y Desbloquear", () => {
    const html = renderToStaticMarkup(
      <CustomerFileView file={file({ eligibility: "blocked", block: { blockedAt: at("09:00"), note: "No avisa" }, upcoming: { start: at("16:00", "2026-12-10"), serviceName: "Corte" } })} />,
    );
    expect(html).toContain("Bloqueado");
    expect(html).toContain("Nota: No avisa");
    expect(html).toContain("Tiene un turno el jueves 10 de diciembre a las 16:00 (Corte). Sigue reservado.");
    expect(html).toMatch(/<button[^>]*>Desbloquear<\/button>/);
  });

  it("pulido D10: la habilitación es un Chip de estado (ícono y palabra) con el tono de cada caso", () => {
    const chip = (over: Partial<FileView>) => renderToStaticMarkup(<CustomerFileView file={file(over)} />);
    expect(chip({ eligibility: "normal" })).toMatch(/bg-ok-fondo[^"]*"[^>]*><svg[\s\S]*?<\/svg>Normal/);
    expect(chip({ eligibility: "requires_approval" })).toMatch(/bg-espera-fondo[^"]*"[^>]*><svg[\s\S]*?<\/svg>Requiere aprobación/);
    expect(chip({ eligibility: "blocked", block: { blockedAt: at("09:00"), note: null } })).toMatch(/bg-alerta-fondo[^"]*"[^>]*><svg[\s\S]*?<\/svg>Bloqueado/);
  });

  it("pulido D3: el turno que sigue reservado de un bloqueado es un aviso informativo (esmalte), con el enlace a la agenda de 52 px", () => {
    const html = renderToStaticMarkup(
      <CustomerFileView file={file({ eligibility: "blocked", block: { blockedAt: at("09:00"), note: null }, upcoming: { start: at("16:00", "2026-12-10"), serviceName: "Corte" } })} />,
    );
    expect(html).toMatch(/bg-esmalte-100[^>]*>[\s\S]*?Sigue reservado\./);
    expect(html).not.toContain("var(--espera)");
    expect(html).toMatch(/<a[^>]*min-h-\[52px\][^>]*href="\/colo\?dia=2026-12-10"[^>]*>Verlo en la agenda<\/a>|<a[^>]*href="\/colo\?dia=2026-12-10"[^>]*min-h-\[52px\][^>]*>Verlo en la agenda<\/a>/);
  });

  it("el precio de cada turno del historial tiene su lugar (la 009 suma ahí el desglose)", () => {
    const html = renderToStaticMarkup(<CustomerFileView file={file({})} />);
    expect(html).toMatch(/data-slot="precio"[^>]*>Completo · <span[^>]*>\$ 20\.000<\/span>/);
  });

  it("RF-11: el aviso de aprobación con el motivo y la anticipación", () => {
    const e = { eligibility: "requires_approval" as const, consecutiveNoShows: 3, minNoticeMinutes: 120 };
    expect(renderToStaticMarkup(<ApprovalNotice name={null} e={e} />)).toContain(
      "Tus reservas las aprueba Colo porque faltaste a tus últimos 3 turnos. Elegí un horario con 2 h o más de anticipación.",
    );
    expect(renderToStaticMarkup(<ApprovalNotice name="Tomi" e={{ ...e, minNoticeMinutes: 90 }} />)).toContain(
      "Las reservas de Tomi las aprueba Colo porque faltó a sus últimos 3 turnos. Elegí un horario con 1 h 30 min o más",
    );
  });
});

// Spec 009, T7 (RF-26, RF-32): beneficios, descuentos otorgados (sobre todos sus turnos) y el detalle de cada turno.
describe("ficha: beneficios y descuentos (spec 009)", () => {
  const rules: BenefitRule[] = [
    { id: "1", kind: "nth_in_month", n: 4, percent: 10, windowDays: null, active: true },
    { id: "2", kind: "every_nth", n: 10, percent: 15, windowDays: null, active: true },
    { id: "3", kind: "birthday", n: null, percent: 15, windowDays: 3, active: true },
  ];
  const benefits = (over: Partial<FileBenefits["snapshot"]["people"][number]["summary"]> = {}, snapshotRules = rules): FileBenefits => ({
    snapshot: {
      asOf: at("12:00"),
      rules: snapshotRules,
      people: [
        {
          customerId: "c1",
          earns: true,
          birthday: null,
          summary: { lifetimeBefore: 7, inMonthBefore: 3, lifetimeTotal: 7, inMonthNow: 3, birthdayYearsUsed: [], discounts: { count: 3, cents: 630_000 }, ...over },
        },
      ],
    },
    discounts: { count: over.discounts?.count ?? 3, cents: over.discounts?.cents ?? 630_000 },
  });
  const render = (f: Partial<FileView>) => renderToStaticMarkup(<CustomerFileView file={file(f)} />);

  it("RF-32: la sección va entre Conducta y Turnos, con las barras en tercera persona y 'Descuentos otorgados'", () => {
    const html = render({ benefits: benefits() });
    expect(html.indexOf(">Conducta<")).toBeLessThan(html.indexOf(">Beneficios<"));
    expect(html.indexOf(">Beneficios<")).toBeLessThan(html.indexOf(">Turnos<"));
    expect(html).toContain("El próximo corte de Juan tiene 10 % de descuento.");
    expect(html).toContain('aria-label="Progreso: 7 de 10 cortes"');
    expect(html).toContain("Sin cargar");
    expect(html).toContain("Descuentos otorgados: 3 · $ 6.300");
    expect(html).not.toContain("Tu próximo corte");
    expect(html).not.toContain("Cargá tu cumpleaños");
    expect(html).not.toContain("Perfil"); // el Perfil es de la persona; Colo no le carga el cumpleaños desde acá
  });

  it("sin descuentos todavía lo dice (plan §6)", () => {
    const html = render({ benefits: benefits({ discounts: { count: 0, cents: 0 } }) });
    expect(html).toContain("Todavía no recibió descuentos.");
    expect(html).not.toContain("Descuentos otorgados:");
  });

  it("sin beneficios activos, o sin la lectura, no hay sección (RF-31 vale también para Colo) y la ficha sigue igual", () => {
    for (const b of [null, undefined, benefits({}, [])]) {
      const html = render({ benefits: b });
      expect(html).not.toContain(">Beneficios<");
      expect(html).toContain(">Turnos<");
      expect(html).toContain(">Conducta<");
    }
  });

  it("RF-26: un turno Asistió con descuento muestra base, descuento y final, y el detalle por beneficio; sin 'Estimado'", () => {
    const item = file({}).items[0]!;
    const price = {
      baseCents: 2_000_000,
      finalCents: 1_700_000,
      totalPercent: 15,
      estimated: false,
      discounts: [{ label: "Corte n.º 10", percent: 15, amountCents: 300_000 }],
    };
    const html = render({ items: [{ ...item, finalPriceCents: 1_700_000, price }] });
    const slot = html.slice(html.indexOf('data-slot="precio"'));
    expect(slot).toContain("Completo");
    expect(slot).toContain("$ 17.000");
    expect(slot).toContain("−15 %");
    expect(slot).toContain("Precio base");
    expect(slot).toContain("$ 20.000");
    expect(slot).toContain("Corte n.º 10 (15 %)");
    expect(slot).toContain("− $ 3.000");
    expect(slot).not.toContain("Estimado");
    expect(slot).toMatch(/<summary[^>]*min-h-\[52px\]/);
  });

  it("un turno sin descuento conserva la línea de la 008", () => {
    expect(render({ items: [{ ...file({}).items[0]!, price: null }] })).toMatch(/data-slot="precio"[^>]*>Completo · <span[^>]*>\$ 20\.000<\/span>/);
  });
});
