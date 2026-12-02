import { createHmac, randomBytes } from "node:crypto";

/**
 * Enlace secreto del turno (spec 005, plan §2, RNF-1). El token es HMAC-SHA256(secreto, turno + nonce): la base
 * guarda solo el nonce (que sin el secreto no sirve) y el hash del token con pepper. Así el servidor puede
 * volver a armar el mismo enlace para reenviarlo (RF-9) sin que el token esté guardado en ningún lado.
 */

const NONCE_BYTES = 16;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/; // 32 bytes en base64url, sin relleno

export function newLinkNonce(): Uint8Array {
  return new Uint8Array(randomBytes(NONCE_BYTES));
}

export function linkToken(secret: string, appointmentId: string, nonce: Uint8Array): string {
  return createHmac("sha256", secret).update(appointmentId).update(":").update(nonce).digest("base64url");
}

/** Lo que se guarda y se busca en la base (índice único). */
export function linkTokenHash(pepper: string, token: string): Uint8Array {
  return new Uint8Array(createHmac("sha256", pepper).update(token).digest());
}

/** Un texto que no puede ser un token se rechaza sin ir a la base. */
export const isLinkTokenShape = (token: string) => TOKEN_RE.test(token);
