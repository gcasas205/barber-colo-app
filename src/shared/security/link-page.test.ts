import { describe, expect, it } from "vitest";
import { LINK_PAGE, LINK_PAGE_HEADERS, needsSession } from "./link-page";

describe("página del enlace (spec 005, RNF-1)", () => {
  it("vive en /t (el token va después de #)", () => {
    expect(LINK_PAGE).toBe("/t");
  });

  it("no se indexa y no manda la dirección a nadie (Referer)", () => {
    const h = Object.fromEntries(LINK_PAGE_HEADERS.map((x) => [x.key, x.value]));
    expect(h["Referrer-Policy"]).toBe("no-referrer");
    expect(h["X-Robots-Tag"]).toBe("noindex, nofollow");
    expect(LINK_PAGE_HEADERS).toHaveLength(2);
  });

  it("el proxy no crea ni renueva sesión en /t (plan §5); en las demás pantallas, sí", () => {
    expect(needsSession("/t")).toBe(false);
    expect(needsSession("/t/")).toBe(false);
    for (const p of ["/", "/turnos", "/colo", "/tarifas", "/t/otra", "/turnos/t"]) expect(needsSession(p)).toBe(true);
  });
});
