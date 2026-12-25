import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: vi.fn() }) }));
const mocks = vi.hoisted(() => ({
  exchange: vi.fn(),
  signOut: vi.fn(async () => ({})),
  enter: vi.fn(),
  store: { tag: "tienda" },
}));
vi.mock("@supabase/ssr", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@supabase/ssr")>()),
  createServerClient: () => ({ auth: { exchangeCodeForSession: mocks.exchange, signOut: mocks.signOut } }),
}));
vi.mock("@/server/customers", () => ({ customersStore: () => mocks.store }));
vi.mock("@/modules/customers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/customers")>()),
  enterWithGoogle: mocks.enter,
}));

const route = await import("./route");

const get = (url = "https://barber-colo.vercel.app/auth/callback?code=abc") => route.GET(new Request(url, { headers: { host: "barber-colo.vercel.app" } }));
const user = {
  id: "u-1",
  email: "colo@gmail.com",
  app_metadata: { provider: "google" },
  user_metadata: { full_name: "Colo" },
  identities: [{ provider: "google", identity_data: { email_verified: true } }],
};

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abcd.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_0123456789");
  vi.stubEnv("BARBER_EMAIL", "colo@gmail.com");
  mocks.exchange.mockReset().mockResolvedValue({ data: { user }, error: null });
  mocks.enter.mockReset().mockResolvedValue({ kind: "barber", destination: "/colo" });
});

describe("GET /auth/callback (spec 011, T5): el cableado", () => {
  it("RF-7: le pasa al caso de uso la tienda de clientes, el email de Colo de la configuración y lo que dice Google", async () => {
    const res = await get();
    expect(res.headers.get("location")).toBe("/colo");
    expect(mocks.enter).toHaveBeenCalledWith(
      { store: mocks.store, barberEmail: "colo@gmail.com" },
      { userId: "u-1", email: "colo@gmail.com", emailVerified: true, name: "Colo" },
    );
  });

  it("RF-8: sin BARBER_EMAIL configurado, pasa null (nadie es barbero)", async () => {
    vi.stubEnv("BARBER_EMAIL", "  ");
    await get();
    expect(mocks.enter.mock.calls[0]![0]).toMatchObject({ barberEmail: null });
  });

  it("RF-16: sin las variables de Supabase vuelve al ingreso con el aviso", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    const res = await get();
    expect(res.headers.get("location")).toBe("/?error=google");
    expect(mocks.exchange).not.toHaveBeenCalled();
  });

  it("solo responde GET: no hay POST (Next contesta 405)", () => {
    expect(Object.keys(route).filter((k) => ["POST", "PUT", "PATCH", "DELETE"].includes(k))).toEqual([]);
  });
});
