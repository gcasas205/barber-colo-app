import type { CookieOptions } from "@supabase/ssr";

/**
 * Ingreso con Google (spec 011): lo que decide la app, en funciones puras. Sin `server-only` y sin importar Next
 * ni Supabase (solo tipos): así lo comparten las dos rutas (`/auth/google` y `/auth/callback`) y se prueba entero.
 */

export const GOOGLE_PROVIDER = "google";
/** La ruta a la que vuelve Google (a través de Supabase). Sin parámetros: la lista de Supabase compara la dirección entera. */
export const CALLBACK_PATH = "/auth/callback";

/**
 * RF-3, RF-4, RF-6: a dónde puede ir la persona al volver. Lista cerrada de rutas de la propia app, sin esquema ni
 * host: nada que venga en el pedido decide el destino. Son relativas a propósito (el navegador las resuelve
 * contra la dirección en la que está, sea la de Vercel o la propia).
 */
export const GOOGLE_DESTINATIONS = {
  barber: "/colo",
  profile: "/perfil",
  turnos: "/turnos",
  /** RF-4: el ingreso, con el aviso "No pudimos entrar con Google" (`?error=google`). */
  failure: "/?error=google",
} as const;
export type GoogleDestination = keyof typeof GOOGLE_DESTINATIONS;

export const destinationPath = (d: GoogleDestination): string => GOOGLE_DESTINATIONS[d];

export function isGoogleDestination(x: unknown): x is GoogleDestination {
  return typeof x === "string" && Object.hasOwn(GOOGLE_DESTINATIONS, x);
}

// ---- La dirección de la app (RF-15) ----

type HeaderReader = { get(name: string): string | null };

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOST = new RegExp(`^(${LABEL}(?:\\.${LABEL})*)(?::([0-9]{1,5}))?$`);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * La dirección (esquema + host) desde la que la persona usa la app, sacada de los encabezados del pedido: así la
 * misma versión sirve en la dirección de Vercel y en la propia, sin variable que se desactualice (RF-15).
 *
 * No es lo que protege el ingreso: Supabase solo vuelve a las direcciones de su lista. Acá se rechaza todo host
 * con forma rara para no armar una dirección de vuelta absurda. Fuera de local siempre es https. Devuelve null si
 * no hay un host válido (sin adivinar: un `x-forwarded-host` inválido no se reemplaza por `host`).
 */
export function appOrigin(headers: HeaderReader): string | null {
  const forwarded = headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const raw = (forwarded || headers.get("host") || "").trim().toLowerCase();
  const m = HOST.exec(raw);
  if (!m) return null;
  const [, hostname, port] = m;
  if (!hostname || hostname.length > 253) return null;
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) return null;
  if (LOCAL_HOSTS.has(hostname)) {
    const proto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
    return `${proto === "https" ? "https" : "http"}://${raw}`;
  }
  return `https://${raw}`;
}

export const callbackUrl = (origin: string): string => `${origin}${CALLBACK_PATH}`;

/** La dirección de vuelta que se le pide a Supabase. Solo mira los encabezados: nada del pedido (`next`, etc.) entra (RF-6). */
export function redirectToFor(headers: HeaderReader): string | null {
  const origin = appOrigin(headers);
  return origin ? callbackUrl(origin) : null;
}

/**
 * El pedido de autorización que devuelve Supabase tiene que ser de Supabase (mismo origen que `supabaseUrl`, sin
 * credenciales): un valor raro no se sigue.
 */
export function isAuthorizeUrl(url: unknown, supabaseUrl: string): url is string {
  if (typeof url !== "string") return false;
  try {
    const u = new URL(url);
    const base = new URL(supabaseUrl);
    return (u.protocol === "https:" || u.protocol === "http:") && u.origin === base.origin && !u.username && !u.password && u.pathname === "/auth/v1/authorize";
  } catch {
    return false;
  }
}

// ---- Los datos de la cuenta de Google (RF-5, RF-7, RF-10) ----

/** Lo único que la app toma de la sesión que devuelve Supabase al volver de Google. */
export type GoogleUser = {
  userId: string;
  /** Sin pasar a minúsculas: lo compara el caso de uso (RF-7). */
  email: string | null;
  /** Solo con `true` exacto (RF-5, RF-7b de la 002). */
  emailVerified: boolean;
  /** Tal como lo informa Google, recortado; el nombre que se guarda lo arma el dominio (RF-10). */
  name: string | null;
};

const obj = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const text = (x: unknown): string | null => (typeof x === "string" && x.trim() !== "" ? x.trim() : null);

/**
 * RF-5, RF-7b: "verificado" sale de la identidad de Google (`identity_data`), que escribe Supabase con lo que dijo
 * Google y la persona no puede editar. **No** de `user_metadata`: cada usuario puede cambiarlo con su propia sesión
 * (la clave publicable es pública), y alguien podría declararse "verificado". Sin identidades, falla cerrado.
 */
function googleSaysVerified(identities: unknown): boolean {
  if (!Array.isArray(identities)) return false;
  return identities.some((i) => obj(i)?.provider === GOOGLE_PROVIDER && obj(obj(i)?.identity_data)?.email_verified === true);
}

/** Lee el usuario de Supabase con tolerancia: campos que faltan o de otro tipo no tiran la ruta. null si no es una cuenta de Google. */
export function readGoogleUser(user: unknown): GoogleUser | null {
  const u = obj(user);
  if (!u) return null;
  const userId = text(u.id);
  if (!userId || obj(u.app_metadata)?.provider !== GOOGLE_PROVIDER) return null;
  const meta = obj(u.user_metadata);
  return {
    userId,
    email: text(u.email),
    emailVerified: googleSaysVerified(u.identities),
    name: text(meta?.full_name) ?? text(meta?.name),
  };
}

// ---- Las cookies de la respuesta (RNF-1) ----

type CookieToSet = { name: string; value: string; options: CookieOptions };
type CookieTarget = {
  cookies: { set(name: string, value: string, options: CookieOptions): unknown };
  headers: { set(name: string, value: string): unknown };
};

/**
 * Las cookies que escribe el cliente de Supabase durante un pedido (el verificador del código al empezar, la sesión
 * al volver). Se juntan y se ponen a mano en la respuesta que arma la ruta, en vez de depender de que `cookies()`
 * de Next las mezcle en una redirección (como hace `src/proxy.ts`). `getAll` ve lo ya escrito, porque Supabase lo
 * consulta entre una escritura y otra.
 */
export type CookieJar = ReturnType<typeof createCookieJar>;

export function createCookieJar(incoming: { name: string; value: string }[]) {
  const written = new Map<string, CookieToSet>();
  let responseHeaders: Record<string, string> = {};
  return {
    getAll: async (): Promise<{ name: string; value: string }[]> => {
      const current = new Map(incoming.map((c) => [c.name, c.value]));
      for (const c of written.values()) {
        if (c.value === "" || c.options.maxAge === 0) current.delete(c.name);
        else current.set(c.name, c.value);
      }
      return [...current].map(([name, value]) => ({ name, value }));
    },
    setAll: (cookies: CookieToSet[], headers?: Record<string, string>): void => {
      for (const c of cookies) written.set(c.name, c);
      // Supabase pide que la respuesta no se guarde en cachés (si no, la sesión de uno podría llegarle a otro).
      responseHeaders = { ...responseHeaders, ...headers };
    },
    applyTo(response: CookieTarget): void {
      for (const c of written.values()) response.cookies.set(c.name, c.value, c.options);
      for (const [k, v] of Object.entries(responseHeaders)) response.headers.set(k, v);
    },
  };
}
