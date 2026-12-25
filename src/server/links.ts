import "server-only";
import { headers } from "next/headers";
import type { LinkIssuer } from "@/modules/appointments";
import { linkEnv, type LinkEnv } from "@/shared/config/env";
import { isLinkTokenShape, linkToken, linkTokenHash, newLinkNonce } from "@/shared/security/link-token";

/**
 * Spec 005, plan §2: arma los enlaces de turno con los secretos del servidor. `origin`: la dirección de la app.
 * El token va después de `#` para que no llegue a los logs ni al `Referer`. Los secretos se leen recién al
 * usarlos: cargar el turno de un cliente con cuenta (sin enlace) no los necesita.
 */
export function linkIssuer(origin: string, env: () => LinkEnv = linkEnv): LinkIssuer {
  const base = origin.replace(/\/+$/, "");
  return {
    issue(id) {
      const { LINK_TOKEN_SECRET, LINK_HASH_PEPPER } = env();
      const nonce = newLinkNonce();
      const token = linkToken(LINK_TOKEN_SECRET, id, nonce);
      return { nonce, hash: linkTokenHash(LINK_HASH_PEPPER, token), url: `${base}/t#${token}` };
    },
    url: (id, nonce) => `${base}/t#${linkToken(env().LINK_TOKEN_SECRET, id, nonce)}`,
    hash: (token) => (isLinkTokenShape(token) ? linkTokenHash(env().LINK_HASH_PEPPER, token) : null),
  };
}

/**
 * La dirección de la app para los enlaces que se mandan por WhatsApp: `APP_URL` si está definida; si no, la de
 * la propia petición de Colo (que está autenticado: nadie más puede pedir un enlace).
 */
export async function appOrigin(env: Record<string, string | undefined> = process.env): Promise<string> {
  if (env.APP_URL) return env.APP_URL;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") || (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}
