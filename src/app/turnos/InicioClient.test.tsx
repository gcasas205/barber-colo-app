import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { InicioClient, type Person } from "./InicioClient";
import type { TurnoView } from "./turno-view";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
const actions = vi.hoisted(() => ({ cancelAction: vi.fn(), dismissNoticeAction: vi.fn(), confirmAction: vi.fn() }));
vi.mock("./actions", () => actions);

const NOW = new Date("2026-11-24T12:00:00-03:00").getTime();
const at = (hhmm: string) => new Date(`2026-11-26T${hhmm}:00-03:00`).getTime();
const turno = (customerId: string, customerName: string, isSelf: boolean, start: string): TurnoView => ({
  id: `t-${customerId}`, customerId, customerName, isSelf, serviceId: "1", serviceName: "Corte",
  start: at(start), end: at(start) + 30 * 60_000, status: "reserved", priceCents: 1_800_000, customerReschedules: 0, bookedAt: NOW - 3_600_000,
  confirmationRequestedAt: null, lateConfirmed: false,
});
const vos: Person = { customerId: "c1", name: "Vos", isSelf: true };
const render = (p: Partial<Parameters<typeof InicioClient>[0]>) =>
  renderToStaticMarkup(<InicioClient name="Martín" turnos={[]} people={[vos]} notice={null} done={null} cancelId={null} serverNow={NOW} {...p} />);

describe("Inicio del cliente (spec 004c, RF-5 a RF-8)", () => {
  it("caso 1: sin turnos ni personas a cargo, saluda, lo dice y ofrece reservar", () => {
    const html = render({});
    expect(html).toContain("Hola, Martín");
    expect(html).toContain("No tenés turnos reservados.");
    expect(html).toMatch(/href="\/reservar"[^>]*>.*Reservar turno/);
  });

  it("caso 2: un invitado sin nombre: 'Hola'", () => {
    expect(render({ name: null })).toMatch(/<h1[^>]*>Hola<\/h1>/);
  });

  it("caso 3: titular con turno y dos hijos, uno con turno: dos chapas, uno sin turno y Reservar", () => {
    const html = render({
      people: [vos, { customerId: "c3", name: "Tomi", isSelf: false }, { customerId: "c4", name: "Juli", isSelf: false }],
      turnos: [turno("c1", "Martín", true, "16:00"), turno("c3", "Tomi", false, "16:30")],
    });
    expect(html).toContain('aria-label="Tu próximo turno"');
    expect(html).toContain('aria-label="Turno de Tomi"');
    expect(html).toContain("Jue 26 · 16:00");
    expect(html).toMatch(/aria-label="Juli"[\s\S]*Sin turno reservado/);
    expect(html).toContain("Reservar turno");
    expect(html).toContain('href="/reservar?cambiar=t-c1"');
  });

  it("caso 4: todos con turno, no ofrece reservar", () => {
    const html = render({ turnos: [turno("c1", "Martín", true, "16:00")] });
    expect(html).not.toContain("Reservar turno");
  });

  it("RF-12: al volver de Reservar, el mensaje sale de sus propios datos", () => {
    const html = render({
      people: [vos, { customerId: "c3", name: "Tomi", isSelf: false }],
      turnos: [turno("c3", "Tomi", false, "16:30")],
      done: { kind: "reserva", turnoId: "t-c3" },
    });
    expect(html).toContain("¡Listo! Reservaste el turno de Tomi.");
  });
});

describe("Inicio con ?cancelar= (spec 006, RF-38, casos 8 a 10)", () => {
  const NOW_LATE = new Date("2026-11-26T14:30:00-03:00").getTime();

  it("caso 8: abre la confirmación de cancelar de ese turno, sin cancelar al cargar", () => {
    const html = render({ turnos: [turno("c1", "Martín", true, "16:00")], cancelId: "t-c1" });
    expect(html).toContain("¿Cancelás el turno? El horario queda libre para otra persona.");
    expect(html).toContain("Sí, cancelar");
    expect(actions.cancelAction).not.toHaveBeenCalled();
  });

  it("caso 9: si es tarde, la advertencia de cancelación tarde de la 004", () => {
    const html = render({ turnos: [turno("c1", "Martín", true, "16:00")], cancelId: "t-c1", serverNow: NOW_LATE });
    expect(html).toContain("va a quedar registrado como cancelación tarde");
  });

  it("caso 10: un turno que no es de la sesión o que ya empezó no abre nada", () => {
    expect(render({ turnos: [turno("c1", "Martín", true, "16:00")], cancelId: "t-otro" })).not.toContain("Sí, cancelar");
    const started = new Date("2026-11-26T16:05:00-03:00").getTime();
    expect(render({ turnos: [turno("c1", "Martín", true, "16:00")], cancelId: "t-c1", serverNow: started })).not.toContain("Sí, cancelar");
  });
});


// Spec 007, T6: la tarjeta en cada estado de la confirmación (RF-11 a RF-15, RF-18).
describe("confirmación en Inicio (spec 007)", () => {
  const mine = (p: Partial<TurnoView>) => ({ ...turno("c1", "Martín", true, "16:00"), ...p });
  it("antes de la ventana: Reservado y a qué hora se pide", () => {
    const html = render({ turnos: [mine({})] });
    expect(html).toContain("Reservado");
    expect(html).toContain("Te pedimos que lo confirmes a las 15:00.");
  });

  it("ventana abierta: Confirmar hasta las 15:30", () => {
    const html = render({ turnos: [mine({ confirmationRequestedAt: at("15:00") })], serverNow: at("15:10") });
    expect(html).toMatch(/>Confirmar<\/button>/);
    expect(html).toContain("Tenés hasta las 15:30.");
  });

  it("vencida antes de que corra el reloj: ya muestra 'Voy igual'", () => {
    const html = render({ turnos: [mine({ confirmationRequestedAt: at("15:00") })], serverNow: at("15:30") });
    expect(html).toContain("Voy igual");
    expect(html).not.toMatch(/>Confirmar<\/button>/);
  });

  it("Sin confirmar: chip, Colo decide y 'Voy igual'; avisado, solo el texto", () => {
    const html = render({ turnos: [mine({ status: "unconfirmed", confirmationRequestedAt: at("15:00") })], serverNow: at("15:35") });
    expect(html).toContain("Sin confirmar");
    expect(html).toContain("Colo decide si lo mantiene");
    expect(html).toContain("Voy igual");
    const sent = render({ turnos: [mine({ status: "unconfirmed", lateConfirmed: true })], serverNow: at("15:35") });
    expect(sent).toContain("Le avisamos a Colo que vas igual.");
  });

  it("Confirmado: el chip, sin botón de confirmar", () => {
    const html = render({ turnos: [mine({ status: "confirmed" })], serverNow: at("15:10") });
    expect(html).toContain("Confirmado");
    expect(html).not.toContain("Confirmar</button>");
  });

  it("RF-18: Colo liberó el turno: aviso con la explicación, sin motivo", () => {
    const html = render({
      notice: { eventId: "9", kind: "released", serviceName: "Corte", fromStart: at("16:00"), toStart: null, reason: "", customerName: "Martín", isSelf: true },
    });
    expect(html).toContain("Colo liberó tu turno de Corte del jueves 26 de noviembre a las 16:00.");
    expect(html).toContain("No se confirmó a tiempo. Si querés, elegí otro horario.");
    expect(html).not.toContain("Motivo");
  });
});

// Spec 008, T8: Por aprobar y bloqueo en Inicio (RF-19, RF-29).
describe("Inicio con aprobación y bloqueo (spec 008)", () => {
  it("RF-29: un turno Por aprobar lleva la etiqueta y la explicación", () => {
    const html = render({ turnos: [{ ...turno("c1", "Martín", true, "16:00"), status: "pending_approval" }] });
    expect(html).toContain("Por aprobar");
    expect(html).toContain("Colo tiene que aprobarlo. Si no lo aprueba hasta 1 h antes, se cancela solo.");
  });

  it("RF-19: bloqueado: sin 'Reservar turno' y con el WhatsApp del local", () => {
    const html = render({ people: [{ ...vos, blocked: true }], whatsapp: "+5491138163491" });
    expect(html).not.toContain("Reservar turno");
    expect(html).toContain("Para reservar un turno, comunicate con Colo.");
    expect(html).toContain("https://wa.me/5491138163491");
  });

  it("caso 12 al revés: si solo la persona a cargo está bloqueada, el titular sigue reservando", () => {
    const tomi: Person = { customerId: "c3", name: "Tomi", isSelf: false, blocked: true };
    const html = render({ people: [vos, tomi], whatsapp: "+5491138163491" });
    expect(html).toContain("Reservar turno");
    expect(html).toContain("Para reservar un turno para Tomi, comunicate con Colo.");
  });
});

// Pulido C5 y foco: una sola acción llena por chapa, y el foco legible sobre el esmalte.
describe("acciones de la chapa del turno (pulido C5)", () => {
  const mine = (p: Partial<TurnoView>) => ({ ...turno("c1", "Martín", true, "16:00"), ...p });
  const change = (html: string) => html.match(/<a[^>]*href="\/reservar\?cambiar=t-c1"[^>]*>/)![0];
  const lateHtml = (over: Partial<TurnoView> = {}) => render({ turnos: [mine({ status: "unconfirmed", confirmationRequestedAt: at("15:00"), ...over })], serverNow: at("15:35") });

  it("sin nada que confirmar, «Cambiar horario» es el botón de la chapa", () => {
    for (const html of [render({ turnos: [mine({})] }), render({ turnos: [mine({ status: "confirmed" })], serverNow: at("15:10") })]) {
      expect(change(html)).toContain("bg-sobre-esmalte");
      expect(change(html)).not.toContain("underline");
    }
  });

  it("con «Confirmar» o «Voy igual» a la vista, «Cambiar horario» baja a enlace de texto: un solo botón lleno por chapa", () => {
    for (const html of [render({ turnos: [mine({ confirmationRequestedAt: at("15:00") })], serverNow: at("15:10") }), lateHtml()]) {
      expect(change(html)).toContain("underline");
      expect(change(html)).not.toContain("bg-sobre-esmalte");
      expect(html).toContain("Cambiar horario");
    }
  });

  it("si ya avisó «Voy igual», ya no hay botón lleno y «Cambiar horario» vuelve a ser botón", () => {
    expect(change(lateHtml({ lateConfirmed: true }))).toContain("bg-sobre-esmalte");
  });

  it("sobre el esmalte, el foco es el anillo claro (foco-esmalte): el rojo poste mide 2,12:1 ahí", () => {
    const html = render({ turnos: [mine({})] });
    expect(change(html)).toContain("foco-esmalte");
    expect(html).toMatch(/<button[^>]*foco-esmalte[^>]*>Cancelar turno<\/button>/);
    expect(change(html)).not.toContain("outline-poste");
  });

  it("sin turnos, dice qué hacer en vez de quedarse en la negativa", () => {
    const html = render({});
    expect(html).toContain("No tenés turnos reservados.");
    expect(html).toContain("Elegí el día y el horario, sin escribirle a Colo.");
  });

  it("pulido C6: el rango de horas va en cifras (sin el cero tachado del texto) igual que el día y el precio", () => {
    const html = render({ turnos: [mine({})] });
    expect(html).toMatch(/<span class="cifra">16:00 a 16:30<\/span>/);
  });
});
