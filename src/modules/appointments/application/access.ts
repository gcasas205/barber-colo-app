import type { Actor } from "@/modules/identity";
import { isActiveStatus } from "../domain/policy";
import type { Appointment, AppointmentsTx } from "./ports";

// Quién puede ver y manejar qué turnos (specs 002, 004, 004b y 005). Lo usan los casos de uso del cliente y los
// de confirmación (spec 007).

/**
 * `device`: la sesión del invitado. 002 RF-17 (arreglado en la 005, T3): un invitado solo ve y maneja los
 * turnos que sacó desde ese dispositivo; otro puede haber cargado el mismo celular. Un titular: null (su cuenta).
 */
export type Who = { customerId: string; userId: string; account: string | null; device: string | null };

/** El cliente del actor, si ya tiene sus datos (RF-7: si no, hay que pedirlos antes de reservar). */
export function customerOf(actor: Actor): Who | "NOT_ALLOWED" | "NEEDS_CONTACT" {
  if (actor.kind === "customer") {
    if (!actor.customerId || !actor.profileComplete) return "NEEDS_CONTACT";
    return { customerId: actor.customerId, userId: actor.userId, account: actor.userId, device: null };
  }
  if (actor.kind === "guest") return actor.customerId ? { customerId: actor.customerId, userId: actor.userId, account: null, device: actor.userId } : "NEEDS_CONTACT";
  return "NOT_ALLOWED";
}

/** Spec 004b: los clientes cuyos turnos maneja el actor (el titular y sus personas a cargo; el invitado, el suyo). */
export async function membersOf(tx: AppointmentsTx, who: Who): Promise<string[]> {
  if (!who.account) return [who.customerId];
  const members = (await tx.accountMembers(who.account)).map((m) => m.customerId);
  return members.includes(who.customerId) ? members : [who.customerId, ...members];
}

/** Para ver los turnos de la cuenta sin exigir los datos de contacto (un titular sin perfil puede tener hijos). */
export function viewerOf(actor: Actor): Who | null {
  if (actor.kind === "customer" && actor.customerId) return { customerId: actor.customerId, userId: actor.userId, account: actor.userId, device: null };
  if (actor.kind === "guest" && actor.customerId) return { customerId: actor.customerId, userId: actor.userId, account: null, device: actor.userId };
  return null;
}

/** Un turno activo de la cuenta (004b, RF-12 y RF-15), con la fila bloqueada. */
export async function ownActive(tx: AppointmentsTx, who: Who, id: string): Promise<Appointment | null> {
  const a = await tx.get(id);
  if (!a || !isActiveStatus(a.status) || !(await membersOf(tx, who)).includes(a.customerId)) return null;
  return who.device && (await tx.bookedBy(a.id)) !== who.device ? null : a; // 002 RF-17
}
