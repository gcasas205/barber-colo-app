import { Button } from "@/ui/Button";
import { FormAlert } from "./FormBits";
import type { GuardedError } from "./useGuardedAction";

/**
 * El aviso de que se cortó la red (`useGuardedAction`): alerta anunciada, con ícono y palabras. En una lectura ofrece
 * "Probar de nuevo"; al guardar no, porque repetir sin mirar puede duplicar (el texto pide mirar primero).
 */
export function GuardedAlert({ error, onRetry }: { error: GuardedError | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <>
      <FormAlert title={error.title}>{error.message}</FormAlert>
      {onRetry && error.kind === "read" ? (
        <Button variant="texto" className="self-start" onClick={onRetry}>
          Probar de nuevo
        </Button>
      ) : null}
    </>
  );
}
