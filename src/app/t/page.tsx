import type { Metadata } from "next";
import { connection } from "next/server";
import { queries } from "@/server/composition";
import { SessionScreen } from "../_sesion/SessionScreen";
import { LinkClient } from "./LinkClient";

/** CSP con nonce (la pone el proxy): ruta bloqueante, sin <Suspense> (MEMORY.md). */
export const instant = false;

/** RNF-1: no se indexa ni manda la dirección a otros sitios (además de las cabeceras de next.config.ts). */
export const metadata: Metadata = {
  title: "Tu turno · El Colo",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * Spec 005, RF-11 a RF-17: la página del enlace secreto (`/t#<token>`), sin sesión. El servidor solo arma el
 * marco: el token lo lee el dispositivo y viaja en el cuerpo de las acciones (actions.ts).
 */
export default async function LinkPage() {
  await connection();
  const whatsapp = await queries().contactWhatsapp();
  return (
    <SessionScreen>
      <LinkClient whatsapp={whatsapp} />
    </SessionScreen>
  );
}
