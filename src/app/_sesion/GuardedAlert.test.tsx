import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NO_CONNECTION, NO_CONNECTION_SAVE } from "./attempt";
import { GuardedAlert } from "./GuardedAlert";

const read = { kind: "read", title: "No se pudo", message: NO_CONNECTION } as const;
const save = { kind: "save", title: "No sabemos si se guardó", message: NO_CONNECTION_SAVE } as const;
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("aviso de que se cortó la red", () => {
  it("sin error, no dibuja nada", () => {
    expect(renderToStaticMarkup(<GuardedAlert error={null} />)).toBe("");
  });

  it("es una alerta anunciada, con ícono y con palabras (no solo color)", () => {
    const html = renderToStaticMarkup(<GuardedAlert error={read} />);
    expect(html).toContain('role="alert"');
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(text(html)).toBe(`No se pudo ${NO_CONNECTION}`);
  });

  it("al guardar, dice 'No sabemos si se guardó' y que se mire antes de repetir", () => {
    const t = text(renderToStaticMarkup(<GuardedAlert error={save} />));
    expect(t).toContain("No sabemos si se guardó");
    expect(t).toContain("mirá si quedó guardado antes de volver a intentarlo");
  });

  it("en una lectura ofrece 'Probar de nuevo' (52 px, sin botón rojo)", () => {
    const html = renderToStaticMarkup(<GuardedAlert error={read} onRetry={vi.fn()} />);
    expect(html).toMatch(/<button[^>]*>[^<]*Probar de nuevo<\/button>/);
    expect(html).toContain("min-h-[52px]");
    expect(html).not.toMatch(/(?<![\w:-])bg-poste(?![\w-])/);
  });

  it("al guardar NO ofrece reintentar: repetir sin mirar puede duplicar", () => {
    expect(renderToStaticMarkup(<GuardedAlert error={save} onRetry={vi.fn()} />)).not.toContain("Probar de nuevo");
  });

  it("sin onRetry, una lectura tampoco tiene botón", () => {
    expect(renderToStaticMarkup(<GuardedAlert error={read} />)).not.toContain("<button");
  });
});
