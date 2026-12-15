import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

import { publicCsp, STATIC_ROUTES } from "./src/shared/security/csp";
import { LINK_PAGE, LINK_PAGE_HEADERS } from "./src/shared/security/link-page";

/**
 * CSP fija para el prototipo estático. Las pantallas reciben otra, con un nonce por pedido, desde
 * src/proxy.ts (RNF-4 de la 002; desde la spec 004, todas). Ver src/shared/security/csp.ts.
 */
const csp = publicCsp(isDev);
const STATIC_PAGES = `/(${STATIC_ROUTES.join("|")})(.*)`;

const securityHeaders = [
  // Dos años, como pide la lista de precarga de HSTS. Vercel sirve todo por HTTPS.
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Respaldo de frame-ancestors para navegadores viejos.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // Las pantallas con sesión son dinámicas y Next no las guarda en el navegador (0 s por defecto): cada
    // toque de pestaña iba al servidor aunque la pantalla se acabara de ver. Con 30 s, volver es inmediato.
    // Lo que cambia datos invalida igual: las acciones llaman a revalidatePath o router.refresh.
    staleTimes: { dynamic: 30 },
  },
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      { source: STATIC_PAGES, headers: [{ key: "Content-Security-Policy", value: csp }] },
      // Spec 005, RNF-1: va después de las comunes; con la misma clave, manda la última (Referrer-Policy).
      { source: LINK_PAGE, headers: [...LINK_PAGE_HEADERS] },
      // Spec 006: el service worker siempre fresco (guía de PWA de Next) y con su propia CSP (no pasa por el proxy).
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'" },
        ],
      },
    ];
  },
};

export default nextConfig;
