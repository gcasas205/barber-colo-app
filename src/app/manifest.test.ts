import { describe, expect, it } from "vitest";
import manifest from "./manifest";

describe("manifest de la app instalable (spec 006, RF-1)", () => {
  const m = manifest();

  it("se instala con el nombre de El Colo, arranca en la principal y sin barra del navegador", () => {
    expect(m).toMatchObject({ name: "El Colo · Barbería y Peluquería", short_name: "El Colo", start_url: "/", scope: "/", display: "standalone", lang: "es-AR" });
    expect(m.theme_color).toBe("#1d2f52");
  });

  it("tiene íconos de 192 y 512 y uno maskable", () => {
    expect(m.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ src: "/icons/icon-192.png", sizes: "192x192", purpose: "any" }),
        expect.objectContaining({ src: "/icons/icon-512.png", sizes: "512x512", purpose: "any" }),
        expect.objectContaining({ src: "/icons/icon-maskable-512.png", sizes: "512x512", purpose: "maskable" }),
      ]),
    );
  });
});
