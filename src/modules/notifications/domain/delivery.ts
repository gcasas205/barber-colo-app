/** RF-19: minutos de espera antes de cada reintento del push. */
export const RETRY_MINUTES = [1, 2, 5, 15, 60] as const;

const MINUTE_MS = 60_000;
const DAY_SECONDS = 86_400;

/**
 * Cuándo reintentar un push que falló. `retries`: reintentos ya programados (0 tras el primer envío fallido,
 * hasta 5, la columna `attempts`). null = sin más reintentos: el aviso queda "failed" (solo en la bandeja).
 */
export function nextAttempt(retries: number, now: Date): Date | null {
  const wait = RETRY_MINUTES[retries];
  return wait === undefined ? null : new Date(now.getTime() + wait * MINUTE_MS);
}

/**
 * Qué hacer según la respuesta del servicio de push (RF-19, RF-20). 2xx enviado; 404/410 la suscripción ya no
 * existe (se borra); 429, 5xx o error de red se reintenta; el resto (400, 413…) no se reintenta.
 */
export function pushOutcome(status: number | "network"): "sent" | "gone" | "retry" | "drop" {
  if (status === "network" || status === 429 || (status >= 500 && status <= 599)) return "retry";
  if (status >= 200 && status <= 299) return "sent";
  if (status === 404 || status === 410) return "gone";
  return "drop";
}

/** RF-21, caso 12: a la hora exacta del vencimiento ya venció. */
export function isExpired(expiresAt: Date | null, now: Date): boolean {
  return expiresAt !== null && now.getTime() >= expiresAt.getTime();
}

/** Cuánto puede esperar el servicio de push para entregarlo: hasta el vencimiento; sin vencimiento, 24 h. */
export function pushTtlSeconds(expiresAt: Date | null, now: Date): number {
  if (expiresAt === null) return DAY_SECONDS;
  return Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
}
