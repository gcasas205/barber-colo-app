import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BenefitProgress } from "./BenefitProgress";

const html = renderToStaticMarkup;
/** El texto que se ve: sin íconos, sin etiquetas y sin los comentarios que React deja entre textos. */
const text = (markup: string) =>
  markup
    .replace(/<svg.*?<\/svg>/g, "")
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const TITLE = "4.º corte del mes · 10 % off";

describe("BenefitProgress: beneficios por cantidad", () => {
  it("en progreso: título, cifra «1 de 4», cuántos faltan y la barra con su texto alternativo", () => {
    const markup = html(<BenefitProgress status="progress" title={TITLE} done={1} total={4} />);
    expect(text(markup)).toBe(`${TITLE} 1 de 4 Te faltan 3 cortes.`);
    expect(markup).toContain('role="img" aria-label="Progreso: 1 de 4 cortes"');
  });

  it("la cifra visible no se repite para el lector de pantalla (la barra ya la dice)", () => {
    const markup = html(<BenefitProgress status="progress" title={TITLE} done={1} total={4} />);
    expect(markup).toMatch(/<p aria-hidden="true" class="[^"]*cifra[^"]*">1 de 4<\/p>/);
  });

  it("en progreso con uno solo por sumar, concuerda en singular", () => {
    expect(text(html(<BenefitProgress status="progress" title={TITLE} done={3} total={4} />))).toContain("Te falta 1 corte.");
  });

  it("vacío: invita a empezar, sin cifras de falta", () => {
    const markup = html(<BenefitProgress status="empty" title={TITLE} done={0} total={4} />);
    expect(text(markup)).toBe(`${TITLE} 0 de 4 Con tu primer corte empezás a sumar.`);
    expect(markup).toContain('aria-label="Progreso: 0 de 4 cortes"');
    expect(markup).not.toContain("bg-progreso ");
  });

  it("«aplica en tu próximo corte»: chip verde con ícono y palabra", () => {
    const markup = html(<BenefitProgress status="next" title={TITLE} done={3} total={4} />);
    expect(text(markup)).toBe(`${TITLE} 3 de 4 Aplica en tu próximo corte`);
    expect(markup).toMatch(/bg-ok-fondo text-ok[^>]*><svg[^>]*aria-hidden="true"[^>]*>.*<\/svg>Aplica en tu próximo corte<\/span>/);
    expect(text(markup)).not.toContain("Te faltan");
  });

  it("ya usado: chip neutro con palabra y la nota que mande la pantalla", () => {
    const markup = html(<BenefitProgress status="used" title={TITLE} done={4} total={4} note="Vuelve a empezar el 1 de febrero." />);
    expect(text(markup)).toBe(`${TITLE} 4 de 4 Ya lo usaste Vuelve a empezar el 1 de febrero.`);
    expect(markup).toMatch(/bg-neutro-fondo text-neutro[^>]*><svg/);
  });

  it("la nota de la pantalla reemplaza a la de siempre", () => {
    const markup = html(<BenefitProgress status="progress" title={TITLE} done={1} total={4} note="Contamos desde el 1 de enero." />);
    expect(text(markup)).toContain("Contamos desde el 1 de enero.");
    expect(text(markup)).not.toContain("Te faltan");
  });

  it("la unidad se puede cambiar (visitas, cortes, lo que sea)", () => {
    const markup = html(<BenefitProgress status="progress" title="Visita n.º 10" done={7} total={10} unit={{ one: "visita", many: "visitas" }} />);
    expect(text(markup)).toContain("Te faltan 3 visitas.");
    expect(markup).toContain('aria-label="Progreso: 7 de 10 visitas"');
  });

  it("con un solo casillero en total, el texto alternativo va en singular", () => {
    expect(html(<BenefitProgress status="empty" title="Primer corte" done={0} total={1} />)).toContain('aria-label="Progreso: 0 de 1 corte"');
  });

  it("el último casillero es el premio (estrella)", () => {
    expect(html(<BenefitProgress status="progress" title={TITLE} done={1} total={4} />)).toContain("<svg");
  });

  it("el título largo se parte en renglones y la cifra no se achica", () => {
    const markup = html(<BenefitProgress status="progress" title={"Corte n.º 10 ".repeat(12)} done={1} total={4} />);
    expect(markup).toContain("min-w-0 break-words");
    expect(markup).toContain("shrink-0");
  });

  it("modo compacto (ficha de Colo): menos relleno", () => {
    expect(html(<BenefitProgress status="empty" title={TITLE} done={0} total={4} />)).toContain("px-5 py-4");
    const compact = html(<BenefitProgress status="empty" title={TITLE} done={0} total={4} compact />);
    expect(compact).toContain("px-4 py-3");
    expect(compact).not.toContain("px-5 py-4");
  });

  it("no calcula reglas: el estado lo manda la pantalla, aunque los números digan otra cosa", () => {
    const markup = html(<BenefitProgress status="next" title="Corte n.º 10 · 15 % off" done={1} total={10} />);
    expect(text(markup)).toContain("Aplica en tu próximo corte");
  });
});

describe("BenefitProgress: cumpleaños", () => {
  const BIRTHDAY = "Cumpleaños · 15 % off";

  it("activo esta semana: ícono de regalo, chip verde con palabra y el detalle que mande la pantalla", () => {
    const markup = html(<BenefitProgress status="active" title={BIRTHDAY} note="Hasta el sáb 2." />);
    expect(text(markup)).toBe(`${BIRTHDAY} Activo esta semana Hasta el sáb 2.`);
    expect(markup.match(/<svg/g)).toHaveLength(2); // regalo + tilde del chip
    expect(markup).toContain("bg-ok-fondo text-ok");
    expect(markup).not.toContain('role="img"');
  });

  it("más adelante: chip neutro y la nota", () => {
    const markup = html(<BenefitProgress status="scheduled" title={BIRTHDAY} note="Se activa 3 días antes de tu cumpleaños." />);
    expect(text(markup)).toBe(`${BIRTHDAY} Más adelante Se activa 3 días antes de tu cumpleaños.`);
    expect(markup).toContain("bg-neutro-fondo text-neutro");
  });

  it("sin cumpleaños cargado: enlace de 52 px para cargarlo", () => {
    const markup = html(<BenefitProgress status="missing" title={BIRTHDAY} href="/perfil" />);
    const anchor = markup.match(/<a [^>]*>/)![0];
    expect(anchor).toContain('href="/perfil"');
    expect(anchor).toContain("min-h-[52px]");
    expect(text(markup)).toContain("Cargá tu cumpleaños");
    expect(markup).not.toContain("bg-ok-fondo");
  });
});

describe("BenefitProgress: cumpleaños con las palabras de la spec 009 (RF-29)", () => {
  const BIRTHDAY = "Cumpleaños · 15 % de descuento";

  it("la palabra del estado se puede mandar: «Disponible» y «Pronto» reemplazan a «Activo esta semana» y «Más adelante»", () => {
    const active = html(<BenefitProgress status="active" title={BIRTHDAY} stateLabel="Disponible" note="Tu corte tiene 15 % de descuento hasta el sábado 9." />);
    expect(text(active)).toBe(`${BIRTHDAY} Disponible Tu corte tiene 15 % de descuento hasta el sábado 9.`);
    expect(active).toContain("bg-ok-fondo text-ok");
    const scheduled = html(<BenefitProgress status="scheduled" title={BIRTHDAY} stateLabel="Pronto" />);
    expect(text(scheduled)).toBe(`${BIRTHDAY} Pronto`);
    expect(scheduled).toContain("bg-neutro-fondo text-neutro");
  });

  it("ya usado: chip neutro con ícono y la palabra «Usado»", () => {
    const markup = html(<BenefitProgress status="spent" title={BIRTHDAY} note="Ya usaste el descuento de este cumpleaños." />);
    expect(text(markup)).toBe(`${BIRTHDAY} Usado Ya usaste el descuento de este cumpleaños.`);
    expect(markup).toMatch(/bg-neutro-fondo text-neutro[^>]*><svg[^>]*aria-hidden="true"[^>]*>.*<\/svg>Usado<\/span>/);
    expect(markup.match(/<svg/g)).toHaveLength(2); // regalo + ícono del chip
  });

  it("sin cumpleaños cargado: chip «Sin cargar» y el enlace de 52 px con el texto que mande la pantalla", () => {
    const markup = html(<BenefitProgress status="missing" title={BIRTHDAY} href="/perfil" stateLabel="Sin cargar" linkLabel="Cargá tu cumpleaños en tu Perfil" />);
    expect(text(markup)).toBe(`${BIRTHDAY} Sin cargar Cargá tu cumpleaños en tu Perfil`);
    const anchor = markup.match(/<a [^>]*>/)![0];
    expect(anchor).toContain('href="/perfil"');
    expect(anchor).toContain("min-h-[52px]");
    expect(markup).toMatch(/bg-neutro-fondo text-neutro[^>]*><svg[^>]*aria-hidden="true"[^>]*>.*<\/svg>Sin cargar<\/span>/);
  });

  it("sin estado ni texto de enlace sigue como antes (no se rompe a quien ya lo usa)", () => {
    const markup = html(<BenefitProgress status="missing" title={BIRTHDAY} href="/perfil" />);
    expect(text(markup)).toBe(`${BIRTHDAY} Cargá tu cumpleaños`);
    expect(markup).not.toContain("bg-neutro-fondo");
  });

  it("sin enlace (Colo, o una persona a cargo) el texto del cumpleaños sin cargar queda como dato, con su chip", () => {
    const markup = html(<BenefitProgress audience="colo" status="missing" title={BIRTHDAY} href="/perfil" stateLabel="Sin cargar" />);
    expect(text(markup)).toBe(`${BIRTHDAY} Sin cargar Todavía no cargó su cumpleaños.`);
    expect(markup).not.toContain("<a ");
  });
});

describe("BenefitProgress: ningún estado depende solo del color", () => {
  it.each([
    ["next", <BenefitProgress key="n" status="next" title="t" done={3} total={4} />, "Aplica en tu próximo corte"],
    ["used", <BenefitProgress key="u" status="used" title="t" done={4} total={4} />, "Ya lo usaste"],
    ["active", <BenefitProgress key="a" status="active" title="t" />, "Activo esta semana"],
    ["scheduled", <BenefitProgress key="s" status="scheduled" title="t" />, "Más adelante"],
  ])("%s lleva ícono y palabra", (_status, element, word) => {
    const markup = html(element);
    expect(text(markup)).toContain(word);
    expect(markup).toMatch(new RegExp(`<svg[^>]*aria-hidden="true"[^>]*>.*</svg>${word}</span>`));
  });
});

describe("BenefitProgress: para Colo (ficha del cliente) habla en tercera persona", () => {
  it("cuenta, próximo y usado sin «tu»", () => {
    expect(text(html(<BenefitProgress audience="colo" status="progress" title={TITLE} done={1} total={4} />))).toContain("Le faltan 3 cortes.");
    expect(text(html(<BenefitProgress audience="colo" status="progress" title={TITLE} done={3} total={4} />))).toContain("Le falta 1 corte.");
    expect(text(html(<BenefitProgress audience="colo" status="empty" title={TITLE} done={0} total={4} />))).toContain("Con su primer corte empieza a sumar.");
    expect(text(html(<BenefitProgress audience="colo" status="next" title={TITLE} done={3} total={4} />))).toContain("Aplica en su próximo corte");
    expect(text(html(<BenefitProgress audience="colo" status="used" title={TITLE} done={4} total={4} />))).toContain("Ya lo usó");
  });

  it("sin cumpleaños cargado, Colo lo lee como dato: sin enlace aunque llegue un href", () => {
    const markup = html(<BenefitProgress audience="colo" status="missing" title="Cumpleaños · 15 % off" href="/perfil" />);
    expect(text(markup)).toContain("Todavía no cargó su cumpleaños.");
    expect(markup).not.toContain("<a ");
  });
});

describe("BenefitProgress: datos raros (harden)", () => {
  it("la cifra visible y la barra cuentan lo mismo aunque lleguen hechos de más o de menos", () => {
    const over = html(<BenefitProgress status="used" title={TITLE} done={9} total={4} />);
    expect(text(over)).toContain("4 de 4");
    expect(over).toContain('aria-label="Progreso: 4 de 4 cortes"');
    expect(text(html(<BenefitProgress status="empty" title={TITLE} done={-3} total={4} />))).toContain("0 de 4");
  });

  it("sin casilleros (total 0) no inventa una barra ni un «Te faltan 0»", () => {
    const markup = html(<BenefitProgress status="progress" title={TITLE} done={0} total={0} />);
    expect(markup).not.toContain('role="img"');
    expect(text(markup)).not.toContain("Te falta");
  });

  it("cumpleaños sin enlace (el cliente no tiene adónde ir): solo el texto", () => {
    const markup = html(<BenefitProgress status="missing" title="Cumpleaños · 15 % off" />);
    expect(text(markup)).toContain("Cargá tu cumpleaños");
    expect(markup).not.toContain("<a ");
  });
});
