import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: vi.fn() }) }));
const created = vi.hoisted(() => ({
  args: null as null | { url: string; key: string; options: { cookieOptions: unknown; cookies: { getAll: () => unknown; setAll: (c: unknown[], h?: unknown) => void } } },
  oauth: vi.fn(),
}));
vi.mock("@supabase/ssr", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@supabase/ssr")>()),
  createServerClient: (url: string, key: string, options: never) => {
    created.args = { url, key, options };
    return { auth: { signInWithOAuth: created.oauth } };
  },
}));

const route = await import("./route");
const { SESSION_COOKIE } = await import("@/server/auth/supabase");

const get = () => route.GET(new Request("https://barber-colo.vercel.app/auth/google?next=https://otro.sitio", { headers: { host: "barber-colo.vercel.app" } }));

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abcd.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_0123456789");
  created.args = null;
  created.oauth.mockReset().mockResolvedValue({ data: { url: "https://abcd.supabase.co/auth/v1/authorize?provider=google" }, error: null });
});

describe("GET /auth/google (spec 011, T4)", () => {
  it("RF-2: arma el cliente de servidor con la cookie de sesión de la app y redirige al pedido de Supabase", async () => {
    const res = await get();
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://abcd.supabase.co/auth/v1/authorize?provider=google");
    expect(created.args).toMatchObject({ url: "https://abcd.supabase.co", key: "sb_publishable_0123456789" });
    expect(created.args!.options.cookieOptions).toBe(SESSION_COOKIE);
  });

  it("RF-16: sin variables de Supabase vuelve al ingreso con el aviso (el resto de la app sigue andando)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    const res = await get();
    expect(res.headers.get("location")).toBe("/?error=google");
    expect(created.oauth).not.toHaveBeenCalled();
  });

  it("solo responde GET: no hay POST (Next contesta 405)", () => {
    expect(Object.keys(route).filter((k) => ["POST", "PUT", "PATCH", "DELETE"].includes(k))).toEqual([]);
  });
});
