/**
 * RF-40: hasta cuándo sirve una acción directa: el vencimiento del aviso o el inicio del turno, lo que ocurra
 * primero. La firma del token (HMAC) está en `src/shared/security/action-token.ts`: el dominio no importa
 * `node:crypto` (tests/architecture.test.ts).
 */
export function actionDeadline(expiresAt: Date | null, appointmentStart: Date | null): Date | null {
  if (expiresAt === null) return appointmentStart;
  if (appointmentStart === null) return expiresAt;
  return appointmentStart.getTime() < expiresAt.getTime() ? appointmentStart : expiresAt;
}
