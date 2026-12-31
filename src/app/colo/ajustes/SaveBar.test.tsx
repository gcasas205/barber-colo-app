import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NO_CONNECTION_SAVE } from "../../_sesion/attempt";
import { SaveBar } from "./SaveBar";

// S-07: si se corta la red al guardar un ajuste, la sección sigue con lo escrito y la barra lo avisa.
const bar = (props: Partial<Parameters<typeof SaveBar>[0]> = {}) =>
  renderToStaticMarkup(<SaveBar label="Guardar horarios" pending={false} saved={false} dirty onSave={vi.fn()} {...props} />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("barra de guardar de Ajustes", () => {
  it("sin errores, no muestra ninguna alerta", () => {
    expect(bar()).not.toContain('role="alert"');
  });

  it("con un error del servidor, lo muestra como siempre ('No se guardó')", () => {
    const t = text(bar({ error: "Revisá las franjas." }));
    expect(t).toContain("No se guardó");
    expect(t).toContain("Revisá las franjas.");
  });

  it("si se cortó la red, avisa que se mire si quedó guardado antes de repetir (con ícono y palabras)", () => {
    const html = bar({ netError: { kind: "save", title: "No sabemos si se guardó", message: NO_CONNECTION_SAVE } });
    expect(html).toContain('role="alert"');
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(text(html)).toContain("No sabemos si se guardó");
    expect(text(html)).toContain("mirá si quedó guardado antes de volver a intentarlo");
    expect(html).toMatch(/<button[^>]*>Guardar horarios<\/button>/); // el botón sigue ahí para reintentar, ya habiendo mirado
  });
});
