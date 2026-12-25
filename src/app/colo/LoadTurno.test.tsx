import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { localDate } from "@/shared/kernel";
import type { AgendaTurno } from "./AgendaDay";
import type { CustomerOption } from "./manual-types";

// Las acciones del servidor no se usan al dibujar (y no se pueden importar fuera del servidor).
vi.mock("./agenda-actions", () => ({}));
vi.mock("./manual-actions", () => ({ shareTurnoAction: vi.fn() }));
vi.mock("./confirm-actions", () => ({}));
vi.mock("./attendance-actions", () => ({}));
const { LoadTurnoView, emptyLoad, kindLabel } = await import("./LoadTurno");
const { TurnoItem } = await import("./AgendaDay");
const { SharePanel } = await import("./SharePanel");

// Spec 005, T7: "Cargar turno" y "Enviar por WhatsApp" en la agenda de Colo (RF-1 a RF-10).

const day = localDate("2026-12-03"); // jueves
const services = [
  { id: "1", name: "Corte", durationMinutes: 30, priceCents: 1_800_000 },
  { id: "3", name: "Claritos", durationMinutes: 120, priceCents: 7_000_000 },
];
const juan: CustomerOption = { id: "c9", kind: "guest", name: "Juan Pérez", nickname: null, phone: "+5491122334455", holderName: null };
const lucas: CustomerOption = { id: "c1", kind: "holder", name: "Lucas", nickname: "el de la moto", phone: "+5491138163491", holderName: null };
const tomi: CustomerOption = { id: "c3", kind: "dependent", name: "Tomi", nickname: null, phone: "+5491138163491", holderName: "Lucas" };
const at = (hhmm: string) => new Date(`2026-12-03T${hhmm}:00-03:00`).getTime();
const noop = () => {};
/** El botón rojo poste (no su hover). */
const RED = /(?<![\w:-])bg-poste(?![\w-])/g;
const on = {
  query: noop, pick: noop, newCustomer: noop, newField: noop, create: noop, changeCustomer: noop,
  service: noop, day: noop, start: noop, confirm: noop, close: noop, upcomingChanged: noop,
};
const render = (state: Partial<ReturnType<typeof emptyLoad>> = {}) =>
  renderToStaticMarkup(<LoadTurnoView state={{ ...emptyLoad(day), ...state }} services={services} today={day} on={on} />);

describe("Cargar turno: el cliente (RF-2 a RF-4)", () => {
  it("empieza buscando por nombre o celular, con la opción de cargar uno nuevo", () => {
    const html = render();
    expect(html).toContain("Cargar turno");
    expect(html).toContain("Buscar cliente");
    expect(html).toContain("Nombre o celular");
    expect(html).toContain("Cliente nuevo");
    expect(html).not.toContain("Servicio"); // primero el cliente
  });

  it("los encontrados con sobrenombre, tipo (cuenta, a cargo, sin cuenta) y celular", () => {
    const html = render({ query: "lu", results: [lucas, tomi, juan] });
    expect(html).toContain("el de la moto");
    expect(html).toContain("A cargo de Lucas");
    expect(html).toContain("Sin cuenta");
    expect(html).toContain("11 2233-4455");
    expect(html.match(/aria-label="Clientes encontrados"/g)).toHaveLength(1);
  });

  it("sin resultados lo dice y ofrece cargarlo", () => {
    const html = render({ query: "zz", results: [] });
    expect(html).toContain("No encontramos a nadie con eso.");
    expect(html).toContain("Cliente nuevo");
  });

  it("cliente nuevo: nombre y celular con ejemplo, y los errores junto a cada campo", () => {
    const html = render({ newCustomer: { name: "J", phone: "123", errors: { name: "El nombre tiene que tener entre 2 y 40 letras.", phone: "Revisá el número." }, existing: null } });
    expect(html).toContain("Nombre y apellido");
    expect(html).toMatch(/placeholder="Ej\.: 11 2345-6789"/);
    expect(html).toContain('inputMode="tel"');
    expect(html).toContain("El nombre tiene que tener entre 2 y 40 letras.");
    expect(html).toContain("Revisá el número.");
    expect(html).toContain("Guardar cliente");
  });

  it("RF-4 (caso 1): si el celular ya es de otro, lo muestra para elegirlo", () => {
    const html = render({ newCustomer: { name: "Juan", phone: "11 3816 3491", errors: {}, existing: lucas } });
    expect(html).toContain("Ese celular ya es de");
    expect(html).toContain("Elegir a el de la moto");
  });

  it("elegido el cliente, se ve quién es y se puede cambiar; aparecen los servicios", () => {
    const html = render({ customer: tomi });
    expect(html).toContain("Tomi");
    expect(html).toContain("A cargo de Lucas");
    expect(html).toContain("Cambiar");
    expect(html).not.toContain("Buscar cliente");
    expect(html).toContain("Corte");
    expect(html).toContain("Claritos");
  });
});

describe("Cargar turno: servicio y horario (RF-1)", () => {
  it("servicio con duración y precio; el elegido marcado", () => {
    const html = render({ customer: juan, serviceId: "3" });
    expect(html).toContain("2 h");
    expect(html).toContain("$ 70.000");
    expect(html).toMatch(/aria-pressed="true"[^>]*>[\s\S]{0,300}Claritos/);
  });

  it("solo los horarios libres, en 3 columnas, y el elegido marcado", () => {
    const html = render({ customer: juan, serviceId: "1", starts: [{ start: at("10:00"), label: "10:00" }, { start: at("16:00"), label: "16:00" }], start: at("16:00") });
    expect(html).toContain('aria-label="Horarios libres"');
    expect(html).toContain("grid-cols-3");
    expect(html).toMatch(/aria-pressed="true"[^>]*>16:00/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>10:00/);
  });

  it("sin horarios libres ese día, lo dice; mientras busca, lo avisa", () => {
    expect(render({ customer: juan, serviceId: "1", starts: [] })).toContain("Ese día no hay horarios libres para corte.");
    expect(render({ customer: juan, serviceId: "1", starts: null, loadingStarts: true })).toContain("Buscando horarios…");
  });

  it("si se cortó la red al buscar, lo dice (no 'No encontramos a nadie'); si se cortó al pedir horarios, ofrece Reintentar (no 'no hay horarios')", () => {
    const search = render({ query: "juan", results: null, searchFailed: true });
    expect(search).toContain("No hay conexión");
    expect(search).not.toContain("No encontramos a nadie");
    const starts = render({ customer: juan, serviceId: "1", starts: null, startsFailed: true });
    expect(starts).toContain("No se pudieron traer los horarios");
    expect(starts).toContain("No hay conexión");
    expect(starts).toContain("Reintentar");
    expect(starts).not.toContain("no hay horarios libres");
  });

  it("el día arranca en el de la agenda y no deja elegir días pasados", () => {
    const html = render({ customer: juan, serviceId: "1" });
    expect(html).toMatch(/type="date"[^>]*min="2026-12-03"|min="2026-12-03"[^>]*type="date"/);
    expect(html).toContain('value="2026-12-03"');
  });
});

describe("Cargar turno: resumen y resultado (RF-5, RF-7, RF-8)", () => {
  it("resumen con día, hora, servicio y precio; una sola acción principal", () => {
    const html = render({ customer: juan, serviceId: "1", starts: [{ start: at("16:00"), label: "16:00" }], start: at("16:00") });
    expect(html).toContain("Jueves 3 de diciembre");
    expect(html).toContain("16:00");
    expect(html).toContain("$ 18.000");
    expect(html).toContain("Cargar el turno");
    expect(html.match(RED)).toHaveLength(1);
  });

  it("si falla, lo dice arriba del botón", () => {
    const html = render({ customer: juan, serviceId: "1", starts: [], start: at("16:00"), error: "Ese horario ya no está libre. Elegí otro." });
    expect(html).toContain('role="alert"');
    expect(html).toContain("Ese horario ya no está libre. Elegí otro.");
  });

  it("RF-7 (caso 11): si ya tiene un turno, lo muestra con Mover y Cancelar y no sigue", () => {
    const upcoming: AgendaTurno = {
      id: "a1", customerId: "c1", tab: "upcoming", finalPriceCents: null, serviceName: "Corte", start: at("10:00"), end: at("10:30"), status: "reserved", priceCents: 1_800_000,
      customer: { name: "Juan Pérez", nickname: null, phone: "+5491122334455", isGuest: true, holderName: null }, isNew: false, origin: "barber", canDecide: false, nudge: null, canMark: false, canCorrect: false,
    };
    const html = render({ customer: juan, serviceId: "1", upcoming });
    expect(html).toContain("Juan Pérez ya tiene un turno");
    expect(html).toContain("Mover");
    expect(html).toContain("Cancelar");
    expect(html).not.toContain("Cargar el turno");
    expect(html).not.toContain("Horarios libres");
  });

  it("RF-8: turno cargado y Enviar por WhatsApp con el mensaje armado", () => {
    const text = "Hola Juan! Te anoté el turno con Colo: Corte, el jueves 3 de diciembre a las 16:00. Precio: $18.000.\nDesde acá lo podés ver, cambiar o cancelar: https://colo.test/t#tok";
    const href = `https://wa.me/5491122334455?text=${encodeURIComponent(text)}`;
    const html = render({ customer: juan, done: { start: at("16:00"), share: { href, text } } });
    expect(html).toContain("Turno cargado");
    expect(html).toContain(`href="${href.replace(/&/g, "&amp;")}"`);
    expect(html).toContain("Enviar por WhatsApp");
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("Desde acá lo podés ver"); // Colo ve qué le va a llegar
    expect(html).not.toContain("Buscar cliente");
    expect(html.match(RED)).toHaveLength(1);
  });
});

describe("tipo de cliente", () => {
  it("cuenta, a cargo de su titular o sin cuenta", () => {
    expect(kindLabel(lucas)).toBe("Cuenta");
    expect(kindLabel(tomi)).toBe("A cargo de Lucas");
    expect(kindLabel(juan)).toBe("Sin cuenta");
  });
});

describe("el mensaje para mandar (RF-8 a RF-10)", () => {
  it("sin celular, lo dice en lugar del botón", () => {
    const html = renderToStaticMarkup(<SharePanel share={{ href: null, text: "Hola Tomi!" }} />);
    expect(html).toContain("No tiene celular cargado");
    expect(html).not.toContain("wa.me");
  });
});

describe("tarjeta del turno en la agenda (RF-9, plan §5)", () => {
  const base: AgendaTurno = {
    id: "a1", customerId: "c1", tab: "upcoming", finalPriceCents: null, serviceName: "Corte", start: at("16:00"), end: at("16:30"), status: "reserved", priceCents: 1_800_000,
    customer: { name: "Juan Pérez", nickname: null, phone: "+5491122334455", isGuest: true, holderName: null }, isNew: false, origin: "barber", canDecide: false, nudge: null, canMark: false, canCorrect: false,
  };

  it("lo que cargó Colo dice \"Cargado por Colo\" y ofrece volver a mandar el mensaje", () => {
    const html = renderToStaticMarkup(<TurnoItem t={base} day={day} onChanged={noop} />);
    expect(html).toContain("Cargado por Colo");
    expect(html).toContain("Enviar por WhatsApp");
  });

  it("T9: un cliente sin cuenta dice \"Sin cuenta\", como en el buscador y en Clientes", () => {
    const html = renderToStaticMarkup(<TurnoItem t={base} day={day} onChanged={noop} />);
    expect(html).toContain("Sin cuenta");
    expect(html).not.toContain("Invitado");
  });

  it("lo que reservó el cliente, no", () => {
    const html = renderToStaticMarkup(<TurnoItem t={{ ...base, origin: "customer" }} day={day} onChanged={noop} />);
    expect(html).not.toContain("Cargado por Colo");
    expect(html).not.toContain("Enviar por WhatsApp");
  });
});
