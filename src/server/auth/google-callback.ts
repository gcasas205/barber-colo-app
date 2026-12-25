import { parseCookieHeader } from "@supabase/ssr";
import type { NextResponse } from "next/server";
import type { GoogleEntry, GoogleIdentity } from "@/modules/customers";
import { createCookieJar, destinationPath, GOOGLE_DESTINATIONS, readGoogleUser, type CookieJar } from "./google";
import { redirectResponse } from "./google-start";

/**
 * La vuelta de Google (spec 011, T5). Sin `server-only` ni lectura del entorno: la ruta le pasa cómo armar el cliente
 * de Supabase y qué hacer con la persona, y así se prueba con simulados. Hermana de `startGoogleSignIn`.
 */

/** Lo único que se usa del cliente de Supabase. */
export type GoogleCallbackAuth = {
  exchangeCodeForSession(code: string): Promise<{ data: { user?: unknown } | null; error: unknown }>;
  signOut(options: { scope: "local" }): Promise<unknown>;
};

export type GoogleCallbackDeps = {
  connect(jar: CookieJar): { auth: GoogleCallbackAuth };
  /** Decide qué pasa con la persona (spec 011, T2: `enterWithGoogle`). */
  enter(who: GoogleIdentity): Promise<GoogleEntry>;
};

/** Cookie donde Supabase guarda el verificador del código (PKCE); a veces en partes (`.0`, `.1`). */
const VERIFIER = /-code-verifier(\.\d+)?$/;

/** RF-4: de vuelta al ingreso con el aviso, sin ninguna cookie de sesión; y se borra el verificador, que ya no sirve. */
function failure(request: Request): NextResponse {
  const response = redirectResponse(destinationPath("failure"));
  for (const { name } of parseCookieHeader(request.headers.get("cookie") ?? "")) {
    if (VERIFIER.test(name)) response.cookies.set(name, "", { path: "/", maxAge: 0 });
  }
  return response;
}

/** El destino tiene que ser una de las rutas de la lista cerrada (RF-6): nada que venga de afuera decide. */
const isKnownDestination = (path: string) => (Object.values(GOOGLE_DESTINATIONS) as string[]).includes(path) && path !== GOOGLE_DESTINATIONS.failure;

/**
 * RF-3: Google devuelve a la persona con un código de un solo uso. Se canjea por la sesión, se leen los datos
 * verificados **de esa sesión** (nunca de la dirección: RF-5, RF-6) y recién ahí se decide. Las cookies de sesión
 * solo viajan en el éxito (RNF-1): si algo falla, la sesión recién creada se cierra y la persona no se lleva nada.
 *
 * RF-4 y RF-16: cualquier falla (cancelar en Google, código vencido o inventado, Supabase caído, la base sin
 * responder) termina igual: el ingreso con "No pudimos entrar con Google". No registra nada (RNF-2).
 */
export async function handleGoogleCallback(request: Request, deps: GoogleCallbackDeps): Promise<NextResponse> {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  // Si Google (o Supabase) avisa un error, se vuelve sin canjear nada, aunque venga también un código.
  if (!code || url.searchParams.has("error") || url.searchParams.has("error_code")) return failure(request);

  const jar = createCookieJar(parseCookieHeader(request.headers.get("cookie") ?? ""));
  let auth: GoogleCallbackAuth | null = null;
  try {
    auth = deps.connect(jar).auth;
    const { data, error } = await auth.exchangeCodeForSession(code);
    const who = error ? null : readGoogleUser(data?.user);
    const entry = who ? await deps.enter(who) : ({ kind: "denied" } as const);
    if (entry.kind === "denied" || !isKnownDestination(entry.destination)) {
      await closeSession(auth, !!data);
      return failure(request);
    }
    const response = redirectResponse(entry.destination);
    jar.applyTo(response);
    return response;
  } catch {
    if (auth) await closeSession(auth, true);
    return failure(request);
  }
}

/** Cierra la sesión que Supabase acaba de crear, para que no quede viva en el servidor sin dueño. */
async function closeSession(auth: GoogleCallbackAuth, created: boolean): Promise<void> {
  if (!created) return;
  try {
    await auth.signOut({ scope: "local" });
  } catch {
    // Nada que hacer: igual no se le entregó ninguna cookie.
  }
}
