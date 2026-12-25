import { describe, expect, it } from "vitest";
import { googleDisplayName } from "./google-name";
import { validateName } from "./profile";

// Spec 011, RF-10 y DT-6: el nombre que se guarda para una cuenta que llega de Google.

describe("googleDisplayName", () => {
  it("usa el nombre de Google tal cual si es válido (con tildes y espacios de más)", () => {
    expect(googleDisplayName("Juan Pérez", "juan@gmail.com")).toBe("Juan Pérez");
    expect(googleDisplayName("  María   José Álvarez ", "m@gmail.com")).toBe("María José Álvarez");
  });

  it("recorta a 40 letras, sin dejar un espacio al final", () => {
    const long = googleDisplayName("A".repeat(45), "a@gmail.com");
    expect(Array.from(long)).toHaveLength(40);
    expect(googleDisplayName(`${"x".repeat(39)} yyyy`, "a@gmail.com")).toBe("x".repeat(39));
  });

  it("cuenta letras, no unidades de texto: un emoji vale una", () => {
    const name = googleDisplayName("💈".repeat(45), "a@gmail.com");
    expect(Array.from(name)).toHaveLength(40);
    expect(validateName(name).ok).toBe(true);
  });

  it("cambia los saltos de línea y caracteres de control por un espacio", () => {
    expect(googleDisplayName("Juan\nPérez", "j@gmail.com")).toBe("Juan Pérez");
    expect(googleDisplayName("Juan\u0000\tPérez\u007f", "j@gmail.com")).toBe("Juan Pérez");
  });

  it("sin nombre (null, vacío, solo espacios o solo control): la parte del email antes de la @ (DT-6)", () => {
    expect(googleDisplayName("", "juan.perez@gmail.com")).toBe("juan.perez");
    expect(googleDisplayName(null, "juan.perez@gmail.com")).toBe("juan.perez");
    expect(googleDisplayName(undefined, "juan.perez@gmail.com")).toBe("juan.perez");
    expect(googleDisplayName("   ", "juan.perez@gmail.com")).toBe("juan.perez");
    expect(googleDisplayName("\n\u0000", "juan.perez@gmail.com")).toBe("juan.perez");
  });

  it("de un nombre de 1 letra: también cae al email", () => {
    expect(googleDisplayName("J", "juan.perez@gmail.com")).toBe("juan.perez");
  });

  it("la parte del email conserva el signo + y las mayúsculas, y también se recorta a 40", () => {
    expect(googleDisplayName(null, "Juan+reservas@gmail.com")).toBe("Juan+reservas");
    expect(Array.from(googleDisplayName(null, `${"u".repeat(60)}@gmail.com`))).toHaveLength(40);
  });

  it("si la parte local tiene 1 letra, igual devuelve un nombre válido de al menos 2 letras", () => {
    const name = googleDisplayName(null, "a@gmail.com");
    expect(validateName(name)).toEqual({ ok: true, value: name });
    expect(Array.from(name).length).toBeGreaterThanOrEqual(2);
  });

  it("siempre devuelve algo que pasa validateName (RF-10b)", () => {
    const casos: [string | null, string][] = [["", "x@y.com"], ["Ana", "a@b.com"], ["\u0000", "q@w.com"], ["z".repeat(200), "k@l.com"], [null, "@raro.com"]];
    for (const [n, e] of casos) expect(validateName(googleDisplayName(n, e)).ok).toBe(true);
  });
});
