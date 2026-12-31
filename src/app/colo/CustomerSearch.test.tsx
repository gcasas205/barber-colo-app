import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CustomerOption } from "./manual-types";

vi.mock("./manual-actions", () => ({ searchCustomersAction: vi.fn(), createCustomerAction: vi.fn(), customerWarningAction: vi.fn(), loadStartsAction: vi.fn(), loadTurnoAction: vi.fn(), shareTurnoAction: vi.fn() }));
vi.mock("./agenda-actions", () => ({}));
vi.mock("./confirm-actions", () => ({}));
vi.mock("./attendance-actions", () => ({}));
const { CustomerSearchView, searchStatus } = await import("./CustomerSearch");

const lucas: CustomerOption = { id: "c1", kind: "holder", name: "Lucas Pérez", nickname: "el de la moto", phone: "+5491138163491", holderName: null };
const tomi: CustomerOption = { id: "c2", kind: "dependent", name: "Tomás Pérez", nickname: null, phone: "+5491138163491", holderName: "Lucas Pérez" };
const view = (over: Partial<Parameters<typeof CustomerSearchView>[0]> = {}) =>
  renderToStaticMarkup(
    <CustomerSearchView query="" onQuery={() => {}} onClear={() => {}} status="idle" results={[]} {...over}>
      <p>la lista de siempre</p>
    </CustomerSearchView>,
  );

// Pulido D7 (Colo): búsqueda en Clientes con la misma acción que "Cargar turno" (RF-2 de la 005).
describe("búsqueda en Clientes (D7)", () => {
  it("sin búsqueda muestra el campo (52 px, con ayuda) y la lista de siempre", () => {
    const html = view();
    expect(html).toContain("Buscar un cliente");
    expect(html).toContain("Por nombre o por parte del celular.");
    expect(html).toMatch(/<input[^>]*type="search"/);
    expect(html).toContain('placeholder="Escribí un nombre o un celular"');
    expect(html).toContain("la lista de siempre");
    expect(html).not.toContain("Borrar la búsqueda");
  });

  it("con resultados reemplaza la lista: cada uno es un enlace de 64 px a su ficha, con tipo y celular", () => {
    const html = view({ query: "pérez", status: "found", results: [lucas, tomi] });
    expect(html).not.toContain("la lista de siempre");
    expect(html).toContain('aria-label="Clientes encontrados"');
    expect(html).toContain('href="/colo/clientes/c1"');
    expect(html).toContain('href="/colo/clientes/c2"');
    expect(html.match(/min-h-\[64px\]/g)).toHaveLength(2);
    expect(html).toContain("el de la moto");
    expect(html).toContain("A cargo de Lucas Pérez");
    expect(html).toContain("11 3816-3491");
    expect(html).toMatch(/<button[^>]*>Borrar la búsqueda<\/button>/);
  });

  it("con 10 resultados avisa que puede haber más y qué hacer", () => {
    const ten = Array.from({ length: 10 }, (_, i) => ({ ...lucas, id: `c${i}` }));
    expect(view({ query: "lu", status: "found", results: ten })).toContain("Mostramos los primeros 10. Escribí más del nombre o del celular para afinar.");
    expect(view({ query: "lu", status: "found", results: [lucas] })).not.toContain("Mostramos los primeros");
  });

  it("buscando, sin resultados y sin conexión se dicen distinto (no hay conexión no es no hay resultados)", () => {
    expect(view({ query: "luc", status: "searching" })).toMatch(/role="status"[^>]*>[\s\S]*?Buscando…/);
    const empty = view({ query: "zzz", status: "empty" });
    expect(empty).toContain("No encontramos a nadie con «zzz».");
    expect(empty).not.toContain("No hay conexión");
    const failed = view({ query: "luc", status: "failed" });
    expect(failed).toContain("No se pudo buscar");
    expect(failed).toContain('role="alert"');
    expect(failed).not.toContain("No encontramos a nadie");
  });

  it("searchStatus: no busca hasta que haya 2 letras o 4 números (como el servidor) y distingue cada resultado", () => {
    expect(searchStatus("l", null)).toBe("idle");
    expect(searchStatus("123", null)).toBe("idle");
    expect(searchStatus("lu", null)).toBe("searching");
    expect(searchStatus("1138", null)).toBe("searching");
    expect(searchStatus("lu", { for: "lu", results: [lucas], failed: false })).toBe("found");
    expect(searchStatus("lu", { for: "lu", results: [], failed: false })).toBe("empty");
    expect(searchStatus("lu", { for: "lu", results: null, failed: true })).toBe("failed");
    // un resultado de lo que se escribió antes no vale para lo de ahora
    expect(searchStatus("luc", { for: "lu", results: [lucas], failed: false })).toBe("searching");
  });
});
