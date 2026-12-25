/** Lo que se le dice a la persona cuando se cortó la red en medio de una acción (nunca el error técnico). */
export const NO_CONNECTION = "No hay conexión. Revisá tu internet y probá de nuevo.";

/**
 * Corre una acción del servidor sin dejar que un fallo de red tire la pantalla: en React 19, un error lanzado dentro
 * de una Acción llega al error boundary y la persona pierde lo que estaba haciendo. Devuelve `null` si falló.
 */
export async function attempt<T>(action: () => Promise<T>): Promise<T | null> {
  try {
    return await action();
  } catch {
    return null;
  }
}
