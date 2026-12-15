import "server-only";
import { getCustomerHistory, type CustomerHistory } from "@/modules/appointments";
import type { OpenBlock } from "@/modules/conduct";
import type { Actor } from "@/modules/identity";
import { createConductStore } from "@/modules/conduct/infrastructure/conduct-store";
import { createCustomersTx } from "@/modules/customers/infrastructure/customers-store";
import { database, type Database } from "@/shared/db/client";
import { err, ok, type Result } from "@/shared/kernel";
import { appointmentsDeps } from "./appointments";

/** RF-27: la ficha del cliente para Colo (Clientes + Conducta + Turnos). La nota del bloqueo solo llega acá (RF-31). */
export type CustomerFile = CustomerHistory & {
  id: string;
  role: "holder" | "dependent" | "guest";
  nickname: string | null;
  block: OpenBlock | null;
};

export async function getCustomerFile(
  actor: Actor,
  customerId: string,
  now: Date,
  db: Database = database(),
): Promise<Result<CustomerFile, "NOT_ALLOWED" | "NOT_FOUND">> {
  if (actor.kind !== "barber") return err("NOT_ALLOWED");
  // Lecturas sin cambios: alcanza con leer en orden (el pool tiene una conexión: nunca una transacción dentro de otra).
  const history = await getCustomerHistory(appointmentsDeps(db), actor, customerId, now);
  if (!history.ok) return history;
  const [row, block] = await Promise.all([createCustomersTx(db).getCustomer(customerId), createConductStore(db).openBlock(customerId)]);
  if (!row) return err("NOT_FOUND");
  return ok({ ...history.value, id: row.id, role: row.role, nickname: row.nickname, block });
}
