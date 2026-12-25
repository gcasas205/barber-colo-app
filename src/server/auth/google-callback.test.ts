import { describe, expect, it, vi } from "vitest";
import type { GoogleEntry } from "@/modules/customers";
import type { CookieJar } from "./google";
import { handleGoogleCallback, type GoogleCallbackAuth } from "./google-callback";

// Spec 011, T5: la vuelta de Google (RF-3 a RF-7, RF-14, RF-16, RNF-1, RNF-2), con Supabase y el caso de uso simulados.

const googleUser = (over: Record<string, unknown> = {}) => ({
  id: "u-1",
  email: "ana@gmail.com",
  app_metadata: { provider: "google" },
  user_metadata: { full_name: "Ana" },
  identities: [{ provider: "google", identity_data: { email_verified: true } }],
  ...over,
});

const SESSION = { name: "sb-abcd-auth-token", value: "SESION", options: { path: "/", httpOnly: true } };

/** Supabase simulado: al canjear el código "escribe" la sesión en las cookies, como hace el cliente real. */
function setup(opts: { user?: unknown; exchangeError?: unknown; entry?: GoogleEntry; enterThrows?: boolean; exchangeThrows?: boolean; cookie?: string } = {}) {
  const signOut = vi.fn(async () => ({}));
  const exchange = vi.fn();
  const enter = vi.fn(async (...args: unknown[]): Promise<GoogleEntry> => {
    void args;
    if (opts.enterThrows) throw new Error("boom");
    return opts.entry ?? { kind: "customer", customerId: "c-1", profileComplete: true, destination: "/turnos" };
  });
  const connect = (jar: CookieJar) => {
    const auth: GoogleCallbackAuth = {
      exchangeCodeForSession: async (code) => {
        exchange(code);
        if (opts.exchangeThrows) throw new Error("red");
        if (opts.exchangeError) return { data: null, error: opts.exchangeError };
        jar.setAll([SESSION]);
        return { data: { user: "user" in opts ? opts.user : googleUser() }, error: null };
      },
      signOut,
    };
    return { auth };
  };
  const call = (url: string, cookie = opts.cookie) =>
    handleGoogleCallback(new Request(url, { headers: { host: "barber-colo.vercel.app", ...(cookie ? { cookie } : {}) } }), { connect, enter });
  return { call, signOut, exchange, enter };
}

const CB = "https://barber-colo.vercel.app/auth/callback";
const VERIFIER = "sb-abcd-auth-token-code-verifier=abc";
const setCookies = (res: Response) => res.headers.getSetCookie();
const sessionCookieSet = (res: Response) => setCookies(res).some((c) => c.startsWith("sb-abcd-auth-token=") && !c.includes("Max-Age=0"));

describe("GET /auth/callback: la vuelta bien hecha (RF-3, RF-7, RF-14)", () => {
  it("cliente que vuelve con el perfil completo: a sus turnos, con la sesión puesta", async () => {
    const t = setup();
    const res = await t.call(`${CB}?code=abc`);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/turnos");
    expect(t.exchange).toHaveBeenCalledWith("abc");
    expect(sessionCookieSet(res)).toBe(true);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("cliente nuevo (perfil incompleto): a completar el perfil", async () => {
    const t = setup({ entry: { kind: "customer", customerId: "c-2", profileComplete: false, destination: "/perfil" } });
    expect((await t.call(`${CB}?code=abc`)).headers.get("location")).toBe("/perfil");
  });

  it("Colo: a su agenda", async () => {
    const t = setup({ entry: { kind: "barber", destination: "/colo" } });
    const res = await t.call(`${CB}?code=abc`);
    expect(res.headers.get("location")).toBe("/colo");
    expect(sessionCookieSet(res)).toBe(true);
  });

  it("le pasa al caso de uso lo que informó Google, leído de la sesión verificada y no del pedido", async () => {
    const t = setup();
    await t.call(`${CB}?code=abc&email=colo@gmail.com&name=Colo&verified=true`);
    expect(t.enter).toHaveBeenCalledWith({ userId: "u-1", email: "ana@gmail.com", emailVerified: true, name: "Ana" });
  });

  it("RF-6: ignora cualquier destino que venga en la dirección", async () => {
    for (const q of ["next=https://otro.sitio", "redirect=//otro.sitio", "redirect_to=https://otro.sitio", "next=/colo/ajustes"]) {
      const t = setup();
      expect((await t.call(`${CB}?code=abc&${q}`)).headers.get("location"), q).toBe("/turnos");
    }
  });
});

describe("GET /auth/callback: lo que no entra (RF-4, RF-5, RF-16, RNF-1)", () => {
  const failed = (res: Response) => {
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/?error=google");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(sessionCookieSet(res)).toBe(false); // RNF-1: ninguna cookie de sesión
  };

  it("sin código: vuelve al ingreso con el aviso y no llama a Supabase", async () => {
    const t = setup();
    failed(await t.call(CB));
    expect(t.exchange).not.toHaveBeenCalled();
  });

  it("la persona canceló en Google (error=access_denied): aviso, sin canjear nada", async () => {
    const t = setup();
    failed(await t.call(`${CB}?error=access_denied&error_code=access_denied&error_description=User+denied`));
    expect(t.exchange).not.toHaveBeenCalled();
  });

  it("con error y código a la vez, gana el error", async () => {
    const t = setup();
    failed(await t.call(`${CB}?error=server_error&code=abc`));
    expect(t.exchange).not.toHaveBeenCalled();
  });

  it("código inventado o vencido (Supabase devuelve error): aviso y sin sesión", async () => {
    const t = setup({ exchangeError: { message: "invalid flow state" } });
    failed(await t.call(`${CB}?code=inventado`));
    expect(t.enter).not.toHaveBeenCalled();
  });

  it("Supabase lanza (caído, sin red): aviso y sin sesión", async () => {
    failed(await setup({ exchangeThrows: true }).call(`${CB}?code=abc`));
  });

  it("RF-5: email sin verificar → denegado, se cierra la sesión recién creada y no se le entrega ninguna", async () => {
    const t = setup({ entry: { kind: "denied" } });
    failed(await t.call(`${CB}?code=abc`));
    expect(t.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("la sesión no es de Google (otro proveedor): no entra", async () => {
    const t = setup({ user: googleUser({ app_metadata: { provider: "email" } }) });
    failed(await t.call(`${CB}?code=abc`));
    expect(t.enter).not.toHaveBeenCalled();
    expect(t.signOut).toHaveBeenCalled();
  });

  it("sin usuario en la respuesta: no entra", async () => {
    const t = setup({ user: undefined });
    failed(await t.call(`${CB}?code=abc`));
    expect(t.enter).not.toHaveBeenCalled();
  });

  it("el caso de uso falla (la base no responde): aviso, sesión cerrada y sin cookies de sesión", async () => {
    const t = setup({ enterThrows: true });
    failed(await t.call(`${CB}?code=abc`));
    expect(t.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("un destino que no está en la lista cerrada no se sigue", async () => {
    const t = setup({ entry: { kind: "customer", customerId: "c", profileComplete: true, destination: "https://otro.sitio" as never } });
    failed(await t.call(`${CB}?code=abc`));
  });

  it("si falla, también se borra el verificador del código que había quedado en el dispositivo", async () => {
    const res = await setup({ exchangeError: {}, cookie: `${VERIFIER}; otra=1` }).call(`${CB}?code=abc`);
    expect(setCookies(res).some((c) => c.startsWith("sb-abcd-auth-token-code-verifier=;") && c.includes("Max-Age=0"))).toBe(true);
    expect(setCookies(res).some((c) => c.startsWith("otra="))).toBe(false);
  });

  it("si signOut también falla, igual vuelve con el aviso", async () => {
    const t = setup({ entry: { kind: "denied" } });
    t.signOut.mockRejectedValueOnce(new Error("x"));
    failed(await t.call(`${CB}?code=abc`));
  });
});

describe("GET /auth/callback: no deja rastros (RNF-2)", () => {
  it("ni éxito ni fallas escriben nada en los registros del servidor", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    for (const t of [setup(), setup({ exchangeError: { message: "ana@gmail.com abc" } }), setup({ enterThrows: true }), setup({ entry: { kind: "denied" } })]) {
      await t.call(`${CB}?code=abc`);
    }
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
