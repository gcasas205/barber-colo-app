import { validateName } from "./profile";

const MAX_LETTERS = 40;
/** Último recurso: la base exige un nombre de 2 letras como mínimo y la persona lo corrige al completar el perfil. */
const FALLBACK_NAME = "Cliente";

/** Espacios normales, sin caracteres de control, de hasta 40 letras (cuenta personas, no unidades de texto). */
function tidy(raw: string): string {
  const spaced = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return Array.from(spaced).slice(0, MAX_LETTERS).join("").trim();
}

/**
 * Spec 011, RF-10 y DT-6: el nombre que se guarda para una cuenta que llega de Google. Si Google informa un nombre
 * válido, ese (recortado a 40 letras); si no, la parte del email antes de la @, que la persona ve precargada y puede
 * corregir. Siempre devuelve algo que pasa `validateName` (la base exige de 2 letras en adelante).
 */
export function googleDisplayName(googleName: string | null | undefined, email: string): string {
  const fromGoogle = validateName(tidy(googleName ?? ""));
  if (fromGoogle.ok) return fromGoogle.value;
  const at = email.indexOf("@");
  const fromEmail = validateName(tidy(at >= 0 ? email.slice(0, at) : email));
  return fromEmail.ok ? fromEmail.value : FALLBACK_NAME;
}
