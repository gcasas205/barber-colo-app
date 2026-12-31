import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NO_CONNECTION } from "./attempt";

vi.mock("../ingresar/actions", () => ({ signOut: vi.fn(), signOutEverywhere: vi.fn() }));

const { SignOutForm, SignOutNotice } = await import("./SignOutForm");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("Salir (spec 002 RF-5, S-07)", () => {
  it("es un formulario con lo que le pongan adentro, sin ningún aviso mientras todo anda", () => {
    const html = renderToStaticMarkup(
      <SignOutForm className="mt-auto">
        <button type="submit">Salir</button>
      </SignOutForm>,
    );
    expect(html).toMatch(/^<form [^>]*class="mt-auto"/);
    expect(html).toContain("<button");
    expect(html).not.toContain("role=");
  });
});

describe("aviso de que no se pudo salir (se cortó la red)", () => {
  const error = { kind: "read", title: "No se pudo", message: NO_CONNECTION } as const;
  const html = renderToStaticMarkup(<SignOutNotice error={error} />);

  it("sin error no dibuja nada", () => {
    expect(renderToStaticMarkup(<SignOutNotice error={null} />)).toBe("");
  });

  it("se anuncia como alerta, con ícono y con palabras: dice qué pasó y qué hacer, sin nada técnico", () => {
    expect(html).toContain('role="alert"');
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(text(html)).toBe(`No pudimos cerrar la sesión ${NO_CONNECTION}`);
  });

  it("no ofrece otro botón: repetir es tocar Salir de nuevo (siempre seguro) y no suma un segundo botón en el riel", () => {
    expect(html).not.toContain("<button");
  });

  it("deja aire para el botón de abajo, y en una fila de flex (la franja de prueba) ocupa todo el ancho", () => {
    expect(html).toMatch(/class="[^"]*\bmb-3\b/);
    expect(html).toMatch(/class="[^"]*\bw-full\b/);
  });
});
