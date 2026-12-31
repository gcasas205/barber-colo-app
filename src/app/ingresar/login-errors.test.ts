import { describe, expect, it } from "vitest";
import { NO_CONNECTION } from "../_sesion/attempt";
import { loginErrorText, OFFLINE } from "./login-errors";

describe("textos de error del ingreso", () => {
  it("sin conexión dice 'probá de nuevo', no 'mirá si quedó guardado': entrar no guarda nada que mirar", () => {
    expect(loginErrorText(OFFLINE)).toBe(NO_CONNECTION);
    expect(loginErrorText(OFFLINE)).not.toMatch(/guardado/);
  });

  it("el resto sigue siendo el texto de siempre, y sin error no hay texto", () => {
    expect(loginErrorText("DEMO_UNAVAILABLE")).toContain("No pudimos ingresar con esa cuenta de prueba");
    expect(loginErrorText("RATE_LIMITED")).toBe("Esperá un rato y probá de nuevo.");
    expect(loginErrorText(undefined)).toBeUndefined();
  });
});
