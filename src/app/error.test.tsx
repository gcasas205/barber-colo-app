import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import ErrorPage from "./error";

// B-08: la pantalla de error vale para cualquier pantalla (marcar una asistencia, guardar ajustes…), no solo para los horarios.
describe("pantalla de error", () => {
  const error = Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:5432 select * from app.customers"), { digest: "abc123" });
  const html = renderToStaticMarkup(<ErrorPage error={error} reset={vi.fn()} />);
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  it("el texto es neutro: no habla de horarios ni de ninguna pantalla en particular", () => {
    expect(text).toContain("Algo salió mal");
    expect(text).not.toMatch(/horarios/i);
  });

  it("no muestra detalles técnicos (mensaje, consulta, dirección ni digest)", () => {
    expect(html).not.toMatch(/ECONNREFUSED|10\.0\.0\.5|select \*|abc123/);
  });

  it("se anuncia como alerta y ofrece 'Probar de nuevo' y el WhatsApp de Colo como salida", () => {
    expect(html).toContain('role="alert"');
    expect(html).toMatch(/<button[^>]*>[^<]*Probar de nuevo<\/button>/);
    expect(text).toContain("escribile a Colo por WhatsApp");
  });
});
