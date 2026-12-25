import { googleDisplayName } from "../domain/google-name";
import type { CustomersStore } from "./ports";

/** Lo que Google informa de la persona que vuelve (ya verificado por el servidor: no sale del pedido). */
export type GoogleIdentity = {
  /** Id de la cuenta en Supabase Auth. */
  userId: string;
  email: string | null;
  emailVerified: boolean;
  /** Nombre que informa Google; puede faltar. */
  name: string | null;
};

/** A qué pantalla va cada uno (spec 011, RF-3). */
export type GoogleEntry =
  | { kind: "denied" }
  | { kind: "barber"; destination: "/colo" }
  | { kind: "customer"; customerId: string; profileComplete: boolean; destination: "/perfil" | "/turnos" };

/** El máximo que guarda la base para un email (`customers.email`). */
const MAX_EMAIL = 254;

const normalize = (email: string) => email.trim().toLowerCase();

/**
 * Spec 011, RF-3, RF-5, RF-7 a RF-10 y RF-13: qué hacer cuando Google devuelve a una persona.
 * - Sin email, o sin que Google lo dé por verificado: no entra (ni siquiera con el email de Colo: spec 002, RF-7b).
 * - Con el email de Colo verificado: es barbero y no se le crea ningún cliente (RF-7, RF-9). Sin `BARBER_EMAIL`
 *   configurado, nadie es barbero (RF-8).
 * - Cualquier otra: cliente. Si es la primera vez se le crea su ficha (con el nombre de Google, o la parte del email
 *   antes de la @ si no hay: DT-6); si ya la tenía, es la misma y no se toca (RF-13).
 */
export async function enterWithGoogle(deps: { store: CustomersStore; barberEmail: string | null }, who: GoogleIdentity): Promise<GoogleEntry> {
  const email = who.email ? normalize(who.email) : "";
  if (!email || email.length > MAX_EMAIL || !who.emailVerified) return { kind: "denied" };

  const barberEmail = deps.barberEmail ? normalize(deps.barberEmail) : "";
  if (barberEmail && email === barberEmail) return { kind: "barber", destination: "/colo" };

  const customer = await deps.store.transaction((tx) => tx.registerAccount(who.userId, { fullName: googleDisplayName(who.name, email), email }));
  const profileComplete = customer.phone !== null;
  return { kind: "customer", customerId: customer.id, profileComplete, destination: profileComplete ? "/turnos" : "/perfil" };
}
