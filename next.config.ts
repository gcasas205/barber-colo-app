import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

import { publicCsp, STATIC_ROUTES } from "./src/shared/security/csp";
import { routeHeaders } from "./src/shared/security/headers";

/**
 * CSP fija para el prototipo estático. Las pantallas reciben otra, con un nonce por pedido, desde
 * src/proxy.ts (RNF-4 de la 002; desde la spec 004, todas). Ver src/shared/security/csp.ts.
 */
const csp = publicCsp(isDev);
const STATIC_PAGES = `/(${STATIC_ROUTES.join("|")})(.*)`;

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
    return routeHeaders(STATIC_PAGES, csp);
  },
};

export default nextConfig;
