import { describe, expect, it } from "vitest";
import { sameSecret } from "./cron-secret";

const SECRET = "s".repeat(40);

describe("sameSecret (spec 006, plan §6)", () => {
  it("acepta el mismo secreto", () => {
    expect(sameSecret(SECRET, SECRET)).toBe(true);
  });

  it("rechaza uno distinto, uno más corto, vacío o ausente", () => {
    expect(sameSecret(`${SECRET}x`, SECRET)).toBe(false);
    expect(sameSecret(SECRET.slice(1), SECRET)).toBe(false);
    expect(sameSecret("", SECRET)).toBe(false);
    expect(sameSecret(null, SECRET)).toBe(false);
  });

  it("sin secreto configurado no acepta nada (ni siquiera vacío contra vacío)", () => {
    expect(sameSecret("", "")).toBe(false);
  });
});
