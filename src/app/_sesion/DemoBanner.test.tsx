import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DemoBanner, SHOW_DEMO_BANNER } from "./DemoBanner";

vi.mock("../ingresar/actions", () => ({ signOut: vi.fn() }));

describe("franja 'Modo de prueba' (decisión del 2026-12-25)", () => {
  it("está apagada: no se muestra en ninguna pantalla", () => {
    expect(SHOW_DEMO_BANNER).toBe(false);
    expect(renderToStaticMarkup(<DemoBanner />)).toBe("");
  });
});
