import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { benefitsSnapshot, type BenefitsSnapshot, type SnapshotInput } from "@/modules/pricing";
import { memoryLoyalty, seedBenefitRules, type MemoryVisit } from "@/modules/pricing/application/memory-loyalty";
import { instantAt, localDate } from "@/shared/kernel";
import { InicioClient, type Person } from "./InicioClient";
import type { TurnoView } from "./turno-view";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
const actions = vi.hoisted(() => ({ cancelAction: vi.fn(), dismissNoticeAction: vi.fn(), confirmAction: vi.fn() }));
vi.mock("./actions", () => actions);

const NOW = new Date("2026-11-24T12:00:00-03:00").getTime();
const at = (hhmm: string) => new Date(`2026-11-26T${hhmm}:00-03:00`).getTime();
const turno = (customerId: string, customerName: string, isSelf: boolean, start: string): TurnoView => ({
  id: `t-${customerId}`, customerId, customerName, isSelf, serviceId: "1", serviceName: "Corte",
  start: at(start), end: at(start) + 30 * 60_000, status: "reserved", priceCents: 1_800_000, countsForBenefits: true, customerReschedules: 0, bookedAt: NOW - 3_600_000,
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

// Spec 009, T6: «Tus beneficios» y el estimado del próximo turno (RF-23, RF-27 a RF-31, RF-30).
describe("Inicio con beneficios (spec 009, T6)", () => {
  // Hoy es el miércoles 20/1/2027, 12:00 en Buenos Aires. La persona de la cuenta tiene 3 cortes en enero.
  const TODAY = instantAt(localDate("2027-01-20"), 720).getTime();
  const ME = "00000000-0000-4000-8000-000000000001";
  const TOMI = "00000000-0000-4000-8000-000000000002";
  const me: Person = { customerId: ME, name: "Vos", isSelf: true };
  const tomi: Person = { customerId: TOMI, name: "Tomi", isSelf: false };
  const day = (d: string, minute = 600) => instantAt(localDate(d), minute);
  const visits = (customerId: string, ...days: string[]): MemoryVisit[] => days.map((d) => ({ customerId, start: day(d) }));
  const JAN3 = ["2027-01-04", "2027-01-11", "2027-01-18"];
  const snap = (vs: MemoryVisit[], who: SnapshotInput[] = [{ customerId: ME, earns: true, birthday: null }], rules = seedBenefitRules()): Promise<BenefitsSnapshot> =>
    benefitsSnapshot(memoryLoyalty({ rules, visits: vs }).data, who, new Date(TODAY));
  const text = (markup: string) => markup.replace(/<svg.*?<\/svg>/g, "").replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const jan24 = day("2027-01-24");
  const mine = (over: Partial<TurnoView> = {}): TurnoView => ({
    ...turno(ME, "Martín", true, "16:00"), id: "t-me", start: jan24.getTime(), end: jan24.getTime() + 30 * 60_000, bookedAt: TODAY - 3_600_000, ...over,
  });
  const show = (benefits: BenefitsSnapshot | null, p: Partial<Parameters<typeof InicioClient>[0]> = {}) =>
    render({ people: [me], serverNow: TODAY, benefits, ...p });

  it("«Tus beneficios» va como segunda columna del grid de Inicio: después del turno y antes de «Reservar turno»", async () => {
    const html = show(await snap(visits(ME, ...JAN3)));
    const grid = html.indexOf("lg:grid-cols-2");
    const card = html.indexOf('aria-labelledby="titulo-beneficios"');
    expect(grid).toBeGreaterThan(-1);
    expect(card).toBeGreaterThan(grid);
    expect(card).toBeLessThan(html.indexOf("Reservar turno"));
    expect(text(html)).toContain("4.º corte del mes · 10 % de descuento 3 de 4");
  });

  it("con tarjeta, las chapas de turno van apiladas en la columna de la izquierda; sin tarjeta, el grid de siempre (dos turnos lado a lado)", async () => {
    const two = [turno(ME, "Martín", true, "16:00"), turno(TOMI, "Tomi", false, "16:30")];
    const withCard = show(await snap(visits(ME, ...JAN3)), { people: [me, tomi], turnos: two });
    expect(withCard).toMatch(/lg:grid-cols-2 lg:items-start"><div class="flex flex-col gap-7"><article/);
    const off = seedBenefitRules().map((r) => ({ ...r, active: false }));
    const noCard = show(await snap([], undefined, off), { people: [me, tomi], turnos: two });
    expect(noCard).toMatch(/lg:grid-cols-2 lg:items-start"><article/);
  });

  it("RF-30: con la pantalla abierta, pasada la medianoche del 1.º del mes, el mes da «0 de 4» sin pedir nada", async () => {
    const s = await snap(visits(ME, ...JAN3));
    expect(text(show(s, { serverNow: instantAt(localDate("2027-01-31"), 23 * 60 + 59).getTime() }))).toContain("3 de 4");
    const feb = text(show(s, { serverNow: instantAt(localDate("2027-02-01"), 0).getTime() }));
    expect(feb).toContain("0 de 4");
    expect(feb).toContain("3 de 10");
  });

  it("el próximo turno con descuento: precio base tachado («antes $ 18.000»), el final, «estimado» y el motivo", async () => {
    const html = show(await snap(visits(ME, ...JAN3)), { turnos: [mine()] });
    expect(html).toMatch(/<s[^>]*><span class="sr-only">antes <\/span>\$&nbsp;18\.000<\/s>|<s[^>]*><span class="sr-only">antes <\/span>\$ 18\.000<\/s>/);
    expect(text(html)).toMatch(/antes \$\s?18\.000 \$\s?16\.200 estimado/);
    expect(text(html)).toContain("10 % de descuento: 4.º corte de enero.");
    expect(text(html)).toContain("Se confirma cuando Colo marca tu turno.");
  });

  it("con varios descuentos dice el total y el motivo de cada uno", async () => {
    const nine = visits(ME, "2026-11-02", "2026-11-09", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", ...JAN3);
    const t = text(show(await snap(nine), { turnos: [mine()] }));
    expect(t).toMatch(/antes \$\s?18\.000 \$\s?13\.500 estimado/);
    expect(t).toContain("25 % de descuento: 4.º corte de enero (10 %) y corte n.º 10 (15 %).");
  });

  it("sin descuento, con un servicio que no suma o sin foto: solo el precio de siempre", async () => {
    const lonely = show(await snap(visits(ME, "2027-01-04")), { turnos: [mine()] });
    const noCount = show(await snap(visits(ME, ...JAN3)), { turnos: [mine({ countsForBenefits: false, priceCents: 7_000_000 })] });
    const noSnap = show(null, { turnos: [mine()] });
    for (const html of [lonely, noCount, noSnap]) {
      expect(html).not.toContain("antes");
      expect(html).not.toContain("estimado");
      expect(html).not.toContain("<s ");
    }
    expect(text(noCount)).toMatch(/\$\s?70\.000/);
    expect(text(lonely)).toMatch(/\$\s?18\.000/);
  });

  it("a una persona a cargo: el turno de Tomi con su propio estimado y el aviso nombra a Tomi", async () => {
    const s = await snap(visits(TOMI, ...JAN3), [
      { customerId: ME, earns: true, birthday: null },
      { customerId: TOMI, earns: true, birthday: null },
    ]);
    const html = show(s, { people: [me, tomi], turnos: [mine({ id: "t-tomi", customerId: TOMI, customerName: "Tomi", isSelf: false })] });
    expect(text(html)).toContain("antes $ 18.000 $ 16.200 estimado");
    expect(text(html)).toContain("Se confirma cuando Colo marca el turno de Tomi.");
    expect(text(html)).toMatch(/Vos .*0 de 4.* Tomi .*3 de 4/);
  });

  it("invitado con beneficios activos: solo la nota, sin barras ni estimado (RF-31, caso 32)", async () => {
    const guest: Person = { customerId: "", name: "Vos", isSelf: true };
    const html = show(await snap([], [{ customerId: "", earns: false, birthday: null }]), { people: [guest], guest: true, turnos: [mine({ customerId: "" })] });
    expect(text(html)).toContain("Como invitado no sumás cortes. Creá tu cuenta para empezar.");
    expect(html).not.toContain('role="img"');
    expect(html).not.toContain("antes");
  });

  it("sin beneficios activos o si falló la lectura, no hay tarjeta ni nota y Inicio sigue igual (casos 28 y 32)", async () => {
    const off = seedBenefitRules().map((r) => ({ ...r, active: false }));
    for (const html of [show(await snap(visits(ME, ...JAN3), undefined, off)), show(null), render({})]) {
      expect(html).not.toContain("Tus beneficios");
      expect(html).not.toContain("Como invitado");
      expect(html).toContain("Reservar turno");
    }
    expect(show(await snap([], [{ customerId: "", earns: false, birthday: null }], off), { guest: true })).not.toContain("Como invitado");
  });

  it("un solo botón rojo en la pantalla: «Reservar turno»; la tarjeta no suma ninguno", async () => {
    const html = show(await snap(visits(ME, ...JAN3)), { turnos: [] });
    expect(html.match(/bg-poste /g)).toHaveLength(1);
  });
});
