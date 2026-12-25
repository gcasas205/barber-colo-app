import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CustomerListItem, PhoneE164 } from "@/modules/customers";
import { Decide, VinculacionesPendientes } from "./VinculacionesPendientes";
import { CustomerList } from "./CustomerList";
import type { ClientesPage, LinkedView, PendingView } from "./clientes-types";
import { UnlinkControl, VincularCon, Vinculados } from "./Vinculos";

vi.mock("./actions", () => ({
  linkCustomersAction: vi.fn(),
  unlinkCustomerAction: vi.fn(),
  approveLinkingAction: vi.fn(),
  rejectLinkingAction: vi.fn(),
  loadMoreCustomers: vi.fn(),
  saveNicknameAction: vi.fn(),
}));
vi.mock("./cargar-actions", () => ({ searchCustomersAction: vi.fn() }));

const noop = () => {};
const linked = (extra: Partial<LinkedView> = {}): LinkedView => ({ manualId: "m1", manualName: "Juan Gómez", targetName: "Lucas", by: "barber", linkedAt: 1, ...extra });
const customer = (id: string, role: CustomerListItem["role"], name: string): CustomerListItem => ({
  id,
  role,
  fullName: name,
  phone: "+5491138163491" as PhoneE164,
  nickname: null,
  isDemo: false,
  createdAt: new Date("2026-12-01T12:00:00Z"),
});
const page = (items: CustomerListItem[], map: Record<string, LinkedView[]> = {}): ClientesPage => ({ items, next: null, linked: map });

describe("desvincular (spec 005, T9, RF-22b)", () => {
  it("al principio, solo el botón; la confirmación aparece al tocarlo", () => {
    const html = renderToStaticMarkup(<UnlinkControl manualId="m1" name="Juan Gómez" onDone={noop} />);
    expect(html).toContain("Desvincular");
    expect(html).not.toContain("¿Desvincular a");
    expect(html).not.toContain("Sí, desvincular");
  });
});

describe("lo vinculado a una cuenta", () => {
  it("cada uno con su nombre, a quién quedó unido, cómo se vinculó y el botón para desvincular", () => {
    const html = renderToStaticMarkup(<Vinculados items={[linked(), linked({ manualId: "m2", manualName: "Ana", targetName: "Tomi", by: "system" })]} onChanged={noop} />);
    expect(html).toContain("Vinculados");
    expect(html).toContain("Juan Gómez");
    expect(html).toContain("unido a Lucas · lo vinculaste vos");
    expect(html).toContain("unido a Tomi · al registrarse");
    expect(html.match(/Desvincular<\/button>/g)).toHaveLength(2);
  });

  it("sin nada vinculado, no muestra la sección", () => {
    expect(renderToStaticMarkup(<Vinculados items={[]} onChanged={noop} />)).toBe("");
  });
});

describe("vincular con… (RF-19)", () => {
  it("cerrado, solo el botón; la búsqueda aparece al abrirlo", () => {
    const html = renderToStaticMarkup(<VincularCon manualId="m1" name="Juan Gómez" onLinked={noop} />);
    expect(html).toContain("Vincular con…");
    expect(html).not.toContain('type="search"');
  });
});

describe("vinculaciones por aprobar (RF-18, decisión del 2026-12-25)", () => {
  const pending: PendingView = { id: "l1", manualId: "m1", manualName: "Juan Gómez", targetName: "Juan G. (demo)", linkedAt: 1 };

  it("dice qué cuenta se registró con el celular de quién, que el turno sigue como estaba, y deja decidir", () => {
    const html = renderToStaticMarkup(<VinculacionesPendientes items={[pending]} onChanged={noop} />);
    expect(html).toContain("<strong>Juan G. (demo)</strong>");
    expect(html).toContain("<strong>Juan Gómez</strong>, que cargaste vos");
    expect(html).toContain("¿Es la misma");
    expect(html).toContain("su turno sigue como estaba");
    expect(html).toContain("Sí, es la misma");
    expect(html).toContain("No es la misma");
  });

  it("no ofrece 'Desvincular': una pendiente se rechaza", () => {
    expect(renderToStaticMarkup(<VinculacionesPendientes items={[pending]} onChanged={noop} />)).not.toContain("Desvincular");
  });

  it("sin pendientes, no muestra nada", () => {
    expect(renderToStaticMarkup(<VinculacionesPendientes items={[]} onChanged={noop} />)).toBe("");
  });

  it("las confirmaciones (se abren al tocar) no aparecen de entrada", () => {
    const html = renderToStaticMarkup(<Decide manualId="m1" manual="Juan Gómez" account="Juan G." onDone={noop} />);
    expect(html).not.toContain("Sí, aprobar");
    expect(html).not.toContain("Sí, rechazar");
  });
});

describe("la lista de Clientes con vinculación", () => {
  it("un cliente sin cuenta ofrece 'Vincular con…'; una cuenta, 'Vinculados' y no 'Vincular con…'", () => {
    const html = renderToStaticMarkup(
      <CustomerList initial={page([customer("g1", "guest", "Ana Núñez"), customer("h1", "holder", "Lucas Pérez")], { h1: [linked()] })} pending={[]} />,
    );
    expect(html.match(/Vincular con…/g)).toHaveLength(1);
    expect(html.match(/<h4[^>]*>.*?Vinculados/g)).toHaveLength(1);
    expect(html.indexOf("Ana Núñez")).toBeLessThan(html.indexOf("Vincular con…"));
    expect(html.indexOf("Vincular con…")).toBeLessThan(html.indexOf("Lucas Pérez"));
    expect(html.indexOf("Lucas Pérez")).toBeLessThan(html.indexOf("Vinculados a esta cuenta"));
  });

  it("lo pendiente va arriba de la lista", () => {
    const html = renderToStaticMarkup(
      <CustomerList initial={page([customer("h1", "holder", "Lucas Pérez")])} pending={[{ id: "l1", manualId: "m1", manualName: "Juan Gómez", targetName: "Lucas", linkedAt: 1 }]} />,
    );
    expect(html.indexOf("se registró con el mismo celular")).toBeLessThan(html.indexOf("Lucas Pérez"));
  });

  it("sin clientes, lo explica", () => {
    expect(renderToStaticMarkup(<CustomerList initial={page([])} pending={[]} />)).toContain("Todavía no hay clientes registrados");
  });
});
