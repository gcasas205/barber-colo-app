import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AdminService, BenefitRule } from "@/modules/pricing";
import { NO_CONNECTION_SAVE } from "../../_sesion/attempt";
import { benefitError } from "./messages";

vi.mock("./actions", () => ({ saveBenefitAction: vi.fn(), setBenefitActiveAction: vi.fn() }));
const { BenefitCard, BenefitFormView, BenefitsSection, benefitDetail, sortBenefits, worstCase } = await import("./BenefitsSection");
const { SECTIONS } = await import("./SectionAnchors");

// Spec 009, T5b: Ajustes → Beneficios (RF-1 a RF-6, RNF-6). Marcado estático de cada estado: no hay DOM en los tests.
const text = (html: string) =>
  html
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

const rule = (over: Partial<BenefitRule> & Pick<BenefitRule, "id" | "kind">): BenefitRule => ({
  n: null,
  percent: 10,
  windowDays: null,
  active: true,
  ...over,
});
const MONTH = rule({ id: "a", kind: "nth_in_month", n: 4, percent: 10 });
const EVERY = rule({ id: "b", kind: "every_nth", n: 10, percent: 15 });
const BIRTHDAY = rule({ id: "c", kind: "birthday", percent: 15, windowDays: 3 });
const SEED = [MONTH, EVERY, BIRTHDAY];

const service = (over: Partial<AdminService> & Pick<AdminService, "name" | "priceCents">): AdminService => ({
  id: over.name,
  slug: over.name.toLowerCase(),
  position: 1,
  description: "",
  durationMinutes: 30,
  countsForBenefits: true,
  active: true,
  ...over,
});
const CORTE = service({ name: "Corte", priceCents: 18_000_00 });

const section = (rules: BenefitRule[], services: AdminService[] = [CORTE]) => renderToStaticMarkup(<BenefitsSection rules={rules} services={services} />);

describe("sección Beneficios: sin beneficios", () => {
  it("dice que no hay y ofrece agregar el primero; no hay línea de suma ni peor caso", () => {
    const t = text(section([]));
    expect(t).toContain("Todavía no hay beneficios. Agregá el primero.");
    expect(t).toContain("Agregar beneficio");
    expect(t).not.toContain("suman");
    expect(t).not.toContain("llega a");
  });
});

describe("sección Beneficios: con la semilla (RF-1)", () => {
  const html = section(SEED);
  const t = text(html);

  it("una tarjeta por beneficio, con su nombre y su descuento", () => {
    expect(html.match(/<li/g)).toHaveLength(3);
    expect(t).toContain("4.º corte del mes");
    expect(t).toContain("Corte n.º 10");
    expect(t).toContain("Cumpleaños");
    expect(t).toContain("10 % de descuento");
    expect(t).toContain("15 % de descuento");
    expect(t).toContain("15 % · 3 días antes y 3 después");
  });

  it("cada tarjeta lleva el chip Activo con ícono y palabra, y los botones Editar y Apagar", () => {
    expect(html.match(/<svg[^>]*aria-hidden="true"[^>]*>(?:(?!<\/svg>).)*<\/svg>Activo<\/span>/g)).toHaveLength(3);
    expect(html.match(/>Apagar<\/button>/g)).toHaveLength(3);
    expect(html.match(/Editar<\/button>/g)).toHaveLength(3);
    expect(t).not.toContain("Encender");
  });

  it("la línea fija de suma y el peor caso, calculado: 10 + 15 + 15 = 40 %, y un Corte de $ 18.000 sale $ 10.800", () => {
    expect(t).toContain("Los beneficios activos suman 40 %.");
    expect(t).toContain("Si un mismo corte cumple todos a la vez, el descuento llega a 40 %: un Corte de $ 18.000 sale $ 10.800.");
    expect(t).toContain("Si un turno cumple varios, los descuentos se suman.");
  });

  it("el formulario no está abierto hasta que se pide", () => {
    expect(html).not.toContain('role="radiogroup"');
    expect(html).not.toContain("Guardar cambios");
  });
});

describe("sección Beneficios: uno apagado", () => {
  const off = { ...EVERY, active: false };
  const html = section([MONTH, off, BIRTHDAY]);
  const t = text(html);

  it("muestra el chip Apagado con ícono y palabra, y el botón Encender", () => {
    expect(html.match(/<svg[^>]*aria-hidden="true"[^>]*>(?:(?!<\/svg>).)*<\/svg>Apagado<\/span>/g)).toHaveLength(1);
    expect(html.match(/>Encender<\/button>/g)).toHaveLength(1);
    expect(html.match(/>Apagar<\/button>/g)).toHaveLength(2);
  });

  it("la suma y el peor caso cuentan solo los activos (10 + 15 = 25 %)", () => {
    expect(t).toContain("Los beneficios activos suman 25 %.");
    expect(t).toContain("el descuento llega a 25 %: un Corte de $ 18.000 sale $ 13.500.");
  });

  it("los apagados van después de los activos", () => {
    expect(sortBenefits([off, BIRTHDAY, MONTH]).map((r) => r.id)).toEqual(["a", "c", "b"]);
  });
});

describe("sección Beneficios: todos apagados, o ningún servicio que sume", () => {
  it("con todos apagados no hay línea de suma ni peor caso (no hay nada activo que sumar)", () => {
    const t = text(section(SEED.map((r) => ({ ...r, active: false }))));
    expect(t).not.toContain("suman");
    expect(t).not.toContain("llega a");
    expect(t).toContain("Encender");
  });

  it("sin un servicio activo que sume, queda la suma y no el peor caso", () => {
    const t = text(section(SEED, [service({ name: "Claritos", priceCents: 70_000_00, countsForBenefits: false }), service({ name: "Corte", priceCents: 1_800_000, active: false })]));
    expect(t).toContain("Los beneficios activos suman 40 %.");
    expect(t).not.toContain("llega a");
  });
});

describe("worstCase: se calcula con settle sobre el primer servicio activo que suma", () => {
  it("usa el primero que se ofrece y suma (salta uno apagado y uno que no suma)", () => {
    const services = [
      service({ name: "Viejo", priceCents: 5_000_00, active: false }),
      service({ name: "Claritos", priceCents: 70_000_00, countsForBenefits: false }),
      service({ name: "Completo", priceCents: 20_000_00 }),
      CORTE,
    ];
    expect(worstCase(SEED, services)).toEqual({ totalPercent: 40, serviceName: "Completo", baseCents: 2_000_000, finalCents: 1_200_000 });
  });

  it("redondea cada descuento hacia abajo como settle, no el total (10 + 15 + 15 % de $ 33,33)", () => {
    // floor(3333 × 10 %) = 333; floor(3333 × 15 %) = 499 (dos veces): 1.331 de descuento y 2.002 final.
    // Redondear el 40 % junto daría floor(1333,2) = 1.333 y 2.000: no es lo que se cobra.
    expect(worstCase(SEED, [service({ name: "Raro", priceCents: 3333 })])).toMatchObject({ baseCents: 3333, finalCents: 2002 });
  });

  it("100 % deja el final en 0; sin activos o sin servicio, no hay peor caso", () => {
    expect(worstCase([rule({ id: "x", kind: "birthday", percent: 100, windowDays: 0 })], [CORTE])).toMatchObject({ totalPercent: 100, finalCents: 0 });
    expect(worstCase(SEED.map((r) => ({ ...r, active: false })), [CORTE])).toBeNull();
    expect(worstCase(SEED, [])).toBeNull();
  });
});

describe("benefitDetail: el renglón de la tarjeta", () => {
  it("de visitas: porcentaje de descuento", () => expect(benefitDetail(MONTH)).toBe("10 % de descuento"));
  it("cumpleaños: porcentaje y margen, en plural", () => expect(benefitDetail(BIRTHDAY)).toBe("15 % · 3 días antes y 3 después"));
  it("cumpleaños con 1 día de margen, en singular", () => expect(benefitDetail({ ...BIRTHDAY, windowDays: 1 })).toBe("15 % · 1 día antes y 1 después"));
  it("cumpleaños sin margen: solo ese día", () => expect(benefitDetail({ ...BIRTHDAY, windowDays: 0 })).toBe("15 % · solo el día del cumpleaños"));
});

describe("tarjeta: errores al apagar o encender", () => {
  it("un error de encender (suma pasada) aparece dentro de la tarjeta, con ícono y palabras", () => {
    const off = { ...BIRTHDAY, active: false };
    const html = renderToStaticMarkup(
      <BenefitCard rule={off} pending={false} error="Los beneficios activos no pueden sumar más de 100 %. Con este sumarían 110 %." onEdit={vi.fn()} onToggle={vi.fn()} />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(text(html)).toContain("No se guardó");
    expect(text(html)).toContain("Con este sumarían 110 %.");
  });

  it("mientras guarda, los botones quedan deshabilitados", () => {
    const html = renderToStaticMarkup(<BenefitCard rule={MONTH} pending onEdit={vi.fn()} onToggle={vi.fn()} />);
    expect(html.match(/<button[^>]*disabled/g)).toHaveLength(2);
  });
});

const view = (props: Partial<Parameters<typeof BenefitFormView>[0]> = {}) =>
  renderToStaticMarkup(
    <BenefitFormView
      title="Beneficio nuevo"
      isNew
      draft={{ kind: "nth_in_month", n: "", percent: "", windowDays: "" }}
      errors={{}}
      pending={false}
      netError={null}
      dirty={false}
      onChange={vi.fn()}
      onSave={vi.fn()}
      onCancel={vi.fn()}
      {...props}
    />,
  );

describe("formulario: beneficio nuevo (RF-2)", () => {
  const html = view();
  const t = text(html);

  it("deja elegir el tipo entre los tres de RF-1", () => {
    expect(html).toContain('role="radiogroup"');
    expect(t).toContain("Corte n.º N del mes");
    expect(t).toContain("Corte n.º N");
    expect(t).toContain("Cumpleaños");
    expect(html.match(/role="radio"/g)).toHaveLength(3);
  });

  it("de visitas: número de corte y descuento con sus límites, sin días de margen", () => {
    expect(t).toContain("Número de corte");
    expect(t).toContain("De 1 a 20.");
    expect(t).toContain("Descuento (%)");
    expect(t).toContain("De 1 a 100.");
    expect(t).not.toContain("Días de margen");
  });

  it("cumpleaños: días de margen (0 a 7), sin número de corte", () => {
    const b = text(view({ draft: { kind: "birthday", n: "", percent: "15", windowDays: "3" } }));
    expect(b).toContain("Días de margen");
    expect(b).toContain("De 0 a 7");
    expect(b).not.toContain("Número de corte");
  });

  it("los campos numéricos abren el teclado numérico y la barra dice Agregar", () => {
    expect(html.match(/inputMode="numeric"/g)).toHaveLength(2);
    expect(t).toContain("Agregar");
  });
});

describe("formulario: editar (el tipo no se cambia)", () => {
  const html = view({ title: "Editar 4.º corte del mes", isNew: false, draft: { kind: "nth_in_month", n: "4", percent: "10", windowDays: "" }, dirty: true });

  it("muestra el tipo como texto fijo, sin selector, y dice que no se puede cambiar", () => {
    expect(html).not.toContain('role="radiogroup"');
    expect(html).not.toContain('role="radio"');
    expect(text(html)).toContain("Tipo");
    expect(text(html)).toContain("Corte n.º N del mes");
    expect(text(html)).toContain("El tipo no se puede cambiar. Para otro tipo, agregá otro beneficio.");
  });

  it("trae los valores y la barra dice Guardar cambios", () => {
    expect(html).toMatch(/value="4"/);
    expect(html).toMatch(/value="10"/);
    expect(text(html)).toContain("Guardar cambios");
    expect(text(html)).toContain("Cambios sin guardar");
  });
});

describe("formulario: errores junto al campo y estados", () => {
  it("cada error va con su campo (aria-invalid y aria-describedby) y con ícono", () => {
    const html = view({
      errors: { n: "El número de corte tiene que estar entre 1 y 20.", percent: "El descuento tiene que estar entre 1 y 100 %." },
    });
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(2);
    expect(html.match(/aria-describedby=/g)).toHaveLength(2);
    expect(text(html)).toContain("El número de corte tiene que estar entre 1 y 20.");
    expect(text(html)).toContain("El descuento tiene que estar entre 1 y 100 %.");
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });

  it("el error general sale arriba de la barra como 'No se guardó'", () => {
    const t = text(view({ errors: { form: "No se pudo guardar. Probá de nuevo." } }));
    expect(t).toContain("No se guardó");
    expect(t).toContain("No se pudo guardar. Probá de nuevo.");
  });

  it("guardando: el botón dice 'Guardando…' y queda deshabilitado", () => {
    const html = view({ pending: true, dirty: true });
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Guardando…<\/button>/);
  });

  it("si se cortó la red, avisa que se mire si quedó guardado antes de repetir", () => {
    const html = view({ dirty: true, netError: { kind: "save", title: "No sabemos si se guardó", message: NO_CONNECTION_SAVE } });
    expect(html).toContain('role="alert"');
    expect(text(html)).toContain("mirá si quedó guardado antes de volver a intentarlo");
  });
});

describe("mensajes de error (RF-2)", () => {
  it.each([
    [{ code: "N_REQUIRED" }, "n", "El número de corte tiene que estar entre 1 y 20."],
    [{ code: "N_OUT_OF_RANGE" }, "n", "El número de corte tiene que estar entre 1 y 20."],
    [{ code: "PERCENT_OUT_OF_RANGE" }, "percent", "El descuento tiene que estar entre 1 y 100 %."],
    [{ code: "WINDOW_REQUIRED" }, "window", "Los días de margen van de 0 a 7."],
    [{ code: "WINDOW_OUT_OF_RANGE" }, "window", "Los días de margen van de 0 a 7."],
    [{ code: "DUPLICATE" }, "n", "Ya hay un beneficio activo igual."],
    [{ code: "TOTAL_OVER_100", total: 110 }, "percent", "Los beneficios activos no pueden sumar más de 100 %. Con este sumarían 110 %."],
    [{ code: "KIND_CHANGE" }, "form", "No se pudo guardar. Probá de nuevo."],
    [{ code: "N_NOT_ALLOWED" }, "form", "No se pudo guardar. Probá de nuevo."],
    [{ code: "WINDOW_NOT_ALLOWED" }, "form", "No se pudo guardar. Probá de nuevo."],
  ] as const)("%j se muestra en %s", (error, field, message) => {
    expect(benefitError(error, "nth_in_month")).toEqual({ field, text: message });
  });

  it("un duplicado de cumpleaños no tiene campo de número: va arriba, en el general", () => {
    expect(benefitError({ code: "DUPLICATE" }, "birthday")).toEqual({ field: "form", text: "Ya hay un beneficio activo igual." });
  });
});

describe("pantalla: anclas, 52 px y un solo botón rojo (DESIGN.md)", () => {
  it("Beneficios está en la barra de secciones, junto a Servicios", () => {
    const ids = SECTIONS.map(([id]) => id);
    expect(ids).toContain("beneficios");
    expect(ids.indexOf("beneficios")).toBe(ids.indexOf("servicios") + 1);
  });

  it("ningún control mide menos de 52 px y no hay botón rojo", () => {
    for (const html of [section(SEED), section([]), view(), view({ isNew: false, dirty: true })]) {
      expect(html).not.toContain("min-h-[44px]");
      const buttons = html.match(/<button\b[^>]*>/g) ?? [];
      expect(buttons.length).toBeGreaterThan(0);
      for (const b of buttons) expect(b, b).toContain("min-h-[52px]");
      expect(html).not.toContain("bg-poste text-white"); // el rojo poste lo guarda la acción principal de otra pantalla
    }
  });
});

describe("benefitDetail y sortBenefits no dependen del orden de llegada", () => {
  it("del mes, cada N cortes y cumpleaños; luego N", () => {
    const a = rule({ id: "1", kind: "every_nth", n: 5 });
    const b = rule({ id: "2", kind: "every_nth", n: 10 });
    expect(sortBenefits([BIRTHDAY, b, MONTH, a]).map((r) => r.id)).toEqual(["a", "1", "2", "c"]);
  });
});
