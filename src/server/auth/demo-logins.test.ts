import { describe, expect, it, vi } from "vitest";
import { DEMO_ACCOUNTS } from "@/modules/identity";

vi.mock("server-only", () => ({}));
const { DEMO_KEYS, demoLogin, demoOptions } = await import("./demo-logins");

// Hallazgo S-01: las contraseñas de las cuentas de prueba viven solo en el servidor. El navegador manda una clave.

describe("demoLogin: la clave se resuelve en el servidor", () => {
  it("cada clave da el correo y la contraseña de su cuenta de prueba (los de supabase/seed.sql)", () => {
    expect(demoLogin("colo")).toEqual({ email: "colo@example.com", password: "colo1234" });
    expect(demoLogin("cliente1")).toEqual({ email: "cliente1@example.com", password: "cliente1234" });
    expect(demoLogin("cliente2")).toEqual({ email: "cliente2@example.com", password: "cliente1234" });
  });

  it("las tres claves cubren las tres cuentas de prueba del dominio, sin sobrar ni faltar", () => {
    expect([...DEMO_KEYS]).toEqual(["colo", "cliente1", "cliente2"]);
    const emails = DEMO_KEYS.map((k) => demoLogin(k)?.email);
    expect(emails).toEqual(DEMO_ACCOUNTS.map((d) => d.email));
  });

  it("cualquier otra cosa no es una clave: nada de adivinar cuentas ni de heredar del prototipo", () => {
    for (const bad of ["", "Colo", "COLO", " colo", "admin", "colo@example.com", "__proto__", "constructor", "toString", "hasOwnProperty", 0, 1, null, undefined, {}, ["colo"], true]) {
      expect(demoLogin(bad)).toBeNull();
    }
  });
});

describe("demoOptions: lo único que se le pasa a la pantalla", () => {
  it("son las tres cuentas con su clave, el rol y el correo, y nunca la contraseña", () => {
    const options = demoOptions();
    expect(options).toEqual([
      { key: "colo", role: "Colo (barbero)", email: "colo@example.com" },
      { key: "cliente1", role: "Cliente de prueba 1", email: "cliente1@example.com" },
      { key: "cliente2", role: "Cliente de prueba 2", email: "cliente2@example.com" },
    ]);
    const json = JSON.stringify(options);
    for (const key of DEMO_KEYS) expect(json).not.toContain(demoLogin(key)!.password);
  });
});
