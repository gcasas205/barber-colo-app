import { redirect } from "next/navigation";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NO_CONNECTION } from "../_sesion/attempt";

vi.mock("./actions", () => ({ signInAsGuest: vi.fn(), signInAsDemo: vi.fn() }));

const { GuestFormView, guardedGuest } = await import("./GuestForm");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const view = (state: { form?: string } = {}, pending = false) => renderToStaticMarkup(<GuestFormView state={state} pending={pending} action={() => {}} />);

describe("entrar como invitado (spec 004, RF-4)", () => {
  const html = view();

  it("es un botón de envío de 52 px con ícono y palabra, secundario (no pesa más que Google ni es rojo)", () => {
    expect(html).toMatch(/<button [^>]*type="submit"[^>]*>(?:(?!<\/button>).)*Entrar como invitado<\/button>/);
    expect(html).toContain("min-h-[52px]");
    expect(html).toContain("bg-chapa");
    expect(html).not.toMatch(/bg-poste|bg-esmalte(?!-)/);
    expect(html).toMatch(/<button[^>]*>\s*<svg[^>]*aria-hidden="true"/);
  });

  it("el aviso de lo que se pierde no es ámbar: es información, en esmalte claro con ícono, y lo lee el botón", () => {
    const note = /<p id="([^"]+)"[^>]*class="([^"]*)"[^>]*>([\s\S]*?)<\/p>/.exec(html);
    expect(note?.[2]).toContain("bg-esmalte-100");
    expect(note?.[3]).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(text(note?.[3] ?? "")).toBe("Como invitado no acumulás visitas para los descuentos. Tu nombre y tu celular te los pedimos recién al reservar.");
    expect(html).not.toMatch(/espera/);
    expect(html).toContain(`aria-describedby="${note?.[1]}"`);
  });

  it("mientras entra, dice 'Entrando…' y no se puede volver a tocar", () => {
    const busy = view({}, true);
    expect(text(busy)).toContain("Entrando…");
    expect(busy).toMatch(/<button [^>]*disabled/);
  });
});

describe("entrar como invitado y se corta la red (S-07)", () => {
  it("avisa 'No hay conexión… probá de nuevo' como alerta, sin hablar de guardar", () => {
    const html = view({ form: "OFFLINE" });
    expect(html).toContain('role="alert"');
    expect(text(html)).toContain(`No pudimos entrar ${NO_CONNECTION}`);
    expect(html).not.toMatch(/quedó guardado/);
  });

  it("un rechazo del servidor (límite por hora) sigue con su texto", () => {
    expect(text(view({ form: "RATE_LIMITED" }))).toContain("Esperá un rato y probá de nuevo.");
  });

  it("la acción guardada: si anda devuelve su resultado, si se corta la red pasa a OFFLINE", async () => {
    expect(await guardedGuest(async () => ({}))({}, new FormData())).toEqual({});
    expect(await guardedGuest(async () => ({ form: "RATE_LIMITED" }))({}, new FormData())).toEqual({ form: "RATE_LIMITED" });
    expect(
      await guardedGuest(async () => {
        throw new TypeError("Failed to fetch");
      })({}, new FormData()),
    ).toEqual({ form: "OFFLINE" });
  });

  it("la redirección al entrar (a /turnos) no es un corte: se propaga y Next navega", async () => {
    await expect(guardedGuest(async () => redirect("/turnos"))({}, new FormData())).rejects.toThrow();
  });
});
