import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getActor } from "@/server/auth/actor";
import { demoOptions } from "@/server/auth/demo-logins";
import { authEnv } from "@/shared/config/env";
import { Plate } from "@/ui/Plate";
import { SessionScreen } from "./_sesion/SessionScreen";
import { DemoLogin } from "./ingresar/DemoLogin";
import { GoogleButton, GoogleError, showsGoogleError } from "./ingresar/GoogleButton";
import { GuestForm } from "./ingresar/GuestForm";
import { PrefetchNext } from "./ingresar/PrefetchNext";

/**
 * Spec 004, RF-1 y RF-2: la pantalla principal es el ingreso. Con sesión, cada uno va a lo suyo.
 * Ruta bloqueante, con la CSP con nonce (RNF-4 de la 002).
 */
export const instant = false;

export const metadata: Metadata = {
  title: "El Colo, Barbería y Peluquería",
  description: "Reservá tu turno con Colo: corte, completo y claritos.",
};

export default async function Home({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  await connection();
  const actor = await getActor();
  if (actor.kind === "barber") redirect("/colo");
  if (actor.kind === "customer" || actor.kind === "guest") redirect("/turnos");
  const { error } = await searchParams;
  return (
    <SessionScreen>
      <PrefetchNext />
      {/*
        Jerarquía del ingreso (B1): Google es lo principal (así se suman visitas para los descuentos, D-12), el invitado es la
        alternativa y las cuentas de prueba, con la demo activa, lo último y lo más callado. Por eso acá NO hay botón rojo:
        DESIGN.md pide «un solo rojo por pantalla» como máximo, no como obligación, y el rojo es la acción principal de la app
        (Reservar, Asistió). El principal del ingreso lleva los colores de la marca de Google (blanco con borde, «G» de colores),
        que no se pueden recolorear; lo destaca el único cartel de esmalte de la pantalla, que es la voz de la estructura.
      */}
      <Plate as="section" tone="esmalte" aria-labelledby="titulo-ingreso" className="flex flex-col gap-4 p-5">
        <div className="flex flex-col gap-2">
          <h1 id="titulo-ingreso" className="text-[28px] font-bold leading-tight">
            Reservá tu turno
          </h1>
          <p className="text-sobre-esmalte-suave">Entrá con tu cuenta de Google. Así vas sumando visitas para tus descuentos.</p>
        </div>
        {showsGoogleError(error) ? <GoogleError /> : null}
        {/* Spec 011, RF-1: primero Google (la forma de ingresar de los clientes). */}
        <GoogleButton prominent onEsmalte />
      </Plate>
      <p
        aria-hidden
        className="flex items-center gap-3 text-[15px] font-bold text-tinta-suave before:h-0.5 before:flex-1 before:bg-linea after:h-0.5 after:flex-1 after:bg-linea"
      >
        o
      </p>
      <section aria-labelledby="titulo-invitado" className="flex flex-col gap-3">
        <h2 id="titulo-invitado" className="sr-only">
          Entrar como invitado
        </h2>
        <GuestForm />
      </section>
      {/* Solo con DEMO_ENABLED=true (D-11): con la demo apagada no se dibuja nada de esto y las credenciales no existen en el cliente (S-01). */}
      {authEnv().DEMO_ENABLED ? <DemoLogin options={demoOptions()} /> : null}
    </SessionScreen>
  );
}
