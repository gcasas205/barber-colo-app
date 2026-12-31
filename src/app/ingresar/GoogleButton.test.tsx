import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GoogleButton, GoogleError, showsGoogleError } from "./GoogleButton";

// Spec 011, T6: el botón de Google (RF-1, RNF-4) y el aviso de RF-4.

describe("botón «Entrar con Google» (spec 011, RF-1)", () => {
  const html = renderToStaticMarkup(<GoogleButton />);

  it("es un enlace a la ruta de ingreso, no un formulario ni un botón (DT-1: navegación, anda sin JavaScript)", () => {
    expect(html).toMatch(/^<a [^>]*href="\/auth\/google"/);
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<button");
  });

  it("tiene el texto visible y el logo es decorativo (RNF-4)", () => {
    expect(html.replace(/<[^>]+>/g, "").trim()).toBe("Entrar con Google");
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });

  it("mide 52 px o más de alto y ocupa todo el ancho (RNF-4)", () => {
    expect(html).toContain("min-h-[52px]");
    expect(html).toContain("w-full");
  });

  it("sobre un cartel de esmalte, el foco es el claro de la casa (`foco-esmalte`); sobre porcelana, el rojo de siempre", () => {
    const onPlate = renderToStaticMarkup(<GoogleButton onEsmalte />);
    expect(onPlate).toContain("foco-esmalte");
    expect(html).not.toContain("foco-esmalte");
  });

  it("la «G» queda sobre blanco aunque el tema sea oscuro (regla de marca de Google)", () => {
    expect(html).toContain("bg-white");
    expect(html).not.toContain("bg-chapa");
  });

  it("no usa el rojo de la acción principal: el botón de Google lleva los colores de su marca, no los de la app (DESIGN.md)", () => {
    expect(html).not.toContain("bg-poste");
  });

  it("el texto se puede cambiar: «Crear cuenta con Google» (RF-11)", () => {
    const own = renderToStaticMarkup(<GoogleButton label="Crear cuenta con Google" />);
    expect(own.replace(/<[^>]+>/g, "").trim()).toBe("Crear cuenta con Google");
    expect(own).toContain('href="/auth/google"');
  });
});

describe("aviso del ingreso con Google (spec 011, RF-4)", () => {
  it("solo se muestra con ?error=google", () => {
    expect(showsGoogleError("google")).toBe(true);
    for (const other of [undefined, "", "otro", ["google"], ["google", "x"]]) expect(showsGoogleError(other)).toBe(false);
  });

  it("dice «No pudimos entrar con Google. Probá de nuevo» y se anuncia como alerta", () => {
    const html = renderToStaticMarkup(<GoogleError />);
    expect(html).toContain('role="alert"');
    expect(html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).toBe("No pudimos entrar con Google Probá de nuevo.");
  });
});
