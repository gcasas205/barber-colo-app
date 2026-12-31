import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { localDate } from "@/shared/kernel";
import { SELECTED } from "@/ui/selected";
import type { AgendaTurno } from "./AgendaDay";
import type { Charge } from "./charge-state";
import type { TurnoPrice } from "./turno-price";

vi.mock("./agenda-actions", () => ({}));
vi.mock("./confirm-actions", () => ({ keepTurnoAction: vi.fn(), releaseTurnoAction: vi.fn(), nudgeTurnoAction: vi.fn() }));
vi.mock("./manual-actions", () => ({ shareTurnoAction: vi.fn() }));
vi.mock("./attendance-actions", () => ({}));
const { TurnoItem, AgendaDay } = await import("./AgendaDay");

const day = localDate("2026-12-03");
const at = (hhmm: string) => new Date(`2026-12-03T${hhmm}:00-03:00`).getTime();
const turno = (over: Partial<AgendaTurno>): AgendaTurno => ({
  id: "a1",
  serviceName: "Corte",
  start: at("16:00"),
  end: at("16:30"),
  status: "reserved",
  tab: "upcoming",
  customerId: "c1",
  finalPriceCents: null,
  priceCents: 1_800_000,
  customer: { name: "Juan", nickname: null, phone: "+5491122334455", isGuest: true, holderName: null },
  isNew: false,
  origin: "customer",
  canDecide: false,
  nudge: null,
  canMark: false,
  canCorrect: false,
  ...over,
});
const render = (t: AgendaTurno, askRelease = false) => renderToStaticMarkup(<TurnoItem t={t} day={day} onChanged={() => {}} askRelease={askRelease} />);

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

// Spec 007, T7: estado, Mantener/Liberar y WhatsApp en la agenda (RF-6, RF-10, RF-17 a RF-20, RF-33).
describe("confirmación en la agenda (spec 007)", () => {
  it("RF-20: estado con ícono y palabra (Reservado, Confirmado, Sin confirmar)", () => {
    expect(render(turno({}))).toMatch(/<svg[\s\S]*?<\/svg>Reservado/);
    expect(render(turno({ status: "confirmed" }))).toContain("Confirmado");
    expect(render(turno({ status: "unconfirmed" }))).toContain("Sin confirmar");
  });

  it("Mantener y Liberar solo si Colo puede decidir (SinConfirmar antes del inicio)", () => {
    const can = render(turno({ status: "unconfirmed", canDecide: true }));
    expect(can).toMatch(/<button[^>]*>Mantener<\/button>/);
    expect(can).toMatch(/<button[^>]*>Liberar<\/button>/);
    const started = render(turno({ status: "unconfirmed", canDecide: false }));
    expect(started).not.toContain("Mantener");
    expect(started).not.toContain("Liberar");
  });

  it("RF-33: con ?liberar= abre la confirmación sin liberar", () => {
    const html = render(turno({ status: "unconfirmed", canDecide: true }), true);
    expect(html).toContain("¿Liberás el horario de las 16:00?");
    expect(html).toMatch(/<button[^>]*>Sí, liberar<\/button>/);
    expect(html).toMatch(/<button[^>]*>Volver<\/button>/);
  });

  it("RF-6 y RF-10: el botón de WhatsApp según `nudge`", () => {
    expect(render(turno({ nudge: "reminder", reachable: false }))).toContain("Recordar por WhatsApp");
    expect(render(turno({ nudge: "confirm", reachable: false }))).toContain("Pedir confirmación por WhatsApp");
    const none = render(turno({ nudge: null }));
    expect(none).not.toContain("Recordar por WhatsApp");
    expect(none).not.toContain("Pedir confirmación");
  });
});

// Spec 008, T6: pestañas con número, tarjetas con estado y enlace a la ficha (RF-22, RF-23, RF-28).
describe("pestañas de la agenda (spec 008)", () => {
  const renderDay = (turnos: AgendaTurno[], counts = { upcoming: 0, attended: 0, cancelled_or_no_show: 0 }, tab?: "attended") =>
    renderToStaticMarkup(<AgendaDay day={day} turnos={turnos} counts={counts} blocks={[]} onChanged={() => {}} initialTab={tab} />);

  it("tres pestañas accesibles con su número; abre en Próximos", () => {
    const html = renderDay([turno({})], { upcoming: 1, attended: 0, cancelled_or_no_show: 2 });
    expect(html).toContain('role="tablist"');
    expect(html).toMatch(/<button[^>]*role="tab"[^>]*aria-selected="true"[^>]*>Próximos<span[^>]*>1<\/span><\/button>/);
    expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*>Atendidos<span[^>]*>0<\/span>/);
    expect(html).toMatch(/>Cancelados y faltas<span[^>]*>2<\/span>/);
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain("Juan");
  });

  it("las tres pestañas entran en el ancho del celular: sin barra de desplazamiento y con 52 px o más de alto", () => {
    const html = renderDay([turno({})], { upcoming: 1, attended: 0, cancelled_or_no_show: 2 });
    const bar = html.match(/<div role="tablist"[^>]*class="([^"]*)"/)![1]!;
    expect(bar).toContain("grid-cols-3");
    expect(bar).not.toMatch(/overflow-x/);
    const tab = html.match(/<button[^>]*role="tab"[^>]*class="([^"]*)"/)![1]!;
    expect(tab).toContain("min-h-[64px]");
    expect(tab).not.toContain("whitespace-nowrap"); // el texto largo ('Cancelados y faltas') baja de línea, no se corta
  });

  it("caso 22: un día sin atendidos dice 'Atendidos 0' y, al abrirla, que todavía no hay", () => {
    const html = renderDay([turno({})], { upcoming: 1, attended: 0, cancelled_or_no_show: 0 }, "attended");
    expect(html).toContain("Todavía no hay turnos atendidos este día.");
    expect(html).not.toContain("Juan");
  });

  it("RF-23: Asistió muestra el precio final; un turno final no ofrece Mover ni Cancelar; RF-28: enlace a la ficha", () => {
    const html = render(turno({ status: "attended", tab: "attended", finalPriceCents: 2_000_000 }));
    expect(html).toContain("Asistió");
    expect(html).toContain("$ 20.000");
    expect(html).not.toContain(">Mover<");
    expect(html).not.toContain(">Cancelar<");
    expect(html).toMatch(/href="\/colo\/clientes\/c1"[^>]*>[\s\S]*?Ver ficha/);
    expect(render(turno({ status: "rejected", tab: "cancelled_or_no_show" }))).toContain("Rechazado");
    expect(render(turno({ status: "no_show", tab: "cancelled_or_no_show" }))).toContain("Faltó");
  });
});

// Spec 008, T7: "Ahora" y acciones de asistencia y aprobación (RF-1, RF-8, RF-13, RF-14, RF-24, RF-25, RF-32).
describe("acciones de asistencia (spec 008)", () => {
  const reds = (html: string) => (html.match(/<button[^>]*bg-poste[^>]*>/g) ?? []).length;

  it("RF-25: 'Ahora' arriba con Asistió como único botón rojo; el turno no se repite en la lista (D1)", () => {
    const t = turno({ canMark: true });
    const html = renderToStaticMarkup(
      <AgendaDay day={day} turnos={[t]} counts={{ upcoming: 1, attended: 0, cancelled_or_no_show: 0 }} blocks={[]} onChanged={() => {}} current="a1" />,
    );
    expect(html).toMatch(/<h2[^>]*>[\s\S]*?Ahora<\/h2>/);
    expect(reds(html)).toBe(1);
    expect(html).toMatch(/bg-poste[^>]*>[\s\S]*?Asistió<\/button>/);
    expect(html.match(/No vino/g)).toHaveLength(1);
    expect(reds(render(t))).toBe(0); // fuera de "Ahora" (por ejemplo, en un día pasado) Asistió es secundario
  });

  it("RF-1: sin empezar no ofrece marcar; RF-24: nunca 'Eliminar'", () => {
    const html = render(turno({ canMark: false }));
    expect(html).not.toContain("Asistió");
    expect(html).not.toContain("No vino");
    expect(html).not.toContain("Eliminar");
  });

  it("RF-8: 'Corregir' solo dentro de las 48 h", () => {
    expect(render(turno({ status: "attended", tab: "attended", canCorrect: true }))).toMatch(/<button[^>]*>Corregir<\/button>/);
    expect(render(turno({ status: "attended", tab: "attended", canCorrect: false }))).not.toContain("Corregir");
  });

  it("Por aprobar: Aprobar y Rechazar; con ?rechazar= abre el rechazo con motivo opcional sin rechazar (caso 23)", () => {
    const pending = turno({ status: "pending_approval" });
    const closed = render(pending);
    expect(closed).toContain("Por aprobar");
    expect(closed).toMatch(/<button[^>]*>Aprobar<\/button>/);
    expect(closed).toMatch(/<button[^>]*>Rechazar<\/button>/);
    const asked = renderToStaticMarkup(<TurnoItem t={pending} day={day} onChanged={() => {}} askReject />);
    expect(asked).toContain("¿Rechazás la reserva de las 16:00? Le avisamos a Juan.");
    expect(asked).toContain("Motivo (opcional)");
    expect(asked).toMatch(/<button[^>]*>Rechazar la reserva<\/button>/);
  });
});

// Pulido D (Colo): "Ahora" una sola vez, tarjeta compacta, esmalte en lugar de ámbar y pestañas con SELECTED.
describe("'Ahora' se muestra una sola vez (D1)", () => {
  const other = turno({ id: "a2", customerId: "c2", start: at("17:00"), end: at("17:30"), customer: { name: "Lucía", nickname: null, phone: null, isGuest: false, holderName: null } });
  const renderNow = (turnos: AgendaTurno[], counts: { upcoming: number; attended: number; cancelled_or_no_show: number }, tab?: "attended") =>
    renderToStaticMarkup(<AgendaDay day={day} turnos={turnos} counts={counts} blocks={[]} onChanged={() => {}} current="a1" initialTab={tab} />);

  it("el turno en curso sale solo en la chapa 'Ahora': la lista no repite su tarjeta ni sus botones", () => {
    const html = renderNow([turno({ canMark: true }), other], { upcoming: 2, attended: 0, cancelled_or_no_show: 0 });
    expect(html.match(/href="\/colo\/clientes\/c1"/g)).toHaveLength(1);
    expect(html.match(/href="\/colo\/clientes\/c2"/g)).toHaveLength(1);
    expect(html.match(/<\/svg> Asistió<\/button>/g)).toHaveLength(1);
  });

  it("los números de las pestañas no cambian y la lista dice dónde está el turno que falta (la cuenta y la lista cierran)", () => {
    const html = renderNow([turno({ canMark: true }), other], { upcoming: 2, attended: 0, cancelled_or_no_show: 0 });
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>Próximos<span[^>]*>2<\/span>/);
    expect(html).toContain("El turno de las 16:00 está arriba, en Ahora.");
  });

  it("si 'Ahora' es el único próximo, no dice que no hay turnos: lo señala", () => {
    const html = renderNow([turno({ canMark: true })], { upcoming: 1, attended: 0, cancelled_or_no_show: 0 });
    expect(html).toContain("El turno de las 16:00 está arriba, en Ahora.");
    expect(html).not.toContain("No hay turnos próximos este día.");
  });

  it("en otra pestaña no hay nota, y una pestaña realmente vacía sigue diciendo que no hay", () => {
    const attended = renderNow([turno({ canMark: true })], { upcoming: 1, attended: 0, cancelled_or_no_show: 0 }, "attended");
    expect(attended).not.toContain("está arriba, en Ahora.");
    expect(attended).toContain("Todavía no hay turnos atendidos este día.");
    const empty = renderToStaticMarkup(<AgendaDay day={day} turnos={[]} counts={{ upcoming: 0, attended: 0, cancelled_or_no_show: 0 }} blocks={[]} onChanged={() => {}} />);
    expect(empty).toContain("No hay turnos próximos este día.");
  });

  it("el aro de poste de 'Ahora' se dibuja con `ring` (la sombra de la chapa pisaba un `shadow-[inset…]`: nunca se veía) y solo esa tarjeta lo lleva", () => {
    const now = renderToStaticMarkup(<TurnoItem t={turno({ canMark: true })} day={day} onChanged={() => {}} isNow />);
    const list = render(turno({ canMark: true }));
    expect(now).toMatch(/<section[^>]*class="[^"]*ring-3 ring-inset ring-poste/);
    expect(now).not.toContain("shadow-[inset_0_0_0_3px");
    expect(list).not.toContain("ring-poste");
  });

  it("la tarjeta de 'Ahora' conserva Mover y Cancelar (antes solo los tenía la copia de la lista)", () => {
    const html = renderToStaticMarkup(<TurnoItem t={turno({ canMark: true })} day={day} onChanged={() => {}} isNow />);
    expect(html).toMatch(/<button[^>]*>Mover<\/button>/);
    expect(html).toMatch(/<button[^>]*>Cancelar<\/button>/);
  });
});

describe("tarjeta de turno compacta (D2)", () => {
  it("teléfono y 'Ver ficha' van juntos en una fila, los dos de 52 px (ninguna medida de 44 px)", () => {
    const html = render(turno({}));
    const row = html.match(/<div[^>]*data-slot="contacto"[^>]*>([\s\S]*?)<\/div>/)![1]!;
    expect(row).toContain("https://wa.me/");
    expect(row).toContain('href="/colo/clientes/c1"');
    expect(row.match(/min-h-\[52px\]/g)).toHaveLength(2);
    expect(html).not.toContain("min-h-[44px]");
  });

  it("sin celular, la fila queda solo con 'Ver ficha'", () => {
    const html = render(turno({ customer: { name: "Juan", nickname: null, phone: null, isGuest: false, holderName: null } }));
    const row = html.match(/<div[^>]*data-slot="contacto"[^>]*>([\s\S]*?)<\/div>/)![1]!;
    expect(row).not.toContain("wa.me");
    expect(row).toContain("Ver ficha");
  });

  it("el precio tiene su lugar propio (la 009 suma ahí el desglose) y el estado va arriba, junto a la hora", () => {
    const html = render(turno({}));
    expect(html).toMatch(/data-slot="precio"[^>]*>[\s\S]*?Corte[\s\S]*?\$ 18\.000/);
    const head = html.match(/<div[^>]*data-slot="encabezado"[^>]*>([\s\S]*?)<p class="flex flex-wrap items-center gap-2 text-\[18px\]/)![1]!;
    expect(head).toContain("16:00");
    expect(head).toContain("Reservado");
  });

  it("'Sin avisos' es la excepción y se nota; 'Recibe avisos' queda en voz baja (RF-36: una sola marca por cliente)", () => {
    const yes = render(turno({ reachable: true }));
    const no = render(turno({ reachable: false }));
    expect(yes.match(/<p[^>]*data-slot="avisos"[^>]*>/g)).toHaveLength(1);
    expect(yes.match(/<p[^>]*data-slot="avisos"[^>]*>/)![0]).not.toContain("font-bold");
    expect(yes).toMatch(/data-slot="avisos"[^>]*><svg[\s\S]*?<\/svg> Recibe avisos/);
    expect(no.match(/<p[^>]*data-slot="avisos"[^>]*>/g)).toHaveLength(1);
    expect(no.match(/<p[^>]*data-slot="avisos"[^>]*>/)![0]).toContain("font-bold");
    expect(no).toMatch(/data-slot="avisos"[^>]*><svg[\s\S]*?<\/svg> Sin avisos/);
  });

  it("'Sin cuenta' lleva ícono y palabra (no es un estado: sin pastilla); 'A cargo de' y 'Cargado por Colo' siguen", () => {
    const html = render(turno({ origin: "barber", customer: { name: "Pipo", nickname: null, phone: "+5491122334455", isGuest: true, holderName: "Laura" } }));
    expect(html).toMatch(/<svg[^>]*>[\s\S]*?<\/svg> Sin cuenta/);
    expect(html).toContain("A cargo de Laura");
    expect(html).toContain("Cargado por Colo");
  });
});

describe("esmalte para lo informativo y alerta para los errores (D3, D4)", () => {
  it("'Nuevo' va en esmalte con ícono y palabra, sin ámbar (el ámbar es de los estados de turno)", () => {
    const html = render(turno({ isNew: true }));
    expect(html).toMatch(/bg-esmalte-100[^"]*"[^>]*><svg[\s\S]*?<\/svg> ?Nuevo/);
    expect(html).not.toContain("var(--espera)");
  });

  it("los bloqueos del día son un aviso informativo en esmalte", () => {
    const html = renderToStaticMarkup(
      <AgendaDay day={day} turnos={[]} counts={{ upcoming: 0, attended: 0, cancelled_or_no_show: 0 }} blocks={[{ start: at("10:00"), end: at("12:00"), notice: "Feriado", allDay: false }]} onChanged={() => {}} />,
    );
    expect(html).toContain("Bloqueado de 10:00 a 12:00: Feriado");
    expect(html).toMatch(/aria-label="Bloqueos del día"[\s\S]*?bg-esmalte-100/);
    expect(html).not.toContain("espera");
  });

  it("la pestaña elegida usa SELECTED (anillo claro en oscuro) y las demás no; las tres miden 52 px o más", () => {
    const html = renderToStaticMarkup(<AgendaDay day={day} turnos={[]} counts={{ upcoming: 0, attended: 0, cancelled_or_no_show: 0 }} blocks={[]} onChanged={() => {}} />);
    const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*class="([^"]*)"/g)].map((m) => m[1]!);
    expect(tabs).toHaveLength(3);
    expect(tabs[0]).toContain(SELECTED);
    expect(tabs[1]).not.toContain("dark:ring-2");
    expect(tabs[2]).not.toContain("bg-esmalte");
    for (const t of tabs) expect(t).toMatch(/min-h-\[(5[2-9]|6\d)px\]/);
  });

  it("el borde de las pestañas y de las flechas de día es de control (4,28:1), no la línea divisoria", () => {
    const html = renderToStaticMarkup(<AgendaDay day={day} turnos={[]} counts={{ upcoming: 0, attended: 0, cancelled_or_no_show: 0 }} blocks={[]} onChanged={() => {}} />);
    expect(html.match(/<div role="tablist"[^>]*class="([^"]*)"/)![1]).toContain("var(--borde-control)");
  });
});

// Spec 009, T7 (RF-23, RF-26): el precio con sus descuentos en la tarjeta. Sin descuento queda la línea de siempre.
describe("precio con descuentos en la tarjeta (spec 009, RF-23 y RF-26)", () => {
  const fourth: TurnoPrice = {
    baseCents: 1_800_000,
    finalCents: 1_620_000,
    totalPercent: 10,
    estimated: true,
    discounts: [{ label: "4.º corte del mes", percent: 10, amountCents: 180_000 }],
  };

  it("un turno activo con descuento muestra el final, el porcentaje, 'Estimado' y el motivo de cada beneficio", () => {
    const html = render(turno({ price: fourth }));
    const s = html.slice(html.indexOf('data-slot="precio"'));
    expect(s).toContain("Corte");
    expect(s).toContain("$ 16.200");
    expect(s).toContain("−10 %");
    expect(s).toMatch(/<\/svg>Estimado/);
    expect(s).toContain("4.º corte del mes (10 %)");
    expect(s).toContain("Precio base");
    expect(s).toContain("$ 18.000");
    expect(s).toMatch(/Ver detalle/);
  });

  it("un turno Asistió con descuento muestra base, descuento y final, sin 'Estimado' (ya es lo cobrado)", () => {
    const html = render(turno({ status: "attended", tab: "attended", finalPriceCents: 1_620_000, price: { ...fourth, estimated: false } }));
    const s = html.slice(html.indexOf('data-slot="precio"'));
    expect(s).toContain("Precio base");
    expect(s).toContain("− $ 1.800");
    expect(s).toContain("$ 16.200");
    expect(s).not.toContain("Estimado");
  });

  it("sin descuento (o si falló la lectura) queda el precio base de siempre, sin chip ni detalle", () => {
    for (const html of [render(turno({})), render(turno({ price: null }))]) {
      expect(html).toMatch(/data-slot="precio"[^>]*>[\s\S]*?Corte[\s\S]*?\$ 18\.000/);
      expect(html).not.toContain("Estimado");
      expect(html).not.toContain("Ver detalle");
    }
  });

  it("el detalle es un <details> (anda sin JavaScript) y su disparador mide 52 px; no suma ningún botón rojo", () => {
    const html = render(turno({ price: fourth }));
    expect(html).toMatch(/<details[^>]*>\s*<summary[^>]*min-h-\[52px\]/);
    expect((html.match(/<button[^>]*bg-poste[^>]*>/g) ?? []).length).toBe(0);
  });
});

// Spec 009, T7 (RF-25, caso 39): el aviso "Cobrar" es del día entero, no de la tarjeta: queda arriba de "Ahora" y de las pestañas.
describe("aviso 'Cobrar' en la agenda (spec 009, RF-25)", () => {
  const charge: Charge = {
    turnoId: "a1",
    personName: "Juan",
    serviceName: "Corte",
    baseCents: 1_800_000,
    discountCents: 180_000,
    finalCents: 1_620_000,
    discounts: [{ label: "4.º corte del mes", percent: 10, amountCents: 180_000 }],
  };
  const attended = turno({ status: "attended", tab: "attended", finalPriceCents: 1_620_000 });
  const renderWith = (initialCharge: Charge | null, tab?: "attended") =>
    renderToStaticMarkup(
      <AgendaDay day={day} turnos={[attended]} counts={{ upcoming: 0, attended: 1, cancelled_or_no_show: 0 }} blocks={[]} onChanged={() => {}} current="otro" initialTab={tab} initialCharge={initialCharge} />,
    );

  it("el aviso va arriba de las pestañas, y se ve igual en cualquiera de ellas (el turno ya cambió de pestaña)", () => {
    for (const tab of [undefined, "attended" as const]) {
      const html = renderWith(charge, tab);
      expect(html).toContain("Cobrar");
      expect(html).toContain("$ 16.200");
      expect(html.indexOf('role="status"')).toBeGreaterThan(-1);
      expect(html.indexOf('role="status"')).toBeLessThan(html.indexOf('role="tablist"'));
    }
  });

  it("sin cobro no hay aviso, y con él sigue habiendo un solo botón rojo en toda la pantalla (el de Asistió de 'Ahora')", () => {
    expect(renderWith(null)).not.toContain("Cobrar");
    const withNow = renderToStaticMarkup(
      <AgendaDay day={day} turnos={[turno({ canMark: true })]} counts={{ upcoming: 1, attended: 0, cancelled_or_no_show: 0 }} blocks={[]} onChanged={() => {}} current="a1" initialCharge={charge} />,
    );
    expect((withNow.match(/<button[^>]*bg-poste[^>]*>/g) ?? []).length).toBe(1);
    expect(withNow.indexOf("Cobrar")).toBeLessThan(withNow.indexOf(">Ahora<"));
  });
});
