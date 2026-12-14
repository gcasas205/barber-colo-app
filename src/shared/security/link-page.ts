/**
 * Spec 005, RNF-1: la página pública del enlace del turno (`/t#<token>`). Lo usan next.config.ts (cabeceras) y
 * src/proxy.ts (sin sesión). Importado con ruta relativa desde next.config.ts: sin alias.
 */
export const LINK_PAGE = "/t";

/**
 * No se indexa (además del `<meta name="robots">`) y no manda la dirección a ningún sitio al seguir un enlace
 * (WhatsApp de Colo, Instagram). El token va después de `#` y el navegador no lo manda nunca, pero así ni
 * siquiera sale que la persona venía de un enlace de turno.
 */
export const LINK_PAGE_HEADERS = [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
] as const;

/** Plan §5: el enlace no usa la sesión de Supabase (el proxy no la crea ni la renueva ahí). */
export function needsSession(pathname: string): boolean {
  return pathname.replace(/\/$/, "") !== LINK_PAGE;
}
