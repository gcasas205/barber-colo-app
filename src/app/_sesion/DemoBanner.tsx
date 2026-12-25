import { FlaskConical } from "lucide-react";
import { signOut } from "../ingresar/actions";

/**
 * Decisión de Gonzalo (2026-12-25): la franja "Modo de prueba" ya no se muestra. La 002 (RF-22b) la había puesto para
 * que una sesión de prueba nunca se confundiera con la app real; para volver a verla, poner esto en `true`.
 */
export const SHOW_DEMO_BANNER = false;

/** RF-22b: franja fija para que una sesión de prueba nunca se confunda con la app real. */
export function DemoBanner() {
  if (!SHOW_DEMO_BANNER) return null;
  return (
    <div className="sticky top-0 z-50 bg-espera text-[#1d1300]">
      <form action={signOut} className="mx-auto flex min-h-[44px] w-full max-w-6xl items-center justify-between gap-3 px-4 lg:px-8">
        <p className="inline-flex items-center gap-2 text-[15px] font-bold">
          <FlaskConical aria-hidden size={18} strokeWidth={2.5} />
          Modo de prueba
        </p>
        <button type="submit" className="min-h-[44px] px-2 text-[15px] font-bold underline decoration-2 underline-offset-4">
          Salir
        </button>
      </form>
    </div>
  );
}
