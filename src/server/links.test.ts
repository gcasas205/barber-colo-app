import { describe, expect, it, vi } from "vitest";
import { linkToken, linkTokenHash } from "@/shared/security/link-token";

vi.mock("server-only", () => ({}));
const header = vi.hoisted(() => ({ values: {} as Record<string, string> }));
vi.mock("next/headers", () => ({ headers: async () => ({ get: (k: string) => header.values[k] ?? null }) }));
const { linkIssuer, appOrigin } = await import("./links");

const secrets = { LINK_TOKEN_SECRET: "s".repeat(32), LINK_HASH_PEPPER: "p".repeat(32) };
const env = () => secrets;
const ID = "11111111-1111-4111-8111-111111111111";

describe("linkIssuer (spec 005, plan §2)", () => {
  it("el enlace lleva el token después de #; la base recibe el nonce y el hash del token, nunca el token", () => {
    const links = linkIssuer("https://colo.app", env);
    const { nonce, hash, url } = links.issue(ID);
    const token = linkToken(secrets.LINK_TOKEN_SECRET, ID, nonce);
    expect(url).toBe(`https://colo.app/t#${token}`);
    expect(hash).toEqual(linkTokenHash(secrets.LINK_HASH_PEPPER, token));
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

describe("los secretos se leen al usar el enlace (cliente con cuenta: no hacen falta)", () => {
  it("armar el emisor no los pide; usarlo sin ellos falla", () => {
    const missing = () => {
      throw new Error("Falta LINK_TOKEN_SECRET");
    };
    const links = linkIssuer("https://colo.app", missing);
    expect(() => links.issue(ID)).toThrow("LINK_TOKEN_SECRET");
    expect(() => links.url(ID, new Uint8Array(16))).toThrow("LINK_TOKEN_SECRET");
    expect(() => links.hash("a".repeat(43))).toThrow("LINK_TOKEN_SECRET");
    expect(links.hash("inventado")).toBeNull(); // no puede ser un token: ni mira los secretos
  });
});

describe("appOrigin", () => {
  it("APP_URL manda", async () => {
    header.values = { host: "otro.test" };
    expect(await appOrigin({ APP_URL: "https://elcolo.app" })).toBe("https://elcolo.app");
  });

  it("sin APP_URL, la dirección de la petición (detrás del hosting: x-forwarded-*)", async () => {
    header.values = { "x-forwarded-host": "elcolo.app", "x-forwarded-proto": "https", host: "interno" };
    expect(await appOrigin({})).toBe("https://elcolo.app");
    header.values = { host: "elcolo.app" };
    expect(await appOrigin({})).toBe("https://elcolo.app");
  });

  it("un encabezado vacío no rompe la dirección", async () => {
    header.values = { "x-forwarded-proto": "", host: "elcolo.app" };
    expect(await appOrigin({})).toBe("https://elcolo.app");
  });

  it("en local, http", async () => {
    header.values = { host: "localhost:3100" };
    expect(await appOrigin({})).toBe("http://localhost:3100");
    header.values = { host: "127.0.0.1:3100" };
    expect(await appOrigin({})).toBe("http://127.0.0.1:3100");
    header.values = {};
    expect(await appOrigin({})).toBe("http://localhost:3000");
  });
});
