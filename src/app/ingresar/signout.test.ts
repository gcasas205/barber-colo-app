import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({
  unsubscribe: vi.fn(),
  forgetUser: vi.fn(),
  signOut: vi.fn(async () => ({})),
  redirect: vi.fn(() => {
    throw new Error("REDIRECT");
  }),
  actor: { kind: "customer", userId: "u1" } as Record<string, unknown>,
}));
vi.mock("next/navigation", () => ({ redirect: m.redirect }));
vi.mock("@/modules/customers", () => ({}));
vi.mock("@/server/customers", () => ({}));
vi.mock("@/shared/config/env", () => ({ authEnv: () => ({}) }));
vi.mock("@/server/auth/supabase", () => ({ supabaseServer: async () => ({ auth: { signOut: m.signOut } }) }));
vi.mock("@/server/auth/actor", () => ({ getActor: async () => m.actor }));
vi.mock("@/modules/notifications", () => ({ unsubscribe: m.unsubscribe, forgetUser: m.forgetUser }));
vi.mock("@/server/notifications", () => ({ notificationsDeps: () => ({ transaction: (fn: (tx: string) => unknown) => fn("tx") }) }));

const { signOut, signOutEverywhere } = await import("./actions");
const form = (endpoint?: string) => {
  const f = new FormData();
  if (endpoint !== undefined) f.set("endpoint", endpoint);
  return f;
};

beforeEach(() => vi.clearAllMocks());

describe("cerrar sesión (spec 006, RF-11)", () => {
  it("borra la suscripción de este celular antes de salir", async () => {
    await expect(signOut(form("https://push.example.com/e"))).rejects.toThrow("REDIRECT");
    expect(m.unsubscribe).toHaveBeenCalledWith(expect.anything(), m.actor, "https://push.example.com/e");
    expect(m.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("sin suscripción (o sin formulario) sale igual", async () => {
    await expect(signOut(form())).rejects.toThrow("REDIRECT");
    await expect(signOut()).rejects.toThrow("REDIRECT");
    expect(m.unsubscribe).not.toHaveBeenCalled();
    expect(m.signOut).toHaveBeenCalledTimes(2);
  });

  it("si borrar la suscripción falla, sale igual", async () => {
    m.unsubscribe.mockRejectedValueOnce(new Error("db"));
    await expect(signOut(form("https://push.example.com/e"))).rejects.toThrow("REDIRECT");
    expect(m.signOut).toHaveBeenCalled();
  });

  it("Colo sale de todos los dispositivos: se borran todas sus suscripciones", async () => {
    m.actor = { kind: "barber", userId: "colo" };
    await expect(signOutEverywhere()).rejects.toThrow("REDIRECT");
    expect(m.forgetUser).toHaveBeenCalledWith("tx", "colo");
    expect(m.signOut).toHaveBeenCalledWith({ scope: "global" });
  });
});
