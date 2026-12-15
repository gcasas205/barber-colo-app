"use client";
import { useEffect } from "react";

/**
 * Spec 006 (RF-1, RF-18): registra /sw.js. `updateViaCache: "none"`: el navegador siempre busca la versión nueva
 * (además, /sw.js va con `Cache-Control: no-cache`, next.config.ts).
 */
export function ServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {
      // Sin service worker la app anda igual: los avisos se ven en la bandeja.
    });
  }, []);
  return null;
}
