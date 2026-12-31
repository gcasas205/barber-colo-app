import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeArPhone } from "@/modules/customers";
import { PHONE_EXAMPLE } from "@/ui/phone-example";

// El teclado de celular de un campo `tel` solo tiene números: no se puede escribir un guion ni, en iPhone, un espacio.
// Un ejemplo con guion ("11 3816-3491") se lee como una instrucción imposible de cumplir.
describe("el ejemplo de celular que se muestra en los formularios", () => {
  it("se escribe con el teclado numérico: solo dígitos", () => {
    expect(PHONE_EXAMPLE).toMatch(/^\d+$/);
  });

  it("es un celular que la app acepta tal cual", () => {
    expect(normalizeArPhone(PHONE_EXAMPLE).ok).toBe(true);
  });

  // Las cuatro pantallas con un campo de celular que muestran un ejemplo.
  const screens = ["src/app/perfil/ProfileForm.tsx", "src/app/reservar/ReservarClient.tsx", "src/app/colo/LoadTurno.tsx", "src/app/colo/ajustes/BookingSection.tsx"];
  it.each(screens)("%s usa el ejemplo compartido y no trae uno con guion", (file) => {
    const source = readFileSync(file, "utf8");
    expect(source).toContain("PHONE_EXAMPLE");
    expect(source).not.toMatch(/\d{3,4}-\d{4}/);
  });
});
