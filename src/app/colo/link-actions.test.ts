import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({
  linkCustomers: vi.fn(),
  unlinkCustomer: vi.fn(),
  searchLinkTargets: vi.fn(),
  approveLinking: vi.fn(),
  rejectLinking: vi.fn(),
  revalidatePath: vi.fn(),
  issue: vi.fn(),
}));
vi.mock("@/modules/customers", () => ({
  linkCustomers: m.linkCustomers,
  unlinkCustomer: m.unlinkCustomer,
  searchLinkTargets: m.searchLinkTargets,
  approveLinking: m.approveLinking,
  rejectLinking: m.rejectLinking,
}));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));
vi.mock("@/server/auth/actor", () => ({ getActor: async () => "colo" }));
vi.mock("@/server/customers", () => ({ customersStore: () => "store" }));
vi.mock("@/server/links", () => ({ requestLinkIssuer: async () => ({ issue: m.issue }) }));

const { approveLinkingAction, linkCustomersAction, rejectLinkingAction, searchLinkTargetsAction, unlinkCustomerAction } = await import("./link-actions");

beforeEach(() => vi.clearAllMocks());

describe("acciones de Clientes (spec 005, T9)", () => {
  it("RF-19: busca con quién vincular y devuelve lo que necesita la pantalla", async () => {
    m.searchLinkTargets.mockResolvedValue([{ id: "h1", kind: "holder", name: "Lucas", nickname: null, phone: "+5491138163491", holderName: null }]);
    expect(await searchLinkTargetsAction("lu")).toEqual([{ id: "h1", kind: "holder", name: "Lucas", nickname: null, phone: "+5491138163491", holderName: null }]);
    expect(m.searchLinkTargets).toHaveBeenCalledWith({ store: "store" }, "colo", "lu");
    expect(await searchLinkTargetsAction(42)).toEqual([]);
  });

  it("vincular: si sale bien actualiza Clientes; si no, el error en palabras", async () => {
    m.linkCustomers.mockResolvedValueOnce({ ok: true, value: undefined });
    expect(await linkCustomersAction("m1", "h1")).toEqual({ ok: true });
    expect(m.linkCustomers).toHaveBeenCalledWith({ store: "store" }, "colo", "m1", "h1", expect.any(Date));
    expect(m.revalidatePath).toHaveBeenCalledWith("/colo/clientes");
    m.revalidatePath.mockClear();
    m.linkCustomers.mockResolvedValueOnce({ ok: false, error: "NOT_LINKABLE" });
    expect(await linkCustomersAction("m1", 5)).toEqual({ ok: false, error: expect.stringContaining("Ya no se puede vincular") });
    expect(m.linkCustomers).toHaveBeenLastCalledWith({ store: "store" }, "colo", "m1", "", expect.any(Date));
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  it("RF-22b: desvincular arma los enlaces nuevos con el emisor del pedido", async () => {
    m.unlinkCustomer.mockResolvedValueOnce({ ok: true, value: undefined });
    expect(await unlinkCustomerAction("m1")).toEqual({ ok: true });
    const deps = m.unlinkCustomer.mock.calls[0]![0];
    deps.newLink("a1");
    expect(m.issue).toHaveBeenCalledWith("a1");
    m.unlinkCustomer.mockResolvedValueOnce({ ok: false, error: "PHONE_TAKEN" });
    expect(await unlinkCustomerAction("m1")).toEqual({ ok: false, error: expect.stringContaining("tiene que cambiar su celular primero") });
    m.unlinkCustomer.mockResolvedValueOnce({ ok: false, error: "RARO" });
    expect(await unlinkCustomerAction("m1")).toEqual({ ok: false, error: "No pudimos guardar. Probá de nuevo." });
  });

  it("RF-18: aprobar y rechazar actualizan Clientes; si ya estaba resuelta o el celular lo tiene otro, lo dice en palabras", async () => {
    m.approveLinking.mockResolvedValueOnce({ ok: true, value: undefined });
    expect(await approveLinkingAction("m1")).toEqual({ ok: true });
    expect(m.approveLinking).toHaveBeenCalledWith({ store: "store" }, "colo", "m1", expect.any(Date));
    expect(m.revalidatePath).toHaveBeenCalledWith("/colo/clientes");
    m.revalidatePath.mockClear();
    m.rejectLinking.mockResolvedValueOnce({ ok: true, value: undefined });
    expect(await rejectLinkingAction("m1")).toEqual({ ok: true });
    expect(m.rejectLinking).toHaveBeenCalledWith({ store: "store" }, "colo", "m1", expect.any(Date));
    m.revalidatePath.mockClear();
    m.approveLinking.mockResolvedValueOnce({ ok: false, error: "NOT_PENDING" });
    expect(await approveLinkingAction(7)).toEqual({ ok: false, error: expect.stringContaining("ya se resolvió") });
    expect(m.approveLinking).toHaveBeenLastCalledWith({ store: "store" }, "colo", "", expect.any(Date));
    m.rejectLinking.mockResolvedValueOnce({ ok: false, error: "PHONE_TAKEN" });
    expect(await rejectLinkingAction("m1")).toEqual({ ok: false, error: expect.stringContaining("cambiar su celular primero") });
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });
});
