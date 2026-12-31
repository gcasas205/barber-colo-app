import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({}));
const { AvisosCardView } = await import("./AvisosCard");

const noop = () => {};
const render = (p: Partial<Parameters<typeof AvisosCardView>[0]>) =>
  renderToStaticMarkup(
    <AvisosCardView state="can_activate" audience="customer" busy={false} message={null} dismissible={false} onActivate={noop} onTest={noop} onDisable={noop} onClose={noop} {...p} />,
  );

describe("tarjeta de avisos (spec 006, RF-2 a RF-10)", () => {
  it("RF-4, RF-5: ofrece 'Activar avisos' (no pide el permiso al abrir)", () => {
    const html = render({});
    expect(html).toContain("Activar avisos");
    expect(html).toContain("Colo");
  });

  it("Colo: el texto habla de sus clientes", () => {
    expect(render({ audience: "barber" })).toContain("cuando un cliente reserva, cancela o cambia");
  });

  it("RF-6: activados, con 'Probar aviso' y 'Desactivar'", () => {
    const html = render({ state: "active" });
    expect(html).toContain("Avisos activados en este celular");
    expect(html).toContain("Probar aviso");
    expect(html).toContain("Desactivar");
    expect(html).not.toContain("Activar avisos");
  });

  it("RF-2: iPhone sin instalar: cómo instalarla y por qué", () => {
    const html = render({ state: "install_ios" });
    expect(html).toContain("Compartir");
    expect(html).toContain("Agregar a inicio");
    expect(html).toContain("solo llegan con la app instalada");
    expect(html).not.toContain("Activar avisos");
  });

  it("RF-7: permiso bloqueado: cómo habilitarlo en Android y en iPhone, y que igual están en Avisos", () => {
    const html = render({ state: "denied" });
    expect(html).toContain("bloqueados");
    expect(html).toContain("Chrome");
    expect(html).toContain("iPhone");
    expect(html).toContain("en Avisos");
    expect(html).not.toContain("Activar avisos");
  });

  it("pulido C8: bloqueados, los pasos para habilitarlos van plegados (la tarjeta no empuja el contenido) y siguen estando", () => {
    const html = render({ state: "denied" });
    expect(html).toMatch(/<details[^>]*>\s*<summary[^>]*>[^<]*Cómo habilitarlos/);
    expect(html).toContain("Chrome");
    expect(html).toContain("iPhone");
  });

  it("pulido C8: el botón de cerrar mide 52 px, como todo lo táctil, y el título de la tarjeta 20 px", () => {
    const html = render({ dismissible: true });
    expect(html).toMatch(/<button[^>]*min-h-\[52px\][^>]*min-w-\[52px\]/);
    expect(html).not.toContain("min-h-[44px]");
    expect(html).toContain("text-[20px]");
  });

  it("RF-8: navegador sin push", () => {
    const html = render({ state: "unsupported" });
    expect(html).toContain("Este navegador no puede recibir avisos; los vas a ver acá, en Avisos");
    expect(html).not.toContain("<button");
  });

  it("caso 18: sin claves de push no muestra nada", () => {
    expect(render({ state: "off" })).toBe("");
  });

  it("RF-5: en Inicio y en la agenda se puede cerrar; en Mi perfil no", () => {
    expect(render({ dismissible: true })).toContain("Cerrar");
    expect(render({})).not.toContain("Cerrar");
  });

  it("muestra el resultado de la última acción y deshabilita los botones mientras trabaja", () => {
    const html = render({ state: "active", busy: true, message: "Te mandamos un aviso de prueba." });
    expect(html).toContain("Te mandamos un aviso de prueba.");
    expect(html).toMatch(/<button[^>]*disabled/);
  });
});
