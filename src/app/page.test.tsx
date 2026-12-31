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

const at = (html: string, text: string) => html.indexOf(text);
/** El botón o enlace con ese texto, con sus clases. */
const control = (html: string, tag: "a" | "button", text: string) => new RegExp(`<${tag} [^>]*class="([^"]*)"[^>]*>(?:(?!</${tag}>).)*${text}`).exec(html)?.[1] ?? "";
const RED = /(?<![\w:-])bg-poste(?![\w-])/;

describe("jerarquía del ingreso (B1: Google principal, invitado secundario, prueba terciario)", () => {
  it("el orden de la pantalla es Google, después invitado, después las cuentas de prueba", async () => {
    m.demoEnabled = true;
    const html = await render();
    expect(at(html, "Entrar con Google")).toBeGreaterThan(-1);
    expect(at(html, "Entrar con Google")).toBeLessThan(at(html, "Entrar como invitado"));
    expect(at(html, "Entrar como invitado")).toBeLessThan(at(html, "Modo de prueba"));
  });

  it("Google va en el único cartel de esmalte de la pantalla, con el título; el invitado queda afuera", async () => {
    const html = await render();
    const plate = /<section [^>]*bg-esmalte[^>]*>([\s\S]*?)<\/section>/.exec(html)?.[1] ?? "";
    expect(plate).toContain('href="/auth/google"');
    expect(plate).toContain("<h1");
    expect(plate).not.toContain("Entrar como invitado");
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html.match(/<section [^>]*bg-esmalte/g)).toHaveLength(1);
  });

  it("Google mide 56 px (la acción principal) y sobre el esmalte el foco es claro (el rojo no se ve ahí)", async () => {
    const google = control(await render(), "a", "Entrar con Google");
    expect(google).toContain("min-h-[56px]");
    expect(google).toContain("foco-esmalte");
  });

  it("el invitado es un botón secundario (chapa blanca, 52 px): no pesa más que Google", async () => {
    const guest = control(await render(), "button", "Entrar como invitado");
    expect(guest).toContain("bg-chapa");
    expect(guest).toContain("min-h-[52px]");
    expect(guest).not.toMatch(/bg-esmalte|bg-poste/);
  });

  it("no hay botón rojo en toda la pantalla, ni con la demo activa (DESIGN.md: el rojo es la acción principal y acá la principal es Google)", async () => {
    for (const demo of [false, true]) {
      m.demoEnabled = demo;
      expect(await render()).not.toMatch(RED);
    }
  });

  it("el aviso del invitado ya no es ámbar (no es un estado): dice qué se pierde y lo pide al reservar", async () => {
    const html = await render();
    expect(html).not.toMatch(/espera/);
    expect(html).toContain("Como invitado no acumulás visitas para los descuentos.");
    expect(html).toContain("Tu nombre y tu celular te los pedimos recién al reservar.");
  });

  it("las cuentas de prueba, con la demo activa, están marcadas «Modo de prueba» con ícono y palabra, en un bloque aparte", async () => {
    m.demoEnabled = true;
    const html = await render();
    const demo = /<section [^>]*aria-labelledby="titulo-demo"[^>]*>([\s\S]*?)<\/section>/.exec(html)?.[1] ?? "";
    expect(demo).toMatch(/<h2[^>]*>(?:(?!<\/h2>).)*<svg[^>]*aria-hidden="true"(?:(?!<\/h2>).)*Modo de prueba/);
    expect(demo).toContain("Colo (barbero)");
    expect(html.match(/Modo de prueba/g)).toHaveLength(1);
  });

  it("con el error de Google, el aviso se anuncia como alerta y queda junto al botón", async () => {
    const html = await render("google");
    expect(html).toContain('role="alert"');
    expect(at(html, "No pudimos entrar con Google")).toBeLessThan(at(html, 'href="/auth/google"'));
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
