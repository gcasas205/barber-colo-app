"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { enterAsDemo, enterAsGuest } from "@/modules/customers";
import { forgetUser, unsubscribe } from "@/modules/notifications";
import { getActor } from "@/server/auth/actor";
import { notificationsDeps } from "@/server/notifications";
import { customersStore, ipHash } from "@/server/customers";
import { supabaseServer } from "@/server/auth/supabase";
import { authEnv } from "@/shared/config/env";

export type LoginState = { error?: string; email?: string };
export type GuestState = { form?: string };

const credentials = z.object({ email: z.email().max(254), password: z.string().min(1).max(200) });

/** RF-1, RF-1b, RF-1c, RF-22: correo y contraseña (solo cuentas de prueba mientras no haya Google). */
export async function signInWithPassword(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = credentials.safeParse({ email: form.get("email"), password: form.get("password") });
  const email = String(form.get("email") ?? "");
  if (!parsed.success) return { error: "CREDENTIALS", email };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error || !data.user) return { error: "CREDENTIALS", email };

  const entered = await enterAsDemo(
    { store: customersStore(), demoEnabled: authEnv().DEMO_ENABLED },
    { authUserId: data.user.id, email: parsed.data.email },
  );
  if (!entered.ok) {
    // RF-1c: una cuenta que no es de prueba (o la demo apagada) no entra; no se dice por qué.
    await supabase.auth.signOut({ scope: "local" });
    return { error: "CREDENTIALS", email };
  }
  redirect(entered.value.kind === "barber" ? "/colo" : "/turnos"); // spec 004, RF-5
}

/** Spec 004, RF-4: entrar como invitado con un toque. Nombre y celular se piden al reservar. */
export async function signInAsGuest(): Promise<GuestState> {
  const supabase = await supabaseServer();
  const result = await enterAsGuest(
    {
      store: customersStore(),
      createSession: async () => {
        const { data, error } = await supabase.auth.signInAnonymously();
        if (error || !data.user) throw new Error("No se pudo crear la sesión de invitado");
        return data.user.id;
      },
    },
    { ipHash: await ipHash(), now: new Date() },
  );
  if (!result.ok) return result.error;
  redirect("/turnos");
}

/** RF-5: salir en este dispositivo. Spec 006, RF-11: antes, borra la suscripción de este celular. */
export async function signOut(form?: FormData): Promise<void> {
  const endpoint = form?.get("endpoint");
  await forgetDevice(async (actor) => {
    if (typeof endpoint === "string" && endpoint.length > 0 && endpoint.length <= 1000) await unsubscribe(notificationsDeps(), actor, endpoint);
  });
  await endSession("local");
}

/** RF-5b: Colo cierra todas sus sesiones (por ejemplo, si pierde el celular): ningún celular suyo recibe más avisos. */
export async function signOutEverywhere(): Promise<void> {
  await forgetDevice(async (actor) => {
    if (actor.kind === "barber") await notificationsDeps().transaction((tx) => forgetUser(tx, actor.userId));
  });
  await endSession("global");
}

/** Si falla, igual se sale: la suscripción vieja se borra sola cuando el servicio de push responde 404/410. */
async function forgetDevice(fn: (actor: Awaited<ReturnType<typeof getActor>>) => Promise<void>): Promise<void> {
  try {
    await fn(await getActor());
  } catch {
    // Nada: salir no puede depender de los avisos.
  }
}

async function endSession(scope: "local" | "global"): Promise<never> {
  const supabase = await supabaseServer();
  await supabase.auth.signOut({ scope });
  redirect("/");
}
