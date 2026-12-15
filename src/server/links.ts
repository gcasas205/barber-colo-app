import "server-only";
import { headers } from "next/headers";
import type { LinkIssuer } from "@/modules/appointments";
import { linkEnv, type LinkEnv } from "@/shared/config/env";
import { isLinkTokenShape, linkToken, linkTokenHash, newLinkNonce } from "@/shared/security/link-token";

/**
 * Spec 005, plan §2: arma los enlaces de turno con los secretos del servidor. `origin`: la dirección de la app
 * (la de la página que lo pide). El token va después de `#` para que no llegue a los logs ni al `Referer`.
 */
export function linkIssuer(origin: string, env: LinkEnv = linkEnv()): LinkIssuer {
  const base = origin.replace(/\/+$/, "");
  const url = (id: string, nonce: Uint8Array) => `${base}/t#${linkToken(env.LINK_TOKEN_SECRET, id, nonce)}`;
  return {
    issue(id) {
      const nonce = newLinkNonce();
      const token = linkToken(env.LINK_TOKEN_SECRET, id, nonce);
      return { nonce, hash: linkTokenHash(env.LINK_HASH_PEPPER, token), url: `${base}/t#${token}` };
    },
    url,
    hash: (token) => (isLinkTokenShape(token) ? linkTokenHash(env.LINK_HASH_PEPPER, token) : null),
  };
}

/**
 * Spec 005, T7: la dirección de la app para el enlace, desde el pedido de la acción del servidor. Next rechaza
 * las acciones cuyo `Origin` no coincide con el host, así que se usa ese; si falta, el host que pone el hosting.
 */
export function originOf(h: Headers): string {
  const origin = h.get("origin");
  if (origin && /^https?:\/\/[^/]+$/.test(origin)) return origin;
  const proto = h.get("x-forwarded-proto") === "http" ? "http" : "https";
  return `${proto}://${h.get("x-forwarded-host") ?? h.get("host") ?? "localhost"}`;
}

/** El emisor de enlaces para el pedido en curso (acciones de Colo). */
export async function requestLinkIssuer(): Promise<LinkIssuer> {
  return linkIssuer(originOf(await headers()));
}
