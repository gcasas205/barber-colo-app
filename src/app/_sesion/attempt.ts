import { unstable_rethrow } from "next/navigation";

/** Lo que se le dice a la persona cuando se cortó la red en medio de una acción (nunca el error técnico). */
export const NO_CONNECTION = "No hay conexión. Revisá tu internet y probá de nuevo.";

/**
 * Lo mismo, para una acción que guarda o cambia algo: el pedido pudo llegar aunque la respuesta no. Hay que mirar
 * antes de repetir (si no, se duplica o se pisa).
 */
export const NO_CONNECTION_SAVE = "No hay conexión. Revisá tu internet y mirá si quedó guardado antes de volver a intentarlo.";

/** El resultado de `guarded`: distingue "falló" de una acción que devuelve `null`, `undefined` o `0`. */
export type Guarded<T> = { ok: true; value: T } | { ok: false };

/**
 * Corre una acción del servidor sin dejar que un fallo de red tire la pantalla: en React 19, un error lanzado dentro
 * de una Acción llega al error boundary y la persona pierde lo que estaba haciendo.
 *
 * Una redirección (`redirect()`: sin sesión, o al terminar de reservar) o un `notFound()` del servidor llegan como un
 * error especial de Next. No son un corte de red: se dejan pasar para que Next navegue.
 */
export async function guarded<T>(action: () => Promise<T>): Promise<Guarded<T>> {
  try {
    return { ok: true, value: await action() };
  } catch (error) {
    unstable_rethrow(error);
    return { ok: false };
  }
}

/** Como `guarded`, pero devuelve `null` si falló (para acciones que siempre devuelven algo). */
export async function attempt<T>(action: () => Promise<T>): Promise<T | null> {
  const result = await guarded(action);
  return result.ok ? result.value : null;
}

/**
 * Para formularios con `useActionState`: si se corta la red, el estado pasa a `onFail` (por ejemplo, un código de
 * error y lo que la persona escribió) en vez de llegar al error boundary.
 */
export function guardedForm<S>(action: (prev: S, form: FormData) => Promise<S>, onFail: (prev: S, form: FormData) => S) {
  return async (prev: S, form: FormData): Promise<S> => {
    const result = await guarded(() => action(prev, form));
    return result.ok ? result.value : onFail(prev, form);
  };
}
