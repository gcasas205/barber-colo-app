import { describe, expect, it } from "vitest";
import {
  appOrigin,
  callbackUrl,
  createCookieJar,
  destinationPath,
  GOOGLE_DESTINATIONS,
  isAuthorizeUrl,
  isGoogleDestination,
  readGoogleUser,
  redirectToFor,
} from "./google";

// Spec 011, T3: lo que decide la app en el ingreso con Google, sin Next ni Supabase (RF-6, RF-15).

const headers = (h: Record<string, string>) => new Headers(h);

describe("appOrigin: la dirección de la app a partir del pedido (RF-15)", () => {
  it("con la dirección de Vercel: https y el mismo host", () => {
    expect(appOrigin(headers({ host: "barber-colo.vercel.app" }))).toBe("https://barber-colo.vercel.app");
  });

  it("con la dirección propia, igual: no hay nada atado a una sola dirección", () => {
    expect(appOrigin(headers({ host: "elcolo.example" }))).toBe("https://elcolo.example");
  });

  it("detrás del proxy de Vercel manda x-forwarded-host", () => {
    expect(appOrigin(headers({ host: "interno.local", "x-forwarded-host": "barber-colo.vercel.app", "x-forwarded-proto": "https" }))).toBe(
      "https://barber-colo.vercel.app",
    );
  });

  it("si x-forwarded-host trae varios valores, vale el primero", () => {
    expect(appOrigin(headers({ "x-forwarded-host": "elcolo.example, otro.example" }))).toBe("https://elcolo.example");
  });

  it("en local es http y conserva el puerto", () => {
    expect(appOrigin(headers({ host: "localhost:3100" }))).toBe("http://localhost:3100");
    expect(appOrigin(headers({ host: "127.0.0.1:3100" }))).toBe("http://127.0.0.1:3100");
  });

  it("fuera de local siempre es https, aunque el pedido diga http", () => {
    expect(appOrigin(headers({ host: "elcolo.example", "x-forwarded-proto": "http" }))).toBe("https://elcolo.example");
  });

  it("pasa el host a minúsculas", () => {
    expect(appOrigin(headers({ host: "ElColo.Example" }))).toBe("https://elcolo.example");
  });

  it("sin host no hay dirección", () => {
    expect(appOrigin(headers({}))).toBeNull();
    expect(appOrigin(headers({ host: "" }))).toBeNull();
  });

  it("rechaza hosts raros: con ruta, credenciales, espacios, esquema, query o fragmento", () => {
    for (const host of ["elcolo.example/x", "usuario@elcolo.example", "elcolo example", "https://elcolo.example", "elcolo.example?a=1", "elcolo.example#a", "elcolo.example\\x", "-elcolo.example", "elcolo..example", ".elcolo.example", "elcolo.example.", "[::1]:3000", "ñandú.example"]) {
      expect(appOrigin(headers({ host })), host).toBeNull();
    }
  });

  it("rechaza puertos inválidos y hosts demasiado largos", () => {
    expect(appOrigin(headers({ host: "elcolo.example:0" }))).toBeNull();
    expect(appOrigin(headers({ host: "elcolo.example:99999" }))).toBeNull();
    expect(appOrigin(headers({ host: "elcolo.example:abc" }))).toBeNull();
    expect(appOrigin(headers({ host: `${"a".repeat(250)}.example` }))).toBeNull();
  });

  it("un x-forwarded-host inválido no se reemplaza por el host (no se adivina)", () => {
    expect(appOrigin(headers({ host: "elcolo.example", "x-forwarded-host": "malo/ruta" }))).toBeNull();
  });
});

describe("callbackUrl y redirectToFor: la dirección de vuelta (RF-6, RF-15)", () => {
  it("es el origen más /auth/callback, sin parámetros", () => {
    expect(callbackUrl("https://elcolo.example")).toBe("https://elcolo.example/auth/callback");
  });

  it("sale solo de los encabezados: un next=https://otro.sitio del pedido no la cambia", () => {
    // La función no recibe la dirección del pedido (solo sus encabezados), así que nada de lo que traiga puede entrar.
    expect(redirectToFor(headers({ host: "barber-colo.vercel.app" }))).toBe("https://barber-colo.vercel.app/auth/callback");
    expect(redirectToFor.length).toBe(1);
  });

  it("sin host válido no hay dirección de vuelta", () => {
    expect(redirectToFor(headers({ host: "malo/ruta" }))).toBeNull();
  });
});

describe("destinos: la lista cerrada de a dónde va la persona (RF-3, RF-4, RF-6)", () => {
  it("son rutas de la propia app, sin esquema ni host", () => {
    expect(GOOGLE_DESTINATIONS).toEqual({ barber: "/colo", profile: "/perfil", turnos: "/turnos", failure: "/?error=google" });
    for (const path of Object.values(GOOGLE_DESTINATIONS)) expect(path.startsWith("/") && !path.startsWith("//")).toBe(true);
  });

  it("destinationPath devuelve la ruta de cada uno", () => {
    expect(destinationPath("barber")).toBe("/colo");
    expect(destinationPath("failure")).toBe("/?error=google");
  });

  it("isGoogleDestination solo acepta los nombres de la lista: nada que venga de afuera", () => {
    expect(isGoogleDestination("profile")).toBe(true);
    for (const x of ["https://otro.sitio", "/colo", "//otro.sitio", "", "constructor", "__proto__", null, undefined, 3, {}]) {
      expect(isGoogleDestination(x), String(x)).toBe(false);
    }
  });
});

describe("readGoogleUser: los datos de la sesión que informa Supabase (RF-5, RF-7, RF-10)", () => {
  const user = (over: Record<string, unknown> = {}) => ({
    id: "u-1",
    email: "Colo@Gmail.com",
    app_metadata: { provider: "google", providers: ["google"] },
    user_metadata: { email_verified: true, full_name: "Colo Barbero", name: "Otro Nombre" },
    // Lo que Google dijo de verdad: la persona no puede editarlo (a diferencia de `user_metadata`).
    identities: [{ provider: "google", identity_data: { email_verified: true } }],
    ...over,
  });

  it("lee id, email, verificado y nombre", () => {
    expect(readGoogleUser(user())).toEqual({ userId: "u-1", email: "Colo@Gmail.com", emailVerified: true, name: "Colo Barbero" });
  });

  it("si no hay full_name usa name", () => {
    expect(readGoogleUser(user({ user_metadata: { email_verified: true, name: "Solo Name" } }))?.name).toBe("Solo Name");
  });

  it("sin nombre, el nombre es null", () => {
    expect(readGoogleUser(user({ user_metadata: { email_verified: true } }))?.name).toBeNull();
    expect(readGoogleUser(user({ user_metadata: { email_verified: true, full_name: "   ", name: "" } }))?.name).toBeNull();
  });

  it("recorta espacios del nombre y del email", () => {
    const r = readGoogleUser(user({ email: "  colo@gmail.com ", user_metadata: { email_verified: true, full_name: "  Colo  " } }));
    expect(r).toMatchObject({ email: "colo@gmail.com", name: "Colo" });
  });

  it("verificado solo con true exacto en la identidad de Google (no con 'true', 1 ni ausente)", () => {
    for (const v of ["true", 1, null, undefined]) {
      const identities = [{ provider: "google", identity_data: { email_verified: v } }];
      expect(readGoogleUser(user({ identities }))?.emailVerified, String(v)).toBe(false);
    }
    expect(readGoogleUser(user({ identities: [{ provider: "google", identity_data: {} }] }))?.emailVerified).toBe(false);
  });

  it("no se fía de user_metadata: la persona puede editarlo con su propia sesión", () => {
    const identities = [{ provider: "google", identity_data: { email_verified: false } }];
    expect(readGoogleUser(user({ identities, user_metadata: { email_verified: true, full_name: "A" } }))?.emailVerified).toBe(false);
  });

  it("sin identidades, o sin la de Google, no está verificado (falla cerrado)", () => {
    expect(readGoogleUser(user({ identities: undefined }))?.emailVerified).toBe(false);
    expect(readGoogleUser(user({ identities: [] }))?.emailVerified).toBe(false);
    expect(readGoogleUser(user({ identities: "x" }))?.emailVerified).toBe(false);
    expect(readGoogleUser(user({ identities: [{ provider: "email", identity_data: { email_verified: true } }] }))?.emailVerified).toBe(false);
  });

  it("sin email o con un email que no es texto, el email es null", () => {
    expect(readGoogleUser(user({ email: undefined }))?.email).toBeNull();
    expect(readGoogleUser(user({ email: "" }))?.email).toBeNull();
    expect(readGoogleUser(user({ email: 42 }))?.email).toBeNull();
  });

  it("tolera campos que faltan o de otro tipo, sin lanzar", () => {
    expect(readGoogleUser(user({ user_metadata: null }))).toMatchObject({ emailVerified: true, name: null });
    expect(readGoogleUser(user({ user_metadata: "x" }))).toMatchObject({ emailVerified: true, name: null });
    expect(readGoogleUser(user({ user_metadata: { email_verified: true, full_name: 42, name: {} } }))?.name).toBeNull();
  });

  it("no es una cuenta de Google → null (proveedor distinto, anónimo o sin proveedor)", () => {
    expect(readGoogleUser(user({ app_metadata: { provider: "email" } }))).toBeNull();
    expect(readGoogleUser(user({ app_metadata: {} }))).toBeNull();
    expect(readGoogleUser(user({ app_metadata: null }))).toBeNull();
    expect(readGoogleUser(user({ is_anonymous: true, app_metadata: { provider: "anonymous" } }))).toBeNull();
  });

  it("sin id → null; y cualquier cosa que no sea un objeto → null", () => {
    expect(readGoogleUser(user({ id: undefined }))).toBeNull();
    expect(readGoogleUser(user({ id: "" }))).toBeNull();
    for (const x of [null, undefined, "x", 3, []]) expect(readGoogleUser(x), String(x)).toBeNull();
  });
});

describe("isAuthorizeUrl: el pedido que devuelve Supabase va a Supabase", () => {
  const base = "https://abcd.supabase.co";

  it("acepta la dirección de autorización del propio proyecto", () => {
    expect(isAuthorizeUrl(`${base}/auth/v1/authorize?provider=google&redirect_to=x`, base)).toBe(true);
  });

  it("en local (http y puerto) también, si coincide con la de Supabase", () => {
    expect(isAuthorizeUrl("http://127.0.0.1:54321/auth/v1/authorize?provider=google", "http://127.0.0.1:54321")).toBe(true);
  });

  it("rechaza otro origen, otro esquema, algo que no es una dirección y lo que no es texto", () => {
    for (const x of ["https://otro.example/auth/v1/authorize", "http://abcd.supabase.co/auth/v1/authorize", "https://abcd.supabase.co.malo.example/auth/v1/authorize", "javascript:alert(1)", "no es una dirección", "", null, undefined, 3, {}]) {
      expect(isAuthorizeUrl(x, base), String(x)).toBe(false);
    }
  });

  it("rechaza una dirección con credenciales aunque el host sea el mismo", () => {
    expect(isAuthorizeUrl("https://usuario:clave@abcd.supabase.co/auth/v1/authorize", base)).toBe(false);
  });
});

describe("createCookieJar: las cookies de la respuesta (RNF-1)", () => {
  const options = { httpOnly: true, sameSite: "lax", path: "/" } as const;

  it("getAll devuelve las del pedido", async () => {
    const jar = createCookieJar([{ name: "a", value: "1" }]);
    expect(await jar.getAll()).toEqual([{ name: "a", value: "1" }]);
  });

  it("lo que se escribe se ve enseguida en getAll (el cliente de Supabase lo consulta entre escrituras)", async () => {
    const jar = createCookieJar([{ name: "a", value: "1" }]);
    jar.setAll([{ name: "b", value: "2", options }, { name: "a", value: "3", options }], {});
    expect(await jar.getAll()).toEqual([
      { name: "a", value: "3" },
      { name: "b", value: "2" },
    ]);
  });

  it("una cookie borrada (vacía, maxAge 0) deja de verse", async () => {
    const jar = createCookieJar([{ name: "a", value: "1" }]);
    jar.setAll([{ name: "a", value: "", options: { ...options, maxAge: 0 } }], {});
    expect(await jar.getAll()).toEqual([]);
  });

  it("applyTo pone en la respuesta todas las cookies escritas y los encabezados que pidió Supabase", () => {
    const jar = createCookieJar([]);
    jar.setAll([{ name: "sb-code-verifier", value: "v", options }], { "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0", Pragma: "no-cache" });
    const set: unknown[] = [];
    const head: Record<string, string> = {};
    jar.applyTo({ cookies: { set: (name: string, value: string, o: unknown) => set.push([name, value, o]) }, headers: { set: (k: string, v: string) => (head[k] = v) } });
    expect(set).toEqual([["sb-code-verifier", "v", options]]);
    expect(head).toEqual({ "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0", Pragma: "no-cache" });
  });

  it("sin escrituras no agrega nada a la respuesta", () => {
    const jar = createCookieJar([]);
    let touched = false;
    jar.applyTo({ cookies: { set: () => (touched = true) }, headers: { set: () => (touched = true) } });
    expect(touched).toBe(false);
  });
});
