import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { benefitsSnapshot, type BenefitsSnapshot, type SnapshotInput } from "@/modules/pricing";
import { memoryLoyalty, seedBenefitRules, type MemoryVisit } from "@/modules/pricing/application/memory-loyalty";
import { instantAt, localDate } from "@/shared/kernel";
import { BenefitsCard, benefitsVisible, type BenefitsPerson } from "./BenefitsCard";

// Spec 009, T6: «Tus beneficios» de Inicio (RF-27 a RF-31). Hoy es el miércoles 20/1/2027 (hora de Buenos Aires).
const NOW = instantAt(localDate("2027-01-20"), 720);
const ME = "00000000-0000-4000-8000-000000000001";
const TOMI = "00000000-0000-4000-8000-000000000002";
const vos: BenefitsPerson = { customerId: ME, name: "Vos", isSelf: true };
const tomi: BenefitsPerson = { customerId: TOMI, name: "Tomi", isSelf: false };
const at = (day: string) => instantAt(localDate(day), 600);
const visits = (customerId: string, ...days: string[]): MemoryVisit[] => days.map((d) => ({ customerId, start: at(d) }));
const JAN3 = ["2027-01-04", "2027-01-11", "2027-01-18"];

const snap = (vs: MemoryVisit[] = [], who: SnapshotInput[] = [{ customerId: ME, earns: true, birthday: null }], rules = seedBenefitRules()): Promise<BenefitsSnapshot> =>
  benefitsSnapshot(memoryLoyalty({ rules, visits: vs }).data, who, NOW);
const render = (snapshot: BenefitsSnapshot | null, props: Partial<Parameters<typeof BenefitsCard>[0]> = {}) =>
  renderToStaticMarkup(<BenefitsCard snapshot={snapshot} people={[vos]} now={NOW} {...props} />);
/** El texto que se ve: sin íconos, sin etiquetas y sin los comentarios que React deja entre textos. */
const text = (markup: string) =>
  markup
    .replace(/<svg.*?<\/svg>/g, "")
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("Tus beneficios: las barras (RF-27, RF-28)", () => {
  it("«3 de 4 cortes este mes» con el aviso del próximo corte, y «7 de 10 cortes»", async () => {
    const markup = render(await snap([...visits(ME, "2026-10-05", "2026-10-12", "2026-11-02", "2026-11-09"), ...visits(ME, ...JAN3)]));
    const t = text(markup);
    expect(t).toContain("Tus beneficios");
    expect(t).toContain("4.º corte del mes · 10 % de descuento 3 de 4");
    expect(markup).toContain('aria-label="Progreso: 3 de 4 cortes este mes"');
    expect(t).toContain("Aplica en tu próximo corte este mes");
    expect(t).toContain("Tu próximo corte tiene 10 % de descuento.");
    expect(t).toContain("Corte n.º 10 · 15 % de descuento 7 de 10");
    expect(markup).toContain('aria-label="Progreso: 7 de 10 cortes"');
    expect(t).toContain("Te faltan 3 cortes.");
  });

  it("sin visitas: «0 de 4» y la invitación a empezar", async () => {
    const markup = render(await snap());
    expect(text(markup)).toContain("0 de 4");
    expect(text(markup)).toContain("Con tu primer corte este mes empezás a sumar.");
    expect(markup).toContain('aria-label="Progreso: 0 de 4 cortes este mes"');
  });

  it("las barras se leen como texto: cada una con su aria-label «N de M» y la cifra visible oculta a los lectores", async () => {
    const markup = render(await snap(visits(ME, ...JAN3)));
    expect(markup.match(/role="img" aria-label="Progreso: [^"]+"/g)).toEqual([
      'role="img" aria-label="Progreso: 3 de 4 cortes este mes"',
      'role="img" aria-label="Progreso: 3 de 10 cortes"',
    ]);
    expect(markup).toMatch(/<p aria-hidden="true" class="[^"]*cifra[^"]*">3 de 4<\/p>/);
  });

  it("completó las del mes: lo dice y cuándo vuelve a empezar (RF-28)", async () => {
    const markup = render(await snap(visits(ME, "2027-01-04", "2027-01-11", "2027-01-14", "2027-01-18")));
    expect(text(markup)).toContain("4 de 4");
    expect(text(markup)).toContain("Completaste los 4 cortes de este mes. Vuelve a empezar el 1 de febrero.");
    expect(text(markup)).not.toContain("Aplica en tu próximo corte este mes");
  });

  it("RF-30, caso 8: pasado el 1.º del mes, con la pantalla abierta, el mes da «0 de 4» y «7 de 10» no cambia; sin pedir nada", async () => {
    const s = await snap(visits(ME, "2026-10-05", "2026-10-12", "2026-11-02", "2026-11-09", "2026-12-07", ...JAN3));
    const before = text(render(s, { now: instantAt(localDate("2027-01-31"), 23 * 60 + 59) }));
    expect(before).toContain("3 de 4");
    expect(before).toContain("8 de 10");
    const after = text(render(s, { now: instantAt(localDate("2027-02-01"), 0) }));
    expect(after).toContain("0 de 4");
    expect(after).toContain("8 de 10");
    expect(after).not.toContain("3 de 4");
    expect(after).toContain("Con tu primer corte este mes empezás a sumar.");
  });

  it("un beneficio apagado no se muestra (RF-3)", async () => {
    const rules = seedBenefitRules().map((r) => (r.kind === "every_nth" ? { ...r, active: false } : r));
    const t = text(render(await snap(visits(ME, ...JAN3), undefined, rules)));
    expect(t).toContain("4.º corte del mes");
    expect(t).not.toContain("Corte n.º 10");
  });
});

describe("Tus beneficios: el cumpleaños con los textos de RF-29", () => {
  const withBirthday = (birthday: { day: number; month: number } | null, vs: MemoryVisit[] = []) => snap(vs, [{ customerId: ME, earns: true, birthday }]);
  const row = (markup: string) => text(markup.slice(markup.indexOf("Cumpleaños ·")));

  it("sin cumpleaños cargado: «Sin cargar» y el enlace «Cargá tu cumpleaños en tu Perfil» de 52 px", async () => {
    const markup = render(await withBirthday(null));
    expect(row(markup)).toContain("Cumpleaños · 15 % de descuento Sin cargar Cargá tu cumpleaños en tu Perfil");
    const anchor = markup.match(/<a [^>]*href="\/perfil"[^>]*>/)![0];
    expect(anchor).toContain("min-h-[52px]");
  });

  it("esperando: «Pronto» con las fechas de la ventana («del 9 al 15 de marzo»)", async () => {
    const markup = render(await withBirthday({ day: 12, month: 3 }));
    expect(row(markup)).toContain("Pronto Tu corte de cumpleaños tiene 15 % de descuento del 9 al 15 de marzo.");
  });

  it("esperando con la ventana en dos meses: «del 30 de diciembre al 5 de enero»", async () => {
    const dec = instantAt(localDate("2026-12-10"), 720);
    const s = await benefitsSnapshot(memoryLoyalty().data, [{ customerId: ME, earns: true, birthday: { day: 2, month: 1 } }], dec);
    expect(row(render(s, { now: dec }))).toContain("Tu corte de cumpleaños tiene 15 % de descuento del 30 de diciembre al 5 de enero.");
  });

  it("con margen 0 la ventana es un solo día: «el 12 de marzo»", async () => {
    const rules = seedBenefitRules().map((r) => (r.kind === "birthday" ? { ...r, windowDays: 0 } : r));
    const s = await snap([], [{ customerId: ME, earns: true, birthday: { day: 12, month: 3 } }], rules);
    expect(row(render(s))).toContain("Tu corte de cumpleaños tiene 15 % de descuento el 12 de marzo.");
  });

  it("en su ventana: «Disponible» hasta el último día, con el día de la semana («hasta el sábado 9»)", async () => {
    const jan5 = instantAt(localDate("2027-01-05"), 720);
    const s = await benefitsSnapshot(memoryLoyalty().data, [{ customerId: ME, earns: true, birthday: { day: 6, month: 1 } }], jan5);
    expect(row(render(s, { now: jan5 }))).toContain("Disponible Tu corte tiene 15 % de descuento hasta el sábado 9.");
  });

  it("ya usado: «Usado» y «Ya usaste el descuento de este cumpleaños»", async () => {
    const used = [{ customerId: ME, start: at("2027-01-19"), birthdayYear: 2027 }];
    const markup = render(await withBirthday({ day: 22, month: 1 }, used));
    expect(row(markup)).toContain("Usado Ya usaste el descuento de este cumpleaños.");
    expect(row(markup)).not.toContain("Disponible");
  });

  it("estado con ícono y palabra: el cumpleaños siempre lleva su chip", async () => {
    for (const birthday of [null, { day: 12, month: 3 }, { day: 22, month: 1 }]) {
      expect(render(await withBirthday(birthday))).toMatch(/bg-(neutro|ok)-fondo text-(neutro|ok)[^>]*><svg[^>]*aria-hidden="true"/);
    }
  });
});

describe("Tus beneficios: por persona (RF-9, RF-27)", () => {
  const both: SnapshotInput[] = [
    { customerId: ME, earns: true, birthday: null },
    { customerId: TOMI, earns: true, birthday: null },
  ];

  it("con una sola persona no hay título de persona; con varias, el nombre de cada una (con «Vos»)", async () => {
    const solo = render(await snap(visits(ME, ...JAN3)));
    expect(solo).not.toContain("<h3");
    const many = render(await snap(visits(ME, ...JAN3), both), { people: [vos, tomi] });
    expect(text(many)).toMatch(/Vos .*3 de 4.* Tomi .*0 de 4/);
    expect(many.match(/<h3[^>]*>[^<]*<\/h3>/g)).toEqual([expect.stringContaining("Vos"), expect.stringContaining("Tomi")]);
  });

  it("los cortes de una persona a cargo no suman al titular ni al revés (caso 22)", async () => {
    const t = text(render(await snap([...visits(ME, ...JAN3), ...visits(TOMI, "2027-01-05")], both), { people: [vos, tomi] }));
    expect(t).toMatch(/Vos .*3 de 4.* Tomi .*1 de 4/);
  });

  it("la persona a cargo se lee en tercera persona y con su nombre", async () => {
    const s = await snap(visits(TOMI, ...JAN3), [{ customerId: TOMI, earns: true, birthday: null }]);
    const t = text(render(s, { people: [tomi] }));
    expect(t).toContain("Aplica en su próximo corte este mes");
    expect(t).toContain("El próximo corte de Tomi tiene 10 % de descuento.");
    expect(t).toContain("Le faltan 7 cortes.");
    expect(t).not.toContain("Tu próximo");
  });

  it("el cumpleaños de una persona a cargo nombra a quién es (sin enlace: no es su perfil)", async () => {
    const jan5 = instantAt(localDate("2027-01-05"), 720);
    const s = await benefitsSnapshot(memoryLoyalty().data, [{ customerId: TOMI, earns: true, birthday: { day: 6, month: 1 } }], jan5);
    expect(text(render(s, { people: [tomi], now: jan5 }))).toContain("Disponible El corte de Tomi tiene 15 % de descuento hasta el sábado 9.");
    const none = text(render(await snap([], [{ customerId: TOMI, earns: true, birthday: null }]), { people: [tomi] }));
    expect(none).toContain("Sin cargar Todavía no cargó su cumpleaños. Podés cargarlo en tu Perfil.");
    expect(render(await snap([], [{ customerId: TOMI, earns: true, birthday: null }]), { people: [tomi] })).not.toContain("<a ");
  });

  it("completó y usó, en tercera persona", async () => {
    const jan = instantAt(localDate("2027-01-20"), 720);
    const s = await snap([...visits(TOMI, "2027-01-04", "2027-01-11", "2027-01-14", "2027-01-18"), { customerId: TOMI, start: at("2027-01-19"), birthdayYear: 2027 }], [{ customerId: TOMI, earns: true, birthday: { day: 22, month: 1 } }]);
    const t = text(render(s, { people: [tomi], now: jan }));
    expect(t).toContain("Tomi completó los 4 cortes de este mes. Vuelve a empezar el 1 de febrero.");
    expect(t).toContain("Tomi ya usó el descuento de este cumpleaños.");
  });

  it("una persona que no está en la foto no muestra nada, y sin nadie con barras no hay tarjeta", async () => {
    const t = text(render(await snap(visits(ME, ...JAN3)), { people: [vos, { customerId: "", name: "Fulano", isSelf: false }] }));
    expect(t).not.toContain("Fulano");
    expect(render(await snap(), { people: [{ customerId: "", name: "Vos", isSelf: true }] })).toBe("");
  });
});

describe("Tus beneficios: invitado y sin beneficios (RF-31, casos 28 y 32)", () => {
  const guestPeople: SnapshotInput[] = [{ customerId: "", earns: false, birthday: null }];

  it("el invitado con beneficios activos ve solo la nota, sin barras", async () => {
    const markup = render(await snap([], guestPeople), { guest: true, people: [{ customerId: "", name: "Vos", isSelf: true }] });
    expect(text(markup)).toContain("Tus beneficios");
    expect(text(markup)).toContain("Como invitado no sumás cortes. Creá tu cuenta para empezar.");
    expect(markup).not.toContain('role="img"');
    expect(markup).not.toContain("Cumpleaños");
  });

  it("sin beneficios activos, nadie ve tarjeta ni nota: tampoco el invitado", async () => {
    const off = seedBenefitRules().map((r) => ({ ...r, active: false }));
    expect(render(await snap([], guestPeople, off), { guest: true })).toBe("");
    expect(render(await snap(visits(ME, ...JAN3), undefined, off))).toBe("");
  });

  it("si falló la lectura (sin foto), no hay tarjeta", () => {
    expect(render(null)).toBe("");
    expect(render(null, { guest: true })).toBe("");
  });
});

describe("Tus beneficios: diseño (DESIGN.md)", () => {
  it("no suma un botón rojo: Inicio ya tiene «Reservar turno»", async () => {
    const markup = render(await snap([], [{ customerId: ME, earns: true, birthday: null }]));
    expect(markup).not.toContain("bg-poste");
    expect(markup).not.toContain("<button");
  });

  it("la tarjeta es una sección con su título, las filas van en una chapa dividida por líneas", async () => {
    const markup = render(await snap(visits(ME, ...JAN3)));
    expect(markup).toMatch(/<section[^>]*aria-labelledby="titulo-beneficios"/);
    expect(markup).toMatch(/<h2 id="titulo-beneficios"[^>]*>Tus beneficios<\/h2>/);
    expect(markup).toContain("divide-y");
  });

  it("para Colo (ficha) habla en tercera persona y no ofrece enlaces", async () => {
    const markup = render(await snap(visits(ME, ...JAN3)), { audience: "colo", title: "Beneficios" });
    expect(text(markup)).toContain("Aplica en su próximo corte este mes");
    expect(text(markup)).toContain("Beneficios");
    expect(markup).not.toContain("<a ");
  });
});

describe("benefitsVisible: Inicio reparte el ancho solo si la tarjeta dibuja algo", () => {
  it("hay tarjeta con beneficios activos y alguien con barras, o con un invitado; no sin foto, sin reglas ni sin personas en la foto", async () => {
    const s = await snap(visits(ME, ...JAN3));
    expect(benefitsVisible(s, [vos])).toBe(true);
    expect(benefitsVisible(s, [{ customerId: "", name: "Vos", isSelf: true }])).toBe(false);
    expect(benefitsVisible(null, [vos])).toBe(false);
    expect(benefitsVisible(await snap([], [{ customerId: "", earns: false, birthday: null }]), [vos], true)).toBe(true);
    const off = seedBenefitRules().map((r) => ({ ...r, active: false }));
    expect(benefitsVisible(await snap([], undefined, off), [vos])).toBe(false);
    expect(benefitsVisible(await snap([], [{ customerId: "", earns: false, birthday: null }], off), [vos], true)).toBe(false);
  });

  it("y coincide con lo que la tarjeta dibuja", async () => {
    const s = await snap(visits(ME, ...JAN3));
    for (const people of [[vos], [{ customerId: "", name: "Vos", isSelf: true }], [vos, tomi]]) {
      expect(benefitsVisible(s, people)).toBe(render(s, { people }) !== "");
    }
  });
});
