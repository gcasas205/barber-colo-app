import { describe, expect, it } from "vitest";
import { NO_CONNECTION_SAVE } from "./attempt";
import { errorText } from "./messages";

describe("errorText", () => {
  it("traduce los códigos de los casos de uso a textos de la spec", () => {
    expect(errorText("CREDENTIALS")).toBe("No pudimos ingresar. Revisá el correo y la contraseña.");
    expect(errorText("PHONE_TAKEN")).toMatch(/Si es tuyo, escribile a Colo/);
    expect(errorText("PHONE_FOREIGN")).toMatch(/no es de Argentina/);
  });
  it("spec 011: el aviso de Google (RF-4) y el teléfono que ya tiene cuenta (RF-12)", () => {
    expect(errorText("GOOGLE_FAILED")).toBe("No pudimos entrar con Google. Probá de nuevo.");
    expect(errorText("PHONE_HAS_ACCOUNT")).toBe("Ese teléfono ya tiene una cuenta. Entrá con Google.");
  });
  it("S-07: se cortó la red al enviar un formulario: se pide mirar si quedó guardado antes de repetir", () => {
    expect(errorText("NO_CONNECTION")).toBe(NO_CONNECTION_SAVE);
  });
  it("un código desconocido nunca se muestra tal cual", () => {
    expect(errorText("SQL_ERROR_23505")).toBe("No pudimos completar el pedido. Probá de nuevo.");
    expect(errorText(undefined)).toBeUndefined();
  });
});
