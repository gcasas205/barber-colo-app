import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getClaims = vi.hoisted(() => vi.fn(async () => ({ data: null, error: null })));
const createServerClient = vi.hoisted(() => vi.fn(() => ({ auth: { getClaims } })));
vi.mock("@supabase/ssr", () => ({ createServerClient }));

const { proxy } = await import("./proxy");

const call = (path: string) => proxy(new NextRequest(`https://colo.test${path}`, { headers: { cookie: "sb-token=abc" } }));

afterEach(() => vi.unstubAllEnvs());
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_0123456789");
  createServerClient.mockClear();
  getClaims.mockClear();
});

describe("proxy: CSP con nonce y sesión (spec 002, 005)", () => {
  it("las pantallas con sesión llevan la CSP con nonce y renuevan la sesión", async () => {
    const res = await call("/turnos");
    expect(res.headers.get("Content-Security-Policy")).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(createServerClient).toHaveBeenCalledTimes(1);
    expect(getClaims).toHaveBeenCalledTimes(1);
  });

  it("la página del enlace lleva la misma CSP con nonce, pero no abre ni renueva ninguna sesión (RNF-1)", async () => {
    const res = await call("/t");
    expect(res.headers.get("Content-Security-Policy")).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(createServerClient).not.toHaveBeenCalled();
    expect(getClaims).not.toHaveBeenCalled();
  });

  it("en desarrollo la CSP permite eval (lo pide Next); en producción y en pruebas, no", async () => {
    const script = async () => (await call("/turnos")).headers.get("Content-Security-Policy")!.match(/script-src [^;]*/)![0];
    expect(await script()).not.toContain("unsafe-eval");
    vi.stubEnv("NODE_ENV", "development");
    expect(await script()).toContain("'unsafe-eval'");
  });

  it("sin la dirección o sin la clave de Supabase no hay sesión que renovar, pero la CSP sigue", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect((await call("/turnos")).headers.get("Content-Security-Policy")).toContain("nonce-");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    expect((await call("/turnos")).headers.get("Content-Security-Policy")).toContain("nonce-");
    expect(createServerClient).not.toHaveBeenCalled();
  });

  it("la cookie de sesión no la lee el navegador, solo va en el mismo sitio y es segura en producción", async () => {
    const options = async () => {
      createServerClient.mockClear();
      await call("/turnos");
      return (createServerClient.mock.calls[0] as unknown as [string, string, { cookieOptions: Record<string, unknown> }])[2].cookieOptions;
    };
    expect(await options()).toEqual({ httpOnly: true, sameSite: "lax", secure: false, path: "/" });
    vi.stubEnv("NODE_ENV", "production");
    expect(await options()).toMatchObject({ httpOnly: true, secure: true });
  });

  it("cada pedido lleva un nonce distinto", async () => {
    const nonce = async () => (await call("/t")).headers.get("Content-Security-Policy")!.match(/nonce-([^']+)'/)![1];
    expect(await nonce()).not.toBe(await nonce());
  });
});
