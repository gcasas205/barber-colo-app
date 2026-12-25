import type { Metadata } from "next";
import { connection } from "next/server";
import { queries } from "@/server/composition";
import { PublicHeader } from "../_reservar/PublicHeader";
import { SiteFooter } from "../_reservar/SiteFooter";
import { LinkClient } from "./LinkClient";

/** Con CSP con nonce: ruta bloqueante, sin <Suspense> (RNF-4 de la 002). */
export const instant = false;

/**
 * Spec 005, T8: la página pública del enlace del turno. No se indexa y no manda `Referer` (también lo dicen las
 * cabeceras de la ruta). El servidor no sabe de qué turno es: el token va después de `#` y lo lee el navegador.
 */
export const metadata: Metadata = {
  title: "Tu turno · El Colo",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function TurnoPage() {
  await connection();
  const whatsapp = await queries().contactWhatsapp();
  return (
    <div className="flex min-h-dvh flex-col">
      <PublicHeader />
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-7 px-4 pb-12 pt-6 lg:pt-10">
        <LinkClient whatsapp={whatsapp} />
      </main>
      <SiteFooter whatsapp={whatsapp} />
    </div>
  );
}
