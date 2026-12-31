import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CustomerListItem } from "@/modules/customers";

vi.mock("./actions", () => ({ loadMoreCustomers: vi.fn(), saveNicknameAction: vi.fn() }));
vi.mock("./link-actions", () => ({ linkCustomersAction: vi.fn(), searchLinkTargetsAction: vi.fn(), unlinkCustomerAction: vi.fn(), approveLinkingAction: vi.fn(), rejectLinkingAction: vi.fn() }));
vi.mock("./manual-actions", () => ({ searchCustomersAction: vi.fn() }));
vi.mock("./agenda-actions", () => ({}));
vi.mock("./confirm-actions", () => ({}));
vi.mock("./attendance-actions", () => ({}));
const { CustomerList } = await import("./CustomerList");

const item = (id: string, name: string): CustomerListItem => ({
  id, role: "holder", fullName: name, phone: "+5491138163491" as CustomerListItem["phone"], nickname: null, isDemo: false, createdAt: new Date(), linked: [],
});

describe("lista de clientes con búsqueda (D7)", () => {
  it("el buscador va arriba de la lista y la lista sigue igual (tarjetas, 'Ver más')", () => {
    const html = renderToStaticMarkup(<CustomerList initial={[item("1", "Lucas"), item("2", "Martín")]} next={{ createdAt: new Date(), id: "2" } as never} />);
    expect(html.indexOf("Buscar un cliente")).toBeGreaterThanOrEqual(0);
    expect(html.indexOf("Buscar un cliente")).toBeLessThan(html.indexOf("Lucas"));
    expect(html.match(/<article/g)).toHaveLength(2);
    expect(html).toContain("Ver más");
  });

  it("sin clientes dice que todavía no hay y no ofrece buscar", () => {
    const html = renderToStaticMarkup(<CustomerList initial={[]} next={null} />);
    expect(html).toContain("Todavía no hay clientes registrados.");
    expect(html).not.toContain("Buscar un cliente");
  });
});
