import { buttonClass } from "@/ui/Button";
import { cx } from "@/ui/cx";
import { FormAlert } from "../_sesion/FormBits";
import { errorText } from "../_sesion/messages";

/** Spec 011, RF-4: el ingreso con Google vuelve acá con `?error=google` cuando falla, se cancela o no se pudo verificar. */
export const showsGoogleError = (error: string | string[] | undefined): boolean => error === "google";

export function GoogleError() {
  return <FormAlert title="No pudimos entrar con Google">{errorText("GOOGLE_FAILED")?.replace("No pudimos entrar con Google. ", "")}</FormAlert>;
}

/**
 * Spec 011, RF-1 y RF-11: "Entrar con Google". Es un enlace (una navegación), no un formulario: la CSP no lo frena (DT-1) y anda
 * sin JavaScript. La ruta decide a dónde vuelve la persona (RF-6). Texto visible y logo decorativo (RNF-4); 52 px de alto.
 *
 * - `prominent`: 56 px, la acción principal de la pantalla (DESIGN.md). Es el caso del ingreso, donde Google es lo principal y
 *   por eso el rojo poste no aparece: el botón lleva los colores de su marca (blanco, borde gris, «G» de colores), no los de la app.
 * - `onEsmalte`: va dentro de un cartel de esmalte. El anillo rojo del foco mide 2,12:1 sobre el esmalte, así que usa el claro
 *   (`foco-esmalte`, 12,13:1). Sobre porcelana se queda el rojo de siempre: el claro no se vería.
 *
 * A VERIFICAR (DT-8): la «G» y el estilo contra la guía de marca vigente de Google
 * (https://developers.google.com/identity/branding-guidelines): «G» a color, sobre blanco, dentro del borde del botón.
 */
export function GoogleButton({
  label = "Entrar con Google",
  prominent = false,
  onEsmalte = false,
}: {
  label?: string;
  prominent?: boolean;
  onEsmalte?: boolean;
}) {
  return (
    <a href="/auth/google" className={buttonClass("google", cx("w-full", prominent && "min-h-[56px]", onEsmalte && "foco-esmalte"))}>
      <GoogleG />
      {label}
    </a>
  );
}

/** La «G» de Google a color, de 22 px. */
function GoogleG() {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 48 48" width={22} height={22} className="shrink-0">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}
