import "server-only";
import { createServerClient } from "@supabase/ssr";
import { authEnv } from "@/shared/config/env";
import type { CookieJar } from "./google";
import { SESSION_COOKIE } from "./supabase";

/**
 * El cliente de Supabase para las rutas del ingreso con Google (`/auth/google` y `/auth/callback`): las mismas
 * cookies de sesión que el resto de la app (RNF-1), pero escritas en el `CookieJar` y no en `cookies()` de Next,
 * para que la ruta las ponga a mano en su redirección. Lanza si faltan las variables de Supabase.
 */
export function supabaseForRoute(jar: CookieJar) {
  const env = authEnv();
  const client = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions: SESSION_COOKIE,
    cookies: { getAll: jar.getAll, setAll: jar.setAll },
  });
  return { auth: client.auth, supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL };
}
