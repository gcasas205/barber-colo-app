import { describe, expect, it } from "vitest";
import { popoverMaxHeight, popoverPosition } from "./popover";

describe("dónde se abre la ventana de la campana", () => {
  const view = (width: number) => ({ width });

  it("debajo del botón, con su borde derecho alineado al del botón", () => {
    expect(popoverPosition({ bottom: 64, right: 1000 }, view(1400))).toEqual({ top: 72, left: 616, width: 384 });
  });

  it("en un celular angosto ocupa el ancho con 16 px de margen", () => {
    expect(popoverPosition({ bottom: 64, right: 300 }, view(360))).toEqual({ top: 72, left: 16, width: 328 });
  });

  it("nunca se sale de la pantalla por la derecha", () => {
    expect(popoverPosition({ bottom: 64, right: 1400 }, view(1400))).toEqual({ top: 72, left: 1000, width: 384 });
    expect(popoverPosition({ bottom: 64, right: 500 }, view(360))).toEqual({ top: 72, left: 16, width: 328 });
  });

  it("nunca se sale de la pantalla por la izquierda", () => {
    expect(popoverPosition({ bottom: 64, right: 200 }, view(800))).toEqual({ top: 72, left: 16, width: 384 });
  });
});

describe("alto de la ventana de la campana", () => {
  it("no pasa de 70 % de la pantalla ni de 34 rem, y deja lugar a la barra inferior", () => {
    expect(popoverMaxHeight(72)).toBe("min(70dvh, 34rem, calc(100dvh - 160px))");
  });
});
