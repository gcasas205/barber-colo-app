import { z } from "zod";

/**
 * Variables de entorno del servidor, validadas al primer uso (no al importar: el build no las necesita).
 * Nunca se leen desde el navegador: ninguna empieza con NEXT_PUBLIC_.
 */
const schema = z.object({
  /** Conexión del rol app_server por el pooler de Supabase (modo transacción). */
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /** Reemplaza al certificado raíz de Supabase incluido en el código (PEM), por si Supabase lo rota. */
  DATABASE_CA_CERT: z.string().includes("BEGIN CERTIFICATE").optional(),
});

export type ServerEnv = z.infer<typeof schema>;

let cached: ServerEnv | undefined;

export function serverEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  if (source === process.env && cached) return cached;
  const parsed = parseEnv(schema, source);
  if (source === process.env) cached = parsed;
  return parsed;
}

/** Valida las variables; si fallan, el error nombra solo las variables con problemas, nunca sus valores. */
function parseEnv<S extends z.ZodType>(s: S, source: Record<string, string | undefined>): z.infer<S> {
  const parsed = s.safeParse(source);
  if (parsed.success) return parsed.data;
  const names = [...new Set(parsed.error.issues.map((i) => i.path.join(".")))].join(", ");
  throw new Error(`Faltan o son inválidas estas variables de entorno: ${names}`);
}

/** Variables de la sesión (spec 002). Separadas de serverEnv: la página pública no las necesita. */
const authSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  /** Clave publicable de Supabase (no es secreta). */
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
  /** "true" mientras duren los usuarios de prueba (D-11): los apaga Gonzalo al publicar. */
  DEMO_ENABLED: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  /** Email de la cuenta de Google de Colo (spec de publicación). */
  /** Vacío o con espacios cuenta como "sin configurar" (RF-8): una variable cargada en blanco no tira abajo la app. */
  BARBER_EMAIL: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : typeof v === "string" ? v.trim() : v), z.email().optional()),
  /** Para guardar la IP de los intentos como hash (RF-18b). */
  IP_HASH_PEPPER: z.string().min(32).optional(),
});

export type AuthEnv = z.infer<typeof authSchema>;

export function authEnv(source: Record<string, string | undefined> = process.env): AuthEnv {
  return parseEnv(authSchema, source);
}

/**
 * Enlace secreto del turno (spec 005, plan §2). Aparte de serverEnv: hasta que se cargan en Vercel, el resto de
 * la app sigue andando y solo fallan las pantallas del enlace.
 */
const linkSchema = z
  .object({
    /** Arma el token: HMAC(secreto, turno + nonce). Cambiarlo invalida todos los enlaces. */
    LINK_TOKEN_SECRET: z.string().min(32),
    /** Hashea el token para guardarlo y buscarlo en la base (DB-04). */
    LINK_HASH_PEPPER: z.string().min(32),
  })
  .refine((v) => v.LINK_TOKEN_SECRET !== v.LINK_HASH_PEPPER, { path: ["LINK_HASH_PEPPER"], message: "distinto del secreto" });

export type LinkEnv = z.infer<typeof linkSchema>;

export function linkEnv(source: Record<string, string | undefined> = process.env): LinkEnv {
  return parseEnv(linkSchema, source);
}

const base64url = (min: number, max: number) => z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${min},${max}}$`));

/** Avisos por push (spec 006, plan §5). La clave pública la pasa el servidor a la tarjeta (no es NEXT_PUBLIC_). */
const pushSchema = z.object({
  /** Clave pública VAPID (punto P-256 sin comprimir, base64url: 87 caracteres). */
  VAPID_PUBLIC_KEY: base64url(80, 100),
  /** Clave privada VAPID (base64url: 43 caracteres). */
  VAPID_PRIVATE_KEY: base64url(40, 50),
  /** Contacto para los servicios de push: "mailto:" o "https:". */
  VAPID_SUBJECT: z.string().regex(/^(mailto:\S+@\S+|https:\/\/\S+)$/),
  /** Firma los tokens de las acciones directas (RF-40). */
  ACTION_TOKEN_SECRET: z.string().min(32),
});

export type PushEnv = z.infer<typeof pushSchema>;

/**
 * Claves del push. null si no se cargó ninguna (caso 18: sin push ni "Activar avisos"; la bandeja anda igual).
 * Si están a medio cargar o alguna es inválida, falla nombrando las variables.
 */
export function pushEnv(source: Record<string, string | undefined> = process.env): PushEnv | null {
  if (Object.keys(pushSchema.shape).every((name) => !source[name])) return null;
  return parseEnv(pushSchema, source);
}

/** Reloj de cada minuto (spec 006, DA-19). Aparte de pushEnv: sin claves de push el reloj corre igual (caso 23). */
const cronSchema = z.object({
  /** Lo manda Supabase Cron en la cabecera x-cron-secret (mismo valor en Vault). */
  CRON_SECRET: z.string().min(32),
});

export type CronEnv = z.infer<typeof cronSchema>;

export function cronEnv(source: Record<string, string | undefined> = process.env): CronEnv {
  return parseEnv(cronSchema, source);
}
