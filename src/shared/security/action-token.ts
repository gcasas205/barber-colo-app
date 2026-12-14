import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Token de una acción directa de la notificación (spec 006, RF-40, plan §2). Va junto a link-token y no en el
 * dominio de avisos porque el dominio no importa `node:crypto` (tests/architecture.test.ts).
 *
 * Formato: base64url(JSON de los datos) + "." + base64url(HMAC-SHA256(secreto, primera parte)). Los datos no son
 * secretos (aviso, acción, usuario, vencimiento); la firma impide cambiarlos. El uso único lo controla la base
 * (`action_used_at`). La acción se devuelve como texto: quien la usa la valida con `isNoticeAction`.
 */
export type ActionTokenClaims = {
  /** Id del aviso. */
  n: string;
  /** Acción. */
  a: string;
  /** Usuario destinatario. */
  u: string;
  /** Vencimiento, en milisegundos desde 1970 (a esa hora exacta ya no vale). */
  e: number;
};

const MAC_LENGTH = 32;

const mac = (secret: string, body: string) => createHmac("sha256", secret).update(body).digest();

export function signActionToken(secret: string, p: ActionTokenClaims): string {
  const body = Buffer.from(JSON.stringify({ n: p.n, a: p.a, u: p.u, e: p.e })).toString("base64url");
  return `${body}.${mac(secret, body).toString("base64url")}`;
}

const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;

function parseClaims(body: string): ActionTokenClaims | null {
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const { n, a, u, e } = (raw ?? {}) as Record<string, unknown>;
  if (!isText(n) || !isText(a) || !isText(u) || !Number.isSafeInteger(e)) return null;
  return { n, a, u, e: e as number };
}

/** Datos del token si la firma es válida y no venció; si no, null (sin decir por qué). Compara en tiempo constante. */
export function verifyActionToken(secret: string, token: string, now: Date): ActionTokenClaims | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts as [string, string];
  const given = Buffer.from(signature, "base64url");
  if (given.length !== MAC_LENGTH || !timingSafeEqual(given, mac(secret, body))) return null;
  const claims = parseClaims(body);
  return claims && now.getTime() < claims.e ? claims : null;
}
