import { redirect } from "next/navigation";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NO_CONNECTION } from "../_sesion/attempt";

vi.mock("./actions", () => ({ signInAsGuest: vi.fn(), signInAsDemo: vi.fn() }));

const { DemoLoginView, guardedDemo } = await import("./DemoLogin");
const OPTIONS = [
  { key: "colo", role: "Colo (barbero)", email: "colo@example.com" },
  { key: "cliente1", role: "Cliente de prueba 1", email: "cliente1@example.com" },
];
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const view = (state: { error?: string } = {}, pending = false) =>
  renderToStaticMarkup(<DemoLoginView options={OPTIONS} state={state} pending={pending} action={() => {}} />);

describe("cuentas de prueba (spec 002, RF-22): terciarias y marcadas", () => {
  const html = view();

  it("el bloque dice «Modo de prueba» con ícono y palabra (chip neutro), no con el color solo", () => {
    expect(html).toMatch(/<h2 id="titulo-demo"[^>]*>(?:(?!<\/h2>).)*<svg[^>]*aria-hidden="true"(?:(?!<\/h2>).)*Modo de prueba/);
    expect(html).toContain("bg-neutro-fondo");
    expect(text(html)).toContain("Tocá una cuenta para ingresar");
  });

  it("cada cuenta es un botón de envío con su clave (el correo y la contraseña los resuelve el servidor, S-01)", () => {
    for (const o of OPTIONS) {
      const button = new RegExp(`<button(?=[^>]*type="submit")(?=[^>]*name="key")(?=[^>]*value="${o.key}")[^>]*>(.*?)</button>`).exec(html);
      expect(button?.[1]).toContain(o.role);
    }
    expect(html).not.toMatch(/bg-poste/);
  });

  it("cada cuenta mide 52 px o más y no pesa como la acción principal", () => {
    expect(html.match(/min-h-\[56px\]/g)).toHaveLength(OPTIONS.length);
  });

  it("mientras entra, lo dice en un estado anunciado y no deja tocar otra cuenta", () => {
    const busy = view({}, true);
    expect(busy).toMatch(/<p role="status"[^>]*>Ingresando…<\/p>/);
    expect(busy.match(/<button [^>]*disabled/g)).toHaveLength(OPTIONS.length);
  });
});

describe("cuenta de prueba y se corta la red (S-07)", () => {
  it("avisa 'No hay conexión… probá de nuevo' como alerta y sin hablar de guardar", () => {
    const html = view({ error: "OFFLINE" });
    expect(html).toContain('role="alert"');
    expect(text(html)).toContain(`No pudimos ingresar con esa cuenta de prueba ${NO_CONNECTION}`);
    expect(html).not.toMatch(/quedó guardado/);
  });

  it("el rechazo del servidor sigue con su texto", () => {
    const t = text(view({ error: "DEMO_UNAVAILABLE" }));
    expect(t).toContain("No pudimos ingresar con esa cuenta de prueba");
    expect(t).toContain("Probá de nuevo o entrá como invitado.");
  });

  it("la acción guardada: si anda devuelve su resultado, si se corta la red pasa a OFFLINE", async () => {
    expect(await guardedDemo(async () => ({ error: "DEMO_UNAVAILABLE" }))({}, new FormData())).toEqual({ error: "DEMO_UNAVAILABLE" });
    expect(
      await guardedDemo(async () => {
        throw new TypeError("Failed to fetch");
      })({}, new FormData()),
    ).toEqual({ error: "OFFLINE" });
  });

  it("la redirección al entrar (a /colo o /turnos) se propaga", async () => {
    await expect(guardedDemo(async () => redirect("/colo"))({}, new FormData())).rejects.toThrow();
  });
});
