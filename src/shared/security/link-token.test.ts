import { describe, expect, it } from "vitest";
import { isLinkTokenShape, linkToken, linkTokenHash, newLinkNonce } from "./link-token";

const SECRET = "s".repeat(32);
const PEPPER = "p".repeat(32);
const ID = "3f0c1d2e-0000-4000-8000-000000000001";

describe("enlace del turno (RNF-1)", () => {
  it("el nonce tiene 16 bytes al azar", () => {
    const a = newLinkNonce();
    expect(a).toHaveLength(16);
    expect(Buffer.from(a).equals(Buffer.from(newLinkNonce()))).toBe(false);
  });

  it("el token se puede volver a armar (RF-9) y tiene 256 bits en base64url", () => {
    const nonce = newLinkNonce();
    const t = linkToken(SECRET, ID, nonce);
    expect(linkToken(SECRET, ID, nonce)).toBe(t);
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(isLinkTokenShape(t)).toBe(true);
  });

  it("cambia con otro nonce, otro turno u otro secreto", () => {
    const nonce = newLinkNonce();
    const t = linkToken(SECRET, ID, nonce);
    expect(linkToken(SECRET, ID, newLinkNonce())).not.toBe(t);
    expect(linkToken(SECRET, ID.replace(/1$/, "2"), nonce)).not.toBe(t);
    expect(linkToken("x".repeat(32), ID, nonce)).not.toBe(t);
  });

  it("el hash depende del pepper y no contiene el token", () => {
    const t = linkToken(SECRET, ID, newLinkNonce());
    const h = linkTokenHash(PEPPER, t);
    expect(h).toHaveLength(32);
    expect(Buffer.from(linkTokenHash(PEPPER, t)).equals(Buffer.from(h))).toBe(true);
    expect(Buffer.from(linkTokenHash("q".repeat(32), t)).equals(Buffer.from(h))).toBe(false);
    expect(Buffer.from(h).toString("base64url")).not.toBe(t);
  });

  it("rechaza formas que no pueden ser un token antes de buscarlo", () => {
    for (const bad of ["", "abc", "a".repeat(44), `${"a".repeat(42)}=`, `${"a".repeat(42)}/`]) expect(isLinkTokenShape(bad)).toBe(false);
  });
});
