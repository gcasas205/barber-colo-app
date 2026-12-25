import { enterWithGoogle } from "@/modules/customers";
import { handleGoogleCallback } from "@/server/auth/google-callback";
import { supabaseForRoute } from "@/server/auth/route-client";
import { customersStore } from "@/server/customers";
import { authEnv } from "@/shared/config/env";

/**
 * Spec 011, RF-3: la vuelta de Google (a través de Supabase). Canjea el código, decide quién es (Colo o cliente) y
 * manda a cada uno a lo suyo. Lee el pedido, así que Next la corre en cada pedido; solo responde GET.
 */
export function GET(request: Request) {
  return handleGoogleCallback(request, {
    connect: supabaseForRoute,
    // RF-7 y RF-8: el email de Colo sale de la configuración, nunca del pedido.
    enter: (who) => enterWithGoogle({ store: customersStore(), barberEmail: authEnv().BARBER_EMAIL ?? null }, who),
  });
}
