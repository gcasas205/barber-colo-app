import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LinkedList, LinkNoticeView, LinkPanelView, UnlinkView, closedLink, type LinkPanelState } from "./Linking";
import type { CustomerOption } from "./manual-types";

vi.mock("./link-actions", () => ({}));
vi.mock("./agenda-actions", () => ({}));
vi.mock("./manual-actions", () => ({ shareTurnoAction: vi.fn() }));
vi.mock("./confirm-actions", () => ({}));
vi.mock("./attendance-actions", () => ({}));

// Spec 005, T9: Clientes vincula y desvincula (RF-18 a RF-22b). Las vistas se dibujan desde el estado.
const lucas: CustomerOption = { id: "h1", kind: "holder", name: "Lucas Pérez", nickname: null, phone: "+5491138163491", holderName: null };
const tomi: CustomerOption = { id: "d1", kind: "dependent", name: "Tomi Pérez", nickname: null, phone: "+5491138163491", holderName: "Lucas Pérez" };
const on = { open: vi.fn(), close: vi.fn(), query: vi.fn(), pick: vi.fn(), back: vi.fn(), confirm: vi.fn() };
const panel = (s: Partial<LinkPanelState>) => renderToStaticMarkup(<LinkPanelView manualName="Juan" state={{ ...closedLink, ...s }} on={on} />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const RED = /bg-poste/g;

describe("vincular a mano (RF-19)", () => {
  it("cerrado: un botón discreto para vincular con una cuenta", () => {
    const html = panel({});
    expect(html).toMatch(/<button[^>]*aria-label="Vincular a Juan con una cuenta"[^>]*>.*Vincular con una cuenta<\/button>/);
    expect(html).not.toContain("Buscar la cuenta");
  });

  it("abierto: busca titulares y personas a cargo, con su tipo en palabras", () => {
    const t = text(panel({ open: true, query: "per", results: [lucas, tomi] }));
    expect(t).toContain("Buscar la cuenta");
    expect(t).toContain("Lucas Pérez");
    expect(t).toContain("Cuenta");
    expect(t).toContain("A cargo de Lucas Pérez");
  });

  it("sin resultados, lo dice", () => {
    expect(text(panel({ open: true, query: "zzz", results: [] }))).toContain("No encontramos ninguna cuenta con eso.");
  });

  it("antes de vincular, explica qué pasa y pide confirmar (sin botón rojo)", () => {
    const html = panel({ open: true, chosen: tomi });
    const t = text(html);
    expect(t).toContain("¿Vincular a Juan con Tomi Pérez?");
    expect(t).toContain("Sus turnos pasan a esa cuenta");
    expect(t).toContain("el enlace de sus turnos deja de servir");
    expect(html).toMatch(/<button[^>]*>Sí, vincular<\/button>/);
    expect(html).not.toMatch(RED);
  });

  it("mientras guarda y si falla", () => {
    expect(panel({ open: true, chosen: lucas, pending: true })).toContain("Vinculando…");
    const html = panel({ open: true, chosen: lucas, error: "No pudimos guardar. Probá de nuevo." });
    expect(html).toContain('role="alert"');
    expect(html).toContain("No pudimos guardar. Probá de nuevo.");
  });
});

describe("desvincular (RF-22b)", () => {
  const unlink = (s: Partial<Parameters<typeof UnlinkView>[0]>) =>
    renderToStaticMarkup(<UnlinkView name="Juan" step="idle" error={null} onAsk={vi.fn()} onCancel={vi.fn()} onConfirm={vi.fn()} {...s} />);

  it("primero pregunta y explica que vuelve a quedar sin cuenta, con un enlace nuevo", () => {
    expect(unlink({})).toMatch(/<button[^>]*aria-label="Desvincular a Juan"[^>]*>.*Desvincular<\/button>/);
    const t = text(unlink({ step: "confirm" }));
    expect(t).toContain("¿Desvincular a Juan?");
    expect(t).toContain("Vuelve a quedar sin cuenta, con los turnos que tenía.");
    expect(t).toContain("enlace nuevo");
    expect(t).toContain("Sí, desvincular");
  });

  it("mientras guarda y si falla", () => {
    expect(unlink({ step: "pending" })).toContain("Desvinculando…");
    expect(unlink({ step: "confirm", error: "Otro cliente usa ahora ese celular." })).toContain('role="alert"');
  });

  it("en la tarjeta del titular: a quién tiene vinculado (y con qué persona a cargo)", () => {
    const html = renderToStaticMarkup(<LinkedList linked={[{ manualId: "m1", name: "Juan", via: null }, { manualId: "m2", name: "Tomás", via: "Tomi Pérez" }]} />);
    const t = text(html);
    expect(t).toContain("Vinculados a esta cuenta");
    expect(t).toContain("Juan");
    expect(t).toContain("Tomás · con Tomi Pérez");
    expect(html.match(/aria-label="Desvincular a /g)).toHaveLength(2);
  });

  it("sin vinculados, no muestra nada", () => {
    expect(renderToStaticMarkup(<LinkedList linked={[]} />)).toBe("");
  });
});

describe("aviso de vinculación automática (RF-18)", () => {
  it("dice quién creó su cuenta, con quién quedó vinculado, y ofrece Entendido y Desvincular", () => {
    const html = renderToStaticMarkup(
      <LinkNoticeView notice={{ id: "1", manualId: "m1", manualName: "Juan", targetName: "Juan Pérez" }} pending={false} onDismiss={vi.fn()} />,
    );
    const t = text(html);
    expect(t).toContain("Juan Pérez creó su cuenta y quedó vinculado");
    expect(t).toContain("Lo tenías como Juan, sin cuenta: sus turnos pasaron a su cuenta.");
    expect(html).toMatch(/<button[^>]*>Entendido<\/button>/);
    expect(html).toContain('aria-label="Desvincular a Juan"');
    expect(html).not.toMatch(RED);
  });
});
