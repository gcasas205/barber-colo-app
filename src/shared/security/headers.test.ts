import { describe, expect, it } from "vitest";
import { isLinkPath, LINK_PATH, routeHeaders } from "./headers";

const rules = routeHeaders("/(prototipo)(.*)", "CSP-FIJA");
const valueOf = (source: string, key: string) => rules.find((r) => r.source === source)?.headers.find((h) => h.key === key)?.value;

describe("cabeceras de seguridad por ruta (spec 005, RNF-1 y RNF-2)", () => {
  it("todas las rutas llevan las cabeceras generales", () => {
    expect(valueOf("/(.*)", "X-Content-Type-Options")).toBe("nosniff");
    expect(valueOf("/(.*)", "X-Frame-Options")).toBe("DENY");
    expect(valueOf("/(.*)", "Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(valueOf("/(.*)", "Strict-Transport-Security")).toContain("max-age=63072000");
  });

  it("el prototipo estático lleva la CSP fija", () => {
    expect(valueOf("/(prototipo)(.*)", "Content-Security-Policy")).toBe("CSP-FIJA");
  });

  it("la página del enlace no manda Referer, no se guarda en caché y no se indexa", () => {
    expect(valueOf(LINK_PATH, "Referrer-Policy")).toBe("no-referrer");
    expect(valueOf(LINK_PATH, "Cache-Control")).toBe("no-store");
    expect(valueOf(LINK_PATH, "X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it("la regla del enlace va después de la general: con la misma cabecera, gana la última", () => {
    const general = rules.findIndex((r) => r.source === "/(.*)");
    const link = rules.findIndex((r) => r.source === LINK_PATH);
    expect(link).toBeGreaterThan(general);
  });

  it("isLinkPath: solo /t (con o sin barra final), no otras rutas que empiecen igual", () => {
    expect(LINK_PATH).toBe("/t");
    expect(isLinkPath("/t")).toBe(true);
    expect(isLinkPath("/t/")).toBe(true);
    expect(isLinkPath("/turnos")).toBe(false);
    expect(isLinkPath("/t/algo")).toBe(false);
    expect(isLinkPath("/")).toBe(false);
  });
});
