import { describe, expect, it } from "vitest";
import { turnosError } from "./turno-text";

describe("turnosError", () => {
  it("spec 011, RF-12: el celular de una cuenta manda a entrar con Google", () => {
    expect(turnosError("PHONE_HAS_ACCOUNT")).toBe("Ese celular ya tiene una cuenta. Entrá con Google para reservar.");
  });
});
