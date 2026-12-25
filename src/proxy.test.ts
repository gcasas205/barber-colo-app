import { describe, expect, it } from "vitest";
import { config } from "./proxy";

// El `source` del matcher es una expresión regular de path-to-regexp sin parámetros: se prueba como tal.
const matches = (path: string) => new RegExp(`^${config.matcher[0].source}$`).test(path);

describe("matcher del proxy", () => {
  it("corre en las pantallas", () => {
    for (const p of ["/", "/turnos", "/colo", "/avisos", "/t"]) expect(matches(p), p).toBe(true);
  });

  it("spec 011: las rutas del ingreso con Google pasan por el proxy (CSP con nonce y refresco de sesión)", () => {
    expect(matches("/auth/google")).toBe(true);
    expect(matches("/auth/callback")).toBe(true);
  });

  it("spec 006: el reloj no pasa por el proxy (no hay sesión que refrescar)", () => {
    expect(matches("/api/cron/tick")).toBe(false);
  });

  it("spec 006: el service worker, el manifest y los íconos se sirven sin proxy", () => {
    for (const p of ["/sw.js", "/manifest.webmanifest", "/icons/icon-192.png"]) expect(matches(p), p).toBe(false);
  });
});
