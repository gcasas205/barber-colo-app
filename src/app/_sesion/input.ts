/** El límite de una fecha de JavaScript (±8,64e15 ms): fuera de ahí, `new Date(n)` es "Invalid Date". */
const MAX_MS = 8.64e15;

/**
 * Un horario que llega del navegador (milisegundos) como fecha, o null si no es un entero dentro de lo que una fecha
 * puede representar. Lo que llega de afuera no es de fiar: `NaN`, `Infinity` o `1e20` darían una fecha inválida.
 */
export function instantFrom(value: unknown): Date | null {
  return typeof value === "number" && Number.isInteger(value) && Math.abs(value) <= MAX_MS ? new Date(value) : null;
}
