import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AppFrame } from "./AppFrame";
import { SectionNav } from "./SectionNav";

vi.mock("../_tema/ThemeControl", () => ({ ThemeControl: () => null }));
vi.mock("../avisos/BellSlot", () => ({ BellSlot: () => null }));
vi.mock("./SignOutForm", () => ({ SignOutForm: ({ children, className }: { children: React.ReactNode; className?: string }) => <form className={className}>{children}</form> }));

const SECTION_COUNT = 3;
const current = (html: string) => [...html.matchAll(/aria-current="page"[^>]*>(?:<span[^>]*>)?(?:<svg[\s\S]*?<\/svg>)(?:<\/span>)?([^<]+)/g)].map((m) => m[1]);

describe("secciones (spec 004c, RF-1 a RF-4)", () => {
  it("Colo: Agenda, Clientes y Ajustes; marcada la de la pantalla", () => {
    const html = renderToStaticMarkup(<SectionNav area="colo" current="/colo/clientes" variant="bar" />);
    expect(html).toContain('aria-label="Secciones"');
    for (const s of ["Agenda", "Clientes", "Ajustes"]) expect(html).toContain(s);
    expect(current(html)).toEqual(["Clientes"]);
  });

  it("cliente: Inicio, Reservar y Mi perfil, con sus direcciones de siempre", () => {
    const html = renderToStaticMarkup(<SectionNav area="cliente" current="/turnos" variant="rail" />);
    expect(html).toMatch(/href="\/turnos"[\s\S]*Inicio[\s\S]*href="\/reservar"[\s\S]*Reservar[\s\S]*href="\/perfil"[\s\S]*Mi perfil/);
    expect(current(html)).toEqual(["Inicio"]);
  });

  it("el marco tiene barra y riel, y la chapa dice la sección sin ser otro título", () => {
    const html = renderToStaticMarkup(
      <AppFrame area="colo" current="/colo/ajustes">
        <h1>Ajustes</h1>
      </AppFrame>,
    );
    expect(html.match(/aria-label="Secciones"/g)).toHaveLength(2);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toMatch(/letras-chapa[^>]*>Ajustes<\/p>/);
  });

  it("computadora: 'Salir' al pie del riel, una sola vez y lo último que hay en él; la barra del celular no lo lleva", () => {
    const html = renderToStaticMarkup(
      <AppFrame area="colo" current="/colo">
        <h1>Agenda</h1>
      </AppFrame>,
    );
    const rail = html.slice(html.indexOf("<aside"), html.indexOf("</aside>"));
    expect(rail.match(/Salir/g)).toHaveLength(1);
    expect(rail.indexOf("Salir")).toBeGreaterThan(rail.indexOf('aria-label="Secciones"'));
    expect(rail.endsWith("</form>")).toBe(true); // nada debajo de Salir (antes, un poste girando de adorno)
    expect(html.match(/Salir/g)).toHaveLength(1); // ni en la chapa ni en la barra inferior
  });

  it("el poste (DESIGN.md: solo en carga, confirmación y «Ahora») no gira de adorno en ninguna pantalla: solo hay barritas de carga escondidas", () => {
    for (const area of ["cliente", "colo"] as const) {
      const html = renderToStaticMarkup(
        <AppFrame area={area} current={area === "colo" ? "/colo" : "/turnos"}>
          <h1>x</h1>
        </AppFrame>,
      );
      const postes = [...html.matchAll(/class="(poste [^"]*)"/g)].map((m) => m[1]);
      expect(postes.length).toBeGreaterThan(0); // las barritas de carga de cada sección (riel y barra)
      for (const poste of postes) expect(poste).toContain("opacity-0");
    }
  });

  it("la barra inferior mide lo que dice DESIGN.md: 64 px más el área segura, con la variable de siempre y sin repetir la cuenta", () => {
    const html = renderToStaticMarkup(
      <AppFrame area="cliente" current="/turnos">
        <h1>Inicio</h1>
      </AppFrame>,
    );
    const bar = /<div class="([^"]*sticky bottom-0[^"]*)"/.exec(html)?.[1] ?? "";
    expect(bar).toContain("h-[var(--alto-barra)]");
    expect(html).not.toContain("env(safe-area-inset-bottom)");
  });

  it("el foco sobre el esmalte (riel, chapa, barra) es el claro: el rojo poste mide 2,12:1 ahí", () => {
    for (const area of ["cliente", "colo"] as const) {
      const html = renderToStaticMarkup(
        <AppFrame area={area} current={area === "colo" ? "/colo" : "/turnos"}>
          <h1>x</h1>
        </AppFrame>,
      );
      expect(html).not.toContain("outline-poste");
      const rail = html.slice(html.indexOf("<aside"), html.indexOf("</aside>"));
      expect(rail.match(/foco-esmalte/g)!.length).toBeGreaterThanOrEqual(2 + SECTION_COUNT); // logo, secciones y Salir
      expect(html).toMatch(/aria-label="El Colo, inicio" class="[^"]*foco-esmalte/);
    }
  });

  it("el logo de la chapa se toca con 52 px sin agrandarse (40 + 2 × 6 de zona de toque)", () => {
    const html = renderToStaticMarkup(
      <AppFrame area="cliente" current="/turnos">
        <h1>x</h1>
      </AppFrame>,
    );
    const logo = /aria-label="El Colo, inicio" class="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(logo).toMatch(/\brelative\b/);
    expect(logo).toContain("before:absolute");
    expect(logo).toContain("before:-inset-1.5");
  });

  it("primer elemento de la página: «Saltar al contenido», que aparece al enfocarlo y lleva a la pantalla (con el riel y la barra, el teclado cruza mucho antes)", () => {
    const html = renderToStaticMarkup(
      <AppFrame area="cliente" current="/turnos">
        <h1>x</h1>
      </AppFrame>,
    );
    const skip = /<div [^>]*lg:grid-cols[^>]*><a href="#contenido" class="([^"]*)"[^>]*>Saltar al contenido<\/a>/.exec(html)?.[1] ?? "";
    expect(skip).toContain("fixed"); // flotando: al enfocarlo no empuja el riel ni la pantalla
    expect(skip).toContain("-translate-y-[200%]"); // escondido arriba, sin display:none (si no, el teclado no lo alcanza)
    expect(skip).toContain("focus:translate-y-0");
    expect(skip).toContain("min-h-[52px]");
    expect(skip).toContain("foco-esmalte"); // aparece sobre la chapa de esmalte
    expect(html).toMatch(/<main id="contenido" tabindex="-1"/);
  });
});

describe("barra inferior (celular)", () => {
  const html = renderToStaticMarkup(<SectionNav area="cliente" current="/turnos" variant="bar" />);

  it("las etiquetas miden 14 px (el piso de DESIGN.md), no 13", () => {
    expect(html).toContain("text-[14px]");
    expect(html).not.toContain("text-[13px]");
  });

  it("cada sección mide 64 px de alto (la parte de la barra que no es área segura) y su foco es claro y hacia adentro", () => {
    expect(html.match(/min-h-\[64px\]/g)).toHaveLength(3);
    expect(html.match(/foco-esmalte focus-visible:outline-offset-\[-3px\]/g)).toHaveLength(3);
    expect(html).not.toContain("outline-poste");
  });
});
