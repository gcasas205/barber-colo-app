import { parseCookieHeader } from "@supabase/ssr";
import { NextResponse } from "next/server";
import { createCookieJar, destinationPath, GOOGLE_PROVIDER, isAuthorizeUrl, redirectToFor, type CookieJar } from "./google";

/**
 * El pedido a Google (spec 011, T4). Sin `server-only` ni lectura del entorno: la ruta le pasa cómo armar el cliente de
 * Supabase y así se prueba con uno simulado. `/auth/callback` (T5) arma sus respuestas igual: redirección con
 * `Cache-Control: no-store` y las cookies de `createCookieJar` puestas a mano.
 */

/** Lo único que se usa del cliente de Supabase. */
export type GoogleStartAuth = {
  signInWithOAuth(credentials: {
    provider: "google";
    options: { redirectTo: string; skipBrowserRedirect: true; queryParams: { prompt: "select_account" } };
  }): Promise<{ data: { url?: string | null } | null; error: unknown }>;
};

export type GoogleStartDeps = {
  /** Arma el cliente de Supabase con las cookies del pedido; `supabaseUrl` es la de su proyecto. */
  connect(jar: CookieJar): { auth: GoogleStartAuth; supabaseUrl: string };
};

/** Una redirección que nunca se guarda en cachés (la respuesta lleva cookies de sesión). */
export function redirectResponse(location: string): NextResponse {
  return new NextResponse(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
}

/**
 * RF-2: manda a la persona a la pantalla de Google, pasando por Supabase (código de un solo uso). La dirección de
 * vuelta sale de los encabezados del pedido (RF-15) y nunca de su dirección (RF-6).
 *
 * RF-4 y RF-16: si algo falla (host raro, Supabase caído o sin Google, variables que faltan), vuelve al ingreso con
 * el aviso, sin cookies. No registra nada: ni la dirección de vuelta, ni códigos, ni emails (RNF-2).
 */
export async function startGoogleSignIn(request: Request, deps: GoogleStartDeps): Promise<NextResponse> {
  const failure = () => redirectResponse(destinationPath("failure"));
  try {
    const redirectTo = redirectToFor(request.headers);
    if (!redirectTo) return failure();
    const jar = createCookieJar(parseCookieHeader(request.headers.get("cookie") ?? ""));
    const { auth, supabaseUrl } = deps.connect(jar);
    const { data, error } = await auth.signInWithOAuth({
      provider: GOOGLE_PROVIDER,
      // `select_account`: quien tiene dos cuentas de Google elige con cuál entra (caso límite 3 de la spec).
      options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: "select_account" } },
    });
    const url = data?.url;
    if (error || !isAuthorizeUrl(url, supabaseUrl)) return failure();
    const response = redirectResponse(url);
    jar.applyTo(response); // la cookie del verificador PKCE viaja con la redirección (RNF-1)
    return response;
  } catch {
    return failure();
  }
}
