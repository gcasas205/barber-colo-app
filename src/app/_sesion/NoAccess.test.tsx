import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/identity";

vi.mock("../_tema/ThemeControl", () => ({ ThemeControl: () => null }));
const { NoAccess } = await import("./NoAccess");

const none = { kind: "none" } as Actor;
const customer = { kind: "customer" } as Actor;

describe("pantalla de Colo abierta sin ser Colo (spec 002 RF-8)", () => {
  it("avisa con una alerta que no hay acceso, sin ningún dato", () => {
    const html = renderToStaticMarkup(<NoAccess actor={none} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("No tenés acceso a esta pantalla");
  });

  it("sin sesión ofrece Ingresar; con sesión de cliente, ir a los turnos", () => {
    expect(renderToStaticMarkup(<NoAccess actor={none} />)).toMatch(/<a [^>]*href="\/"[^>]*>Ingresar<\/a>/);
    expect(renderToStaticMarkup(<NoAccess actor={customer} />)).toMatch(/<a [^>]*href="\/turnos"[^>]*>Ir a los turnos<\/a>/);
  });

  it("el enlace se toca con 52 px, como todo enlace táctil (DESIGN.md)", () => {
    const link = /<a [^>]*class="([^"]*)"[^>]*>Ingresar<\/a>/.exec(renderToStaticMarkup(<NoAccess actor={none} />))?.[1] ?? "";
    expect(link).toContain("min-h-[52px]");
  });
});
