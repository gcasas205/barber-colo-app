import type { MetadataRoute } from "next";

/** Spec 006, RF-1: la app instalable (Android e iPhone). Colores de DESIGN.md (esmalte azul y blanco porcelana). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "El Colo · Barbería y Peluquería",
    short_name: "El Colo",
    description: "Reservá tu turno en la barbería de Colo.",
    lang: "es-AR",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f3f5f4",
    theme_color: "#1d2f52",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
