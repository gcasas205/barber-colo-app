import type { Eligibility } from "@/modules/conduct";
import type { Actor } from "@/modules/identity";
import { err, ok, type Result } from "@/shared/kernel";
import { historyCounts } from "../domain/attendance";
import { isActiveStatus, isUpcoming } from "../domain/policy";
import type { AppointmentsDeps, CustomerContact, HistoryItem } from "./ports";

const HISTORY_LIMIT = 200;

/** RF-27: lo que la ficha del cliente toma de Turnos (y de Conducta, vía `eligibilityOf`). */
export type CustomerHistory = {
  contact: CustomerContact;
  items: HistoryItem[];
  counts: ReturnType<typeof historyCounts>;
  consecutiveNoShows: number;
  eligibility: Eligibility;
  /** RF-20: el turno futuro activo, para decidir si cancelarlo al bloquear. */
  upcoming: HistoryItem | null;
};

/** RF-27, RF-31: solo Colo ve la ficha. */
export async function getCustomerHistory(
  deps: AppointmentsDeps,
  actor: Actor,
  customerId: string,
  now: Date,
): Promise<Result<CustomerHistory, "NOT_ALLOWED" | "NOT_FOUND">> {
  if (actor.kind !== "barber") return err("NOT_ALLOWED");
  return deps.transaction(async (tx) => {
    const contact = await tx.contactFor(customerId);
    if (!contact) return err("NOT_FOUND" as const);
    const items = await tx.customerHistory(customerId, HISTORY_LIMIT);
    const { eligibility, consecutiveNoShows } = await tx.eligibilityOf(customerId);
    const upcoming = [...items].reverse().find((i) => isActiveStatus(i.status) && isUpcoming(i, now)) ?? null;
    return ok({ contact, items, counts: historyCounts(items), consecutiveNoShows, eligibility, upcoming });
  });
}
