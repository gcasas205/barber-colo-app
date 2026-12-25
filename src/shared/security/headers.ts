/**
 * Cabeceras de seguridad por ruta. Las usa next.config.ts (por eso no importa nada con alias) y las prueba
 * headers.test.ts. La CSP de las pantallas con sesión la pone src/proxy.ts (con un nonce por pedido).
 */

/** Spec 005: la página pública del enlace del turno. El token va en `#`, que el navegador no manda al servidor. */
export const LINK_PATH = "/t";

/** El proxy no le abre ni le refresca sesión a esta ruta: la persona entra solo con el enlace. */
export const isLinkPath = (pathname: string) => pathname === LINK_PATH || pathname === `${LINK_PATH}/`;

export type Header = { key: string; value: string };
export type HeaderRule = { source: string; headers: Header[] };

const securityHeaders: Header[] = [
  // Dos años, como pide la lista de precarga de HSTS. Vercel sirve todo por HTTPS.
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Respaldo de frame-ancestors para navegadores viejos.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
];

/**
 * Spec 005, RNF-1 y RNF-2: la página del enlace no manda `Referer` a nadie, no se guarda en cachés y no se
 * indexa. Va después de la regla general: con la misma cabecera, Next se queda con la última.
 */
const linkPageHeaders: Header[] = [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "no-store" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

/** `staticPages`: ruta de las páginas estáticas (el prototipo), que llevan una CSP fija. */
export function routeHeaders(staticPages: string, staticCsp: string): HeaderRule[] {
  return [
    { source: "/(.*)", headers: securityHeaders },
    { source: staticPages, headers: [{ key: "Content-Security-Policy", value: staticCsp }] },
    { source: LINK_PATH, headers: linkPageHeaders },
  ];
}
