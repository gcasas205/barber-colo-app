import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Clave al azar de este proceso: solo sirve para que los dos lados tengan el mismo largo.
const KEY = randomBytes(32);
const digest = (s: string) => createHmac("sha256", KEY).update(s).digest();

/**
 * Plan §6: compara el secreto del reloj en tiempo constante (HMAC de los dos para que tengan igual largo). Sin
 * secreto configurado o sin cabecera, nunca coincide.
 */
export function sameSecret(given: string | null, expected: string): boolean {
  if (!given || !expected) return false;
  return timingSafeEqual(digest(given), digest(expected));
}
