import { describe, expect, it } from "vitest";
import { attempt, NO_CONNECTION } from "./attempt";

describe("acciones que pueden fallar por la red", () => {
  it("devuelve lo que devolvió la acción", async () => {
    expect(await attempt(async () => ({ ok: true }))).toEqual({ ok: true });
    expect(await attempt(async () => 0)).toBe(0); // un resultado "vacío" no es un fallo
  });

  it("si la acción lanza (se cortó la red), devuelve null en vez de tirar la pantalla", async () => {
    expect(
      await attempt(async () => {
        throw new TypeError("Failed to fetch");
      }),
    ).toBeNull();
  });

  it("el texto para la persona no es técnico", () => {
    expect(NO_CONNECTION).toBe("No hay conexión. Revisá tu internet y probá de nuevo.");
  });
});
