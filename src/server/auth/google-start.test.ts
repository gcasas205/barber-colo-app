import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startGoogleSignIn, type GoogleStartAuth } from "./google-start";
import type { createCookieJar } from "./google";

// Spec 011, T4: el pedido a Google (RF-2, RF-4, RF-15, RF-16, RNF-2), con un cliente de Supabase simulado.

const SUPABASE = "https://abcd.supabase.co";
const AUTHORIZE = `${SUPABASE}/auth/v1/authorize?provider=google&redirect_to=x&code_challenge=c&code_challenge_method=s256`;
const VERIFIER = "sb-abcd-auth-token-code-verifier";

type Jar = ReturnType<typeof createCookieJar>;
type Call = Parameters<GoogleStartAuth["signInWithOAuth"]>[0];

/** Como el cliente real: escribe la cookie del verificador al armar el pedido y devuelve la dirección de Supabase. */
function fakeAuth(jar: Jar, calls: Call[], result: Awaited<ReturnType<GoogleStartAuth["signInWithOAuth"]>> | Error = { data: { url: AUTHORIZE }, error: null }): GoogleStartAuth {
  return {
    signInWithOAuth: async (credentials) => {
      calls.push(credentials);
      jar.setAll([{ name: VERIFIER, value: "base64-verificador", options: { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600 } }], {
        "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0",
      });
      if (result instanceof Error) throw result;
      return result;
    },
  };
}

const request = (url = "https://barber-colo.vercel.app/auth/google", headers: Record<string, string> = {}) =>
  new Request(url, { headers: { host: "barber-colo.vercel.app", ...headers } });

const spies = () => (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));

let calls: Call[];
beforeEach(() => {
  calls = [];
});
afterEach(() => vi.restoreAllMocks());

describe("startGoogleSignIn", () => {
  it("RF-2: redirige a la dirección que devuelve Supabase, pidiendo Google, elegir cuenta y la vuelta de la app", async () => {
    const res = await startGoogleSignIn(request(), { connect: (jar) => ({ auth: fakeAuth(jar, calls), supabaseUrl: SUPABASE }) });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(AUTHORIZE);
    expect(calls).toEqual([
      {
        provider: "google",
        options: { redirectTo: "https://barber-colo.vercel.app/auth/callback", skipBrowserRedirect: true, queryParams: { prompt: "select_account" } },
      },
    ]);
  });

  it("RNF-1: la cookie del verificador viaja en la redirección, httpOnly, y la respuesta no se guarda en cachés", async () => {
    const res = await startGoogleSignIn(request(), { connect: (jar) => ({ auth: fakeAuth(jar, calls), supabaseUrl: SUPABASE }) });
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith(`${VERIFIER}=`));
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Path=\//i);
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
  });

  it("RF-6: nada de la dirección del pedido (next, redirect_to) cambia la vuelta", async () => {
    const res = await startGoogleSignIn(request("https://barber-colo.vercel.app/auth/google?next=https://otro.sitio&redirect_to=https://otro.sitio/x"), {
      connect: (jar) => ({ auth: fakeAuth(jar, calls), supabaseUrl: SUPABASE }),
    });
    expect(res.headers.get("location")).toBe(AUTHORIZE);
    expect(calls[0]!.options!.redirectTo).toBe("https://barber-colo.vercel.app/auth/callback");
  });

  it("RF-15: con la dirección propia, la vuelta es a la dirección propia (mismo código)", async () => {
    await startGoogleSignIn(request("https://elcolo.example/auth/google", { host: "elcolo.example" }), { connect: (jar) => ({ auth: fakeAuth(jar, calls), supabaseUrl: SUPABASE }) });
    expect(calls[0]!.options!.redirectTo).toBe("https://elcolo.example/auth/callback");
  });

  it("el cliente recibe las cookies del pedido", async () => {
    let seen: { name: string; value: string }[] = [];
    await startGoogleSignIn(request(undefined, { cookie: "a=1; b=dos" }), {
      connect: (jar) => ({
        auth: {
          signInWithOAuth: async () => {
            seen = await jar.getAll();
            return { data: { url: AUTHORIZE }, error: null };
          },
        },
        supabaseUrl: SUPABASE,
      }),
    });
    expect(seen).toEqual([
      { name: "a", value: "1" },
      { name: "b", value: "dos" },
    ]);
  });
});

describe("RF-4 y RF-16: si algo falla, vuelve al ingreso con el aviso y sin cookies", () => {
  const FAILURE = "/?error=google";
  const noCookies = (res: Response) => expect(res.headers.getSetCookie()).toEqual([]);

  it("Supabase devuelve un error", async () => {
    const res = await startGoogleSignIn(request(), { connect: (jar) => ({ auth: fakeAuth(jar, calls, { data: { url: null }, error: new Error("provider is not enabled") }), supabaseUrl: SUPABASE }) });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(FAILURE);
    noCookies(res);
  });

  it("Supabase lanza una excepción", async () => {
    const res = await startGoogleSignIn(request(), { connect: (jar) => ({ auth: fakeAuth(jar, calls, new Error("red caída")), supabaseUrl: SUPABASE }) });
    expect(res.headers.get("location")).toBe(FAILURE);
    noCookies(res);
  });

  it("no devuelve dirección", async () => {
    const res = await startGoogleSignIn(request(), { connect: (jar) => ({ auth: fakeAuth(jar, calls, { data: { url: null }, error: null }), supabaseUrl: SUPABASE }) });
    expect(res.headers.get("location")).toBe(FAILURE);
    noCookies(res);
  });

  it("devuelve una dirección que no es de Supabase: no se sigue", async () => {
    const res = await startGoogleSignIn(request(), {
      connect: (jar) => ({ auth: fakeAuth(jar, calls, { data: { url: "https://otro.example/auth/v1/authorize" }, error: null }), supabaseUrl: SUPABASE }),
    });
    expect(res.headers.get("location")).toBe(FAILURE);
    noCookies(res);
  });

  it("no se pudo armar el cliente (por ejemplo, faltan las variables de Supabase)", async () => {
    const res = await startGoogleSignIn(request(), {
      connect: () => {
        throw new Error("Faltan o son inválidas estas variables de entorno: NEXT_PUBLIC_SUPABASE_URL");
      },
    });
    expect(res.headers.get("location")).toBe(FAILURE);
    noCookies(res);
  });

  it("el pedido no trae un host válido: ni se le pregunta a Supabase", async () => {
    const res = await startGoogleSignIn(request(undefined, { host: "malo/ruta" }), { connect: (jar) => ({ auth: fakeAuth(jar, calls), supabaseUrl: SUPABASE }) });
    expect(res.headers.get("location")).toBe(FAILURE);
    expect(calls).toHaveLength(0);
    noCookies(res);
  });

  it("la respuesta de fallo tampoco se guarda en cachés", async () => {
    const res = await startGoogleSignIn(request(), { connect: () => { throw new Error("x"); } });
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
  });
});

describe("RNF-2: nada sensible en los registros del servidor", () => {
  it("ni con el pedido bien, ni con errores que traen direcciones, códigos o emails", async () => {
    const out = spies();
    const secret = "colo@gmail.com code=SECRETO token=eyJabc https://abcd.supabase.co/auth/v1/authorize?code_challenge=zzz";
    await startGoogleSignIn(request(), { connect: (jar) => ({ auth: fakeAuth(jar, calls), supabaseUrl: SUPABASE }) });
    await startGoogleSignIn(request(), { connect: (jar) => ({ auth: fakeAuth(jar, calls, { data: { url: null }, error: new Error(secret) }), supabaseUrl: SUPABASE }) });
    await startGoogleSignIn(request(), { connect: (jar) => ({ auth: fakeAuth(jar, calls, new Error(secret)), supabaseUrl: SUPABASE }) });
    await startGoogleSignIn(request(), { connect: () => { throw new Error(secret); } });
    for (const spy of out) expect(spy).not.toHaveBeenCalled();
  });
});
