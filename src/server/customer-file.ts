import "server-only";
import { getCustomerHistory, type CustomerHistory } from "@/modules/appointments";
import type { OpenBlock } from "@/modules/conduct";
import type { Actor } from "@/modules/identity";
import { benefitsSnapshot, type BenefitsSnapshot } from "@/modules/pricing";
import { createConductStore } from "@/modules/conduct/infrastructure/conduct-store";
import { createCustomersTx } from "@/modules/customers/infrastructure/customers-store";
import { database, type Database } from "@/shared/db/client";
import { err, ok, type Result } from "@/shared/kernel";
import { appointmentsDeps } from "./appointments";
import { loyaltyData } from "./loyalty";

/**
 * Spec 009, RF-32: lo que la ficha muestra de los beneficios: la foto de la persona (reglas activas y su resumen, de donde salen las
 * barras) y los descuentos otorgados sobre **todos** sus turnos (no sobre los 200 del historial, DT-19).
 */
export type FileBenefits = { snapshot: BenefitsSnapshot; discounts: { count: number; cents: number } };

/** RF-27: la ficha del cliente para Colo (Clientes + Conducta + Turnos). La nota del bloqueo solo llega acá (RF-31). */
export type CustomerFile = CustomerHistory & {
  id: string;
  role: "holder" | "dependent" | "guest";
  nickname: string | null;
  block: OpenBlock | null;
  /** Spec 009: `null` si no hay beneficios activos, si la persona no suma (invitado que se registró solo) o si falló la lectura. */
  benefits: FileBenefits | null;
};

const errorCode = (e: unknown) => String((e as { code?: unknown } | null)?.code ?? (e instanceof Error ? e.name : "ERROR"));

/**
 * Spec 009, RF-32, plan §5 (presupuesto: 3 sentencias): el perfil (quién es y su cumpleaños), las reglas y el resumen de visitas con los
 * descuentos otorgados. Si falla la lectura la ficha se ve igual, sin la sección (solo se registra el código del error: nada de nombres
 * ni montos, RNF-7). Sin reglas activas no hay sección; quien no suma (earns = false) no pregunta el resumen.
 */
async function readBenefits(db: Database, customerId: string, now: Date): Promise<FileBenefits | null> {
  try {
    const data = loyaltyData(db);
    const [profile] = await data.profiles([customerId]);
    const snapshot = await benefitsSnapshot(data, profile ? [profile] : [], now);
    const person = snapshot.people.find((p) => p.customerId === customerId);
    // Sin reglas activas, o si la persona no suma, la foto no la trae: no hay sección.
    if (!person) return null;
    return { snapshot, discounts: person.summary.discounts };
  } catch (e) {
    console.warn("[beneficios] no se pudo leer el progreso de la ficha:", errorCode(e));
    return null;
  }
}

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
  const benefits = await readBenefits(db, row.id, now);
  return ok({ ...history.value, id: row.id, role: row.role, nickname: row.nickname, block, benefits });
}
