import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ demoEnabled: false, actor: { kind: "none" } as { kind: string } }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/server/auth/actor", () => ({ getActor: async () => m.actor }));
vi.mock("@/shared/config/env", () => ({ authEnv: () => ({ DEMO_ENABLED: m.demoEnabled }) }));
vi.mock("./ingresar/actions", () => ({ signInAsGuest: vi.fn(), signInAsDemo: vi.fn() }));
vi.mock("./ingresar/PrefetchNext", () => ({ PrefetchNext: () => null }));
vi.mock("./_sesion/SessionScreen", () => ({ SessionScreen: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const { default: Home } = await import("./page");
const render = async (error?: string) => renderToStaticMarkup(await Home({ searchParams: Promise.resolve({ error }) }));

const PASSWORDS = ["colo1234", "cliente1234"];

beforeEach(() => {
  m.demoEnabled = false;
});

describe("pantalla de ingreso con la demo apagada (S-01)", () => {
  it("queda solo Google y el invitado: ni formulario de correo y contraseña ni cuentas de prueba", async () => {
    const html = await render();
    expect(html).toContain("Entrar con Google");
    expect(html).toContain("Entrar como invitado");
    expect(html).not.toMatch(/type="password"|type="email"|name="email"|name="password"/);
    expect(html).not.toMatch(/Contraseña|Correo|correo y contraseña/);
    expect(html).not.toMatch(/Colo \(barbero\)|Cliente de prueba|Modo de prueba/);
  });
});

describe("pantalla de ingreso con la demo activa", () => {
  beforeEach(() => {
    m.demoEnabled = true;
  });

  it("muestra los tres botones de prueba, cada uno con su clave, y sigue sin formulario de correo y contraseña", async () => {
    const html = await render();
    expect(html).toContain("Modo de prueba");
    for (const [key, role] of [["colo", "Colo (barbero)"], ["cliente1", "Cliente de prueba 1"], ["cliente2", "Cliente de prueba 2"]]) {
      // Los atributos salen en cualquier orden: se piden con una anticipación cada uno.
      const button = new RegExp(`<button(?=[^>]*type="submit")(?=[^>]*name="key")(?=[^>]*value="${key}")[^>]*>(.*?)</button>`).exec(html);
      expect(button?.[1]).toContain(role);
    }
    expect(html).not.toMatch(/type="password"|type="email"|name="email"|name="password"/);
    expect(html).toContain("Entrar con Google");
    expect(html).toContain("Entrar como invitado");
  });

  it("las contraseñas no están en lo que se manda al navegador, ni con la demo activa", async () => {
    const html = await render();
    for (const password of PASSWORDS) expect(html).not.toContain(password);
  });
});

describe("pantalla de ingreso con sesión", () => {
  it("manda a cada uno a lo suyo sin mostrar el ingreso", async () => {
    const { redirect } = await import("next/navigation");
    m.actor = { kind: "barber" };
    await render();
    expect(redirect).toHaveBeenCalledWith("/colo");
    m.actor = { kind: "guest" };
    await render();
    expect(redirect).toHaveBeenCalledWith("/turnos");
    m.actor = { kind: "none" };
  });
});
