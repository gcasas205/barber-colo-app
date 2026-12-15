import "server-only";
import { getBookingEligibility } from "@/modules/appointments";
import type { Actor } from "@/modules/identity";
import { appointmentsDeps } from "@/server/appointments";
import type { BookingEligibilityView } from "./ConductNotice";

/** Spec 008 (RF-11, RF-19): la habilitación de cada persona de la cuenta, en orden. Sin dato, normal. */
export async function eligibilities(actor: Actor, customerIds: string[]): Promise<Map<string, BookingEligibilityView>> {
  const out = new Map<string, BookingEligibilityView>();
  for (const id of customerIds) {
    // Una por vez: el pool tiene una conexión.
    const r = await getBookingEligibility(appointmentsDeps(), actor, id || undefined);
    if (r.ok) out.set(id, r.value);
  }
  return out;
}
