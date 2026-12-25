import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { localDate } from "@/shared/kernel";
import { AgendaDay, type AgendaTurno } from "./AgendaDay";
import { CargarTurno } from "./CargarTurno";
import { CustomerStep, DoneStep, SlotStep, SummaryStep, type ServiceOption } from "./CargarSteps";

vi.mock("./cargar-actions", () => ({
  searchCustomersAction: vi.fn(),
  createCustomerAction: vi.fn(),
  slotsAction: vi.fn(),
  loadTurnoAction: vi.fn(),
  shareTurnoAction: vi.fn(),
}));
vi.mock("./agenda-actions", () => ({ cancelTurnoAction: vi.fn(), moveTurnoAction: vi.fn(), freeStartsAction: vi.fn() }));

const services: ServiceOption[] = [
  { id: "1", name: "Corte", durationMinutes: 30, priceCents: 1_800_000 },
  { id: "3", name: "Claritos", durationMinutes: 120, priceCents: 7_000_000 },
];
const today = localDate("2026-12-03");
const customer = { id: "c2", label: "Juan Gómez", detail: "Sin cuenta · 11 5555-1234" };
const start = new Date("2026-12-03T16:00:00-03:00").getTime();
const noop = () => {};

describe("Cargar turno: la entrada (spec 005, T7)", () => {
  it("el botón está; la hoja no muestra nada hasta abrirla", () => {
    const html = renderToStaticMarkup(<CargarTurno services={services} today={today} onLoaded={noop} onGoTo={noop} />);
    expect(html).toContain("Cargar turno");
    expect(html).not.toContain("Paso 1 de 3");
    expect(html).toContain("<dialog");
  });

  it("sin servicios activos, no se puede cargar", () => {
    const html = renderToStaticMarkup(<CargarTurno services={[]} today={today} onLoaded={noop} onGoTo={noop} />);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>.*Cargar turno/);
  });
});

describe("paso 1: el cliente (RF-2, RF-3)", () => {
  it("un campo de búsqueda con su ayuda, y la opción de cliente nuevo", () => {
    const html = renderToStaticMarkup(<CustomerStep onPick={noop} />);
    expect(html).toContain("Buscar cliente");
    expect(html).toContain("Por nombre o por celular.");
    expect(html).toContain('type="search"');
    expect(html).toContain("Cliente nuevo");
    expect(html).not.toContain("Clientes encontrados");
  });
});

describe("paso 2: servicio y horario (RF-1)", () => {
  it("los servicios con su duración y precio, el día desde hoy y la espera de los horarios", () => {
    const html = renderToStaticMarkup(<SlotStep services={services} today={today} onPick={noop} onBack={noop} />);
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain("Corte");
    expect(html).toContain("30 min · $ 18.000");
    expect(html).toContain("120 min · $ 70.000");
    expect(html).toContain('min="2026-12-03"');
    expect(html).toContain('value="2026-12-03"');
    expect(html).toContain("Buscando horarios…");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Seguir/);
    expect(html).toContain("Volver");
  });

  it("atajos para hoy y mañana (hoy marcado), y el resumen de lo elegido fijo abajo con 'Seguir' (revisión del 2026-12-25)", () => {
    const html = renderToStaticMarkup(<SlotStep services={services} today={today} onPick={noop} onBack={noop} />);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Hoy</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Mañana</);
    expect(html).toContain("Otro día");
    expect(html).toContain("sticky bottom-0");
    expect(html).toContain("Corte · elegí un horario");
    expect(html.indexOf("sticky bottom-0")).toBeLessThan(html.indexOf(">Seguir<"));
  });

  it("el servicio elegido lleva tilde además del color (en oscuro el color solo casi no se ve)", () => {
    const html = renderToStaticMarkup(<SlotStep services={services} today={today} onPick={noop} onBack={noop} />);
    expect(html).toMatch(/aria-checked="true"[^>]*>.*<svg[^>]*aria-hidden="true"/);
    expect(html).toContain("dark:ring-sobre-esmalte-suave");
  });
});

describe("paso 3: el resumen (RF-5, RF-7)", () => {
  it("cliente, servicio, día y hora y precio; un solo botón rojo, que carga el turno", () => {
    const html = renderToStaticMarkup(<SummaryStep customer={customer} chosen={{ service: services[0]!, start }} onLoaded={noop} onGoTo={noop} onBack={noop} />);
    expect(html).toContain("Juan Gómez");
    expect(html).toContain("Sin cuenta · 11 5555-1234");
    expect(html).toContain("Jueves 3 de diciembre, 16:00");
    expect(html).toContain("$ 18.000");
    expect(html.match(/bg-poste /g)).toHaveLength(1);
    expect(html).not.toMatch(/ disabled=""/);
    expect(html).toMatch(/<button[^>]*bg-poste[^>]*>Cargar turno/);
  });
});

describe("paso final: el WhatsApp (RF-8, RF-10)", () => {
  const done = { ok: true as const, id: "a1", start, href: "https://wa.me/5491155551234?text=Hola", hasLink: true };

  it("con celular: el estado con ícono y palabra, el aviso del enlace y el botón de WhatsApp", () => {
    const html = renderToStaticMarkup(<DoneStep customer={customer} result={done} onClose={noop} />);
    expect(html).toMatch(/<p role="status"[^>]*>.*Turno cargado/);
    expect(html).toContain("El mensaje lleva el enlace");
    expect(html).toContain('href="https://wa.me/5491155551234?text=Hola"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("Enviar por WhatsApp");
  });

  it("cliente con cuenta: sin enlace, lo ve en su app", () => {
    const html = renderToStaticMarkup(<DoneStep customer={customer} result={{ ...done, hasLink: false }} onClose={noop} />);
    expect(html).toContain("Lo ve en su app");
    expect(html).not.toContain("lleva el enlace");
  });

  it("sin celular: lo dice y no hay botón de WhatsApp", () => {
    const html = renderToStaticMarkup(<DoneStep customer={customer} result={{ ...done, href: null }} onClose={noop} />);
    expect(html).toContain("No tiene celular cargado");
    expect(html).not.toContain("Enviar por WhatsApp");
  });
});

describe("la tarjeta del turno en la agenda (RF-9)", () => {
  const turno = (id: string, origin: AgendaTurno["origin"]): AgendaTurno => ({
    id,
    serviceName: "Corte",
    start,
    end: start + 30 * 60_000,
    status: "reserved",
    priceCents: 1_800_000,
    customer: { name: "Juan Gómez", nickname: null, phone: "+5491155551234", isGuest: true, holderName: null },
    isNew: false,
    origin,
  });
  const render = (turnos: AgendaTurno[]) => renderToStaticMarkup(<AgendaDay day={today} turnos={turnos} blocks={[]} onChanged={noop} />);

  it("el que cargó Colo lleva la marca y el botón para volver a mandar el mensaje", () => {
    const html = render([turno("a1", "barber")]);
    expect(html).toContain("Cargado por Colo");
    expect(html).toContain("Enviar por WhatsApp");
  });

  it("al cliente que cargó Colo lo rotula 'Sin cuenta'; al que reservó solo, 'Invitado'", () => {
    expect(render([turno("a1", "barber")])).toContain("Sin cuenta");
    expect(render([turno("a2", "customer")])).toContain("Invitado");
    expect(render([turno("a2", "customer")])).not.toContain("Sin cuenta");
  });

  it("el que sacó el cliente, no", () => {
    const html = render([turno("a2", "customer")]);
    expect(html).not.toContain("Cargado por Colo");
    expect(html).not.toContain("Enviar por WhatsApp");
  });

  it("mezclados: solo el de Colo", () => {
    const html = render([turno("a1", "barber"), turno("a2", "customer")]);
    expect(html.match(/Cargado por Colo/g)).toHaveLength(1);
    expect(html.match(/Enviar por WhatsApp/g)).toHaveLength(1);
  });
});
