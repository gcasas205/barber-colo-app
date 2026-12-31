import { FlaskConical } from "lucide-react";
import { SHOW_DEMO_BANNER } from "./flags";
import { SignOutForm } from "./SignOutForm";

/** RF-22b: franja fija para que una sesión de prueba nunca se confunda con la app real. Hoy oculta (`flags.ts`). */
export function DemoBanner() {
  if (!SHOW_DEMO_BANNER) return null;
  return (
    <div className="sticky top-0 z-50 bg-espera-fondo text-tinta shadow-[inset_0_-3px_0_var(--espera)]">
      <SignOutForm className="mx-auto flex min-h-[52px] w-full max-w-6xl flex-wrap items-center justify-between gap-x-3 px-4 lg:px-8">
        <p className="inline-flex items-center gap-2 text-[15px] font-bold">
          <FlaskConical aria-hidden size={18} strokeWidth={2.5} />
          Modo de prueba
        </p>
        <button type="submit" className="min-h-[52px] px-2 text-[15px] font-bold underline decoration-2 underline-offset-4">
          Salir
        </button>
      </SignOutForm>
    </div>
  );
}
