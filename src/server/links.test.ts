import { describe, expect, it, vi } from "vitest";
import { linkToken, linkTokenHash } from "@/shared/security/link-token";

vi.mock("server-only", () => ({}));
const { linkIssuer, originOf } = await import("./links");

const env = { LINK_TOKEN_SECRET: "s".repeat(32), LINK_HASH_PEPPER: "p".repeat(32) };
const ID = "11111111-1111-4111-8111-111111111111";

describe("linkIssuer (spec 005, plan §2)", () => {
  it("el enlace lleva el token después de #; la base recibe el nonce y el hash del token, nunca el token", () => {
    const links = linkIssuer("https://colo.app", env);
    const { nonce, hash, url } = links.issue(ID);
    const token = linkToken(env.LINK_TOKEN_SECRET, ID, nonce);
    expect(url).toBe(`https://colo.app/t#${token}`);
    expect(hash).toEqual(linkTokenHash(env.LINK_HASH_PEPPER, token));
    expect(nonce).toHaveLength(16);
  });

  it("RF-9: con el nonce guardado se rearma el mismo enlace; cada enlace nuevo es distinto", () => {
    const links = linkIssuer("https://colo.app/", env);
    const first = links.issue(ID);
    expect(links.url(ID, first.nonce)).toBe(first.url);
    expect(links.issue(ID).url).not.toBe(first.url);
    expect(first.url.startsWith("https://colo.app/t#")).toBe(true); // sin doble barra
  });

  it("RF-14: el hash de un token recibido es el guardado; lo que no puede ser un token no se busca", () => {
    const links = linkIssuer("https://colo.app", env);
    const { hash, url } = links.issue(ID);
    expect(links.hash(url.split("#")[1]!)).toEqual(hash);
    expect(links.hash("inventado")).toBeNull();
    expect(links.hash("")).toBeNull();
  });
});

describe("originOf (spec 005, T7): la dirección de la app para armar el enlace", () => {
  it("la del pedido de la acción (Next ya exige que coincida con el host)", () => {
    expect(originOf(new Headers({ origin: "https://barber-colo.vercel.app", host: "otro" }))).toBe("https://barber-colo.vercel.app");
  });

  it("sin Origin válido, la arma con el host que pone el hosting (https si no dice otra cosa)", () => {
    expect(originOf(new Headers({ "x-forwarded-host": "colo.app", host: "interno:3000" }))).toBe("https://colo.app");
    expect(originOf(new Headers({ origin: "null", host: "localhost:3000", "x-forwarded-proto": "http" }))).toBe("http://localhost:3000");
    expect(originOf(new Headers({ origin: "javascript:alert(1)", host: "colo.app" }))).toBe("https://colo.app");
  });
});
