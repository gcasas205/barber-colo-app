import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { signActionToken, verifyActionToken } from "./action-token";

const SECRET = "s".repeat(32);
const now = new Date("2026-12-17T15:00:00-03:00");
const exp = new Date("2026-12-17T16:00:00-03:00").getTime();
const claims = { n: "123", a: "confirm", u: "u0000000-0000-4000-8000-000000000001", e: exp };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
/** Firma un contenido cualquiera con el mismo formato que signActionToken (contenido.firma). */
const signRaw = (body: string) => `${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`;

describe("token de acción de la notificación (RF-40)", () => {
  it("firma y verifica: devuelve aviso, acción, usuario y vencimiento", () => {
    const t = signActionToken(SECRET, claims);
    expect(t).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    expect(verifyActionToken(SECRET, t, now)).toEqual(claims);
  });

  it("es determinista: la misma firma para los mismos datos", () => {
    expect(signActionToken(SECRET, claims)).toBe(signActionToken(SECRET, claims));
  });

  it("vence a la hora exacta; un milisegundo antes vale", () => {
    const t = signActionToken(SECRET, claims);
    expect(verifyActionToken(SECRET, t, new Date(exp - 1))).toEqual(claims);
    expect(verifyActionToken(SECRET, t, new Date(exp))).toBeNull();
    expect(verifyActionToken(SECRET, t, new Date(exp + 1))).toBeNull();
  });

  it("otro secreto no lo acepta", () => {
    expect(verifyActionToken("x".repeat(32), signActionToken(SECRET, claims), now)).toBeNull();
  });

  it("datos alterados (otra acción, otro usuario) con la firma original no valen", () => {
    const [, mac] = signActionToken(SECRET, claims).split(".");
    expect(verifyActionToken(SECRET, `${b64({ ...claims, a: "keep" })}.${mac}`, now)).toBeNull();
    expect(verifyActionToken(SECRET, `${b64({ ...claims, u: "otro" })}.${mac}`, now)).toBeNull();
  });

  it("firma alterada o de otro largo no vale", () => {
    const [body, mac] = signActionToken(SECRET, claims).split(".") as [string, string];
    const flipped = (mac[0] === "A" ? "B" : "A") + mac.slice(1);
    expect(verifyActionToken(SECRET, `${body}.${flipped}`, now)).toBeNull();
    expect(verifyActionToken(SECRET, `${body}.${mac.slice(1)}`, now)).toBeNull();
    expect(verifyActionToken(SECRET, `${body}.`, now)).toBeNull();
    expect(verifyActionToken(SECRET, `${body}.${mac}.x`, now)).toBeNull();
  });

  it("textos que no son un token no valen (sin lanzar)", () => {
    for (const t of ["", ".", "abc", "a.b.c", `${b64(claims)}`, "x".repeat(2000)]) {
      expect(verifyActionToken(SECRET, t, now)).toBeNull();
    }
  });

  it("un contenido bien firmado pero con forma incorrecta no vale (sin lanzar)", () => {
    const bad: unknown[] = [
      null,
      [],
      "texto",
      { ...claims, n: 1 },
      { ...claims, n: "" },
      { ...claims, a: 2 },
      { ...claims, a: "" },
      { ...claims, u: null },
      { ...claims, u: "" },
      { ...claims, e: "1" },
      { ...claims, e: 1.5 },
      { n: "1", a: "confirm", u: "u" },
    ];
    for (const payload of bad) expect(verifyActionToken(SECRET, signRaw(b64(payload)), now)).toBeNull();
    expect(verifyActionToken(SECRET, signRaw(Buffer.from("{no es json").toString("base64url")), now)).toBeNull();
    expect(verifyActionToken(SECRET, signRaw(b64(claims)), now)).toEqual(claims);
  });

  it("devuelve solo los cuatro campos aunque el contenido traiga otros", () => {
    expect(verifyActionToken(SECRET, signRaw(b64({ ...claims, extra: "x" })), now)).toEqual(claims);
  });
});
