import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AppFrame } from "./AppFrame";
import { SectionNav } from "./SectionNav";

vi.mock("../_tema/ThemeControl", () => ({ ThemeControl: () => null }));
vi.mock("../avisos/BellSlot", () => ({ BellSlot: () => null }));
vi.mock("./SignOutForm", () => ({ SignOutForm: ({ children, className }: { children: React.ReactNode; className?: string }) => <form className={className}>{children}</form> }));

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

  it("computadora: 'Salir' al pie del riel, una sola vez, antes del poste; la barra del celular no lo lleva", () => {
    const html = renderToStaticMarkup(
      <AppFrame area="colo" current="/colo">
        <h1>Agenda</h1>
      </AppFrame>,
    );
    const rail = html.slice(html.indexOf("<aside"), html.indexOf("</aside>"));
    expect(rail.match(/Salir/g)).toHaveLength(1);
    expect(rail.indexOf("Salir")).toBeGreaterThan(rail.indexOf('aria-label="Secciones"'));
    expect(rail.indexOf("Salir")).toBeLessThan(rail.lastIndexOf("poste"));
    expect(html.match(/Salir/g)).toHaveLength(1); // ni en la chapa ni en la barra inferior
  });

  it("la barra inferior deja aire debajo (al menos 20 px, o la zona segura del iPhone si es mayor)", () => {
    const html = renderToStaticMarkup(
      <AppFrame area="cliente" current="/turnos">
        <h1>Inicio</h1>
      </AppFrame>,
    );
    expect(html).toContain("pb-[max(env(safe-area-inset-bottom),20px)]");
  });
});
