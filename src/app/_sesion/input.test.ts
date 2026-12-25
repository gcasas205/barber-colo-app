import { describe, expect, it } from "vitest";
import { instantFrom } from "./input";

describe("horarios que llegan del navegador", () => {
  it("un entero dentro del rango es una fecha", () => {
    expect(instantFrom(0)?.getTime()).toBe(0);
    expect(instantFrom(1_764_000_000_000)?.toISOString()).toBe("2025-11-24T16:00:00.000Z");
    expect(instantFrom(8.64e15)?.getTime()).toBe(8.64e15);
    expect(instantFrom(-8.64e15)?.getTime()).toBe(-8.64e15);
  });

  it("lo que no es un número entero o se pasa del rango, no", () => {
    for (const bad of [NaN, Infinity, -Infinity, 1.5, 8.64e15 + 2, -8.64e15 - 2, 1e20, "1764000000000", null, undefined, {}, []]) expect(instantFrom(bad)).toBeNull();
  });
});
