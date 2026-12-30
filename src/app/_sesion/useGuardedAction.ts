"use client";

import { useMemo, useState, useTransition } from "react";
import { guarded, NO_CONNECTION, NO_CONNECTION_SAVE } from "./attempt";

/** Qué hacía la acción: guardar o cambiar algo (hay que mirar si quedó hecho antes de repetir) o solo leer. */
export type GuardedKind = "save" | "read";

/** Lo que se le muestra a la persona cuando se cortó la red (`GuardedAlert`). Nunca el error técnico. */
export type GuardedError = { kind: GuardedKind; title: string; message: string };

const FAILURE: Record<GuardedKind, GuardedError> = {
  read: { kind: "read", title: "No se pudo", message: NO_CONNECTION },
  save: { kind: "save", title: "No sabemos si se guardó", message: NO_CONNECTION_SAVE },
};

/** El aviso de una lectura que falló fuera de `run` (con `attempt` o `guarded`), con el título de lo que se quería hacer. */
export const readFailure = (title: string): GuardedError => ({ ...FAILURE.read, title });

/**
 * Corre una acción del servidor dentro de `run`. Si se corta la red: marca el error y corta lo que seguía (no hay
 * resultado con qué seguir); si anda, devuelve lo que devolvió. Por defecto la acción "guarda" (`save`).
 */
export type Call = <T>(action: () => Promise<T>, kind?: GuardedKind) => Promise<T>;

/** Corta el cuerpo de `run` después de avisar el error; `run` lo atrapa. Nunca llega a la pantalla. */
const ABORTED = new Error("acción cortada por falta de red");

/**
 * El controlador de `useGuardedAction`, sin React: recibe dónde marcar el error y cómo correr una transición. Así se
 * prueba sin DOM (los tests solo dibujan con `renderToStaticMarkup`).
 */
export function createGuard(setError: (error: GuardedError | null) => void, transition: (fn: () => Promise<void>) => void) {
  const run = (body: (call: Call) => Promise<void> | void) =>
    transition(async () => {
      setError(null);
      const call: Call = async (action, kind = "save") => {
        const result = await guarded(action);
        if (!result.ok) {
          setError(FAILURE[kind]);
          throw ABORTED;
        }
        return result.value;
      };
      try {
        await body(call);
      } catch (error) {
        // Solo el corte de arriba. Una redirección de Next o un error de la pantalla siguen su camino.
        if (error !== ABORTED) throw error;
      }
    });
  return { run };
}

/**
 * Acciones del servidor que no tiran la pantalla si se corta la red (S-07, MEMORY.md): reemplaza a `useTransition`.
 *
 * ```tsx
 * const { pending, error, run } = useGuardedAction();
 * run(async (call) => {
 *   const r = await call(() => saveAction(values)); // si se corta la red, acá termina y `error` queda puesto
 *   if (r.ok) setBaseline(values);
 * });
 * // …y en algún lugar de la pantalla: <GuardedAlert error={error} />
 * ```
 *
 * `pending` termina siempre (también con error), y lo que la persona escribió no se toca: es estado de la pantalla.
 * Una lectura (`call(fn, "read")`) lo dice con "Probá de nuevo"; una escritura, con "mirá si quedó guardado".
 */
export function useGuardedAction() {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<GuardedError | null>(null);
  const run = useMemo(() => createGuard(setError, startTransition).run, [startTransition]);
  return { pending, error, run, clearError: () => setError(null) };
}
