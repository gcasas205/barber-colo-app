import "server-only";
import type { LoyaltyData } from "@/modules/pricing";
import { createAppointmentsStore } from "@/modules/appointments/infrastructure/appointments-store";
import { createCustomersTx } from "@/modules/customers/infrastructure/customers-store";
import { createBenefitRulesStore } from "@/modules/pricing/infrastructure/benefit-rules-store";
import { database, type Database } from "@/shared/db/client";

/**
 * Spec 009, plan §4.5 (DT-12): las lecturas de fidelización que Precios necesita, armadas con el store de cada módulo (Precios
 * no lee tablas ajenas). Cada método es UNA sentencia y no abre transacción: el pool tiene una sola conexión (MEMORY.md).
 * `conn` es la base directa (una pantalla) o la transacción en curso (`settle`, que va en la misma que marca el turno).
 */
function loyaltyOn(conn: Database): LoyaltyData {
  const rules = createBenefitRulesStore(conn);
  const appointments = createAppointmentsStore(conn);
  const customers = createCustomersTx(conn);
  return {
    activeRules: () => rules.listActive(),
    visitSummaries: (keys, currentMonthStart) => appointments.visitSummaries(keys, currentMonthStart),
    profiles: (customerIds) => customers.loyaltyProfiles(customerIds),
  };
}

/** Para las pantallas (Inicio, Reservar, agenda, ficha): lecturas sobre la base directa, sin transacción. */
export const loyaltyData = (db: Database = database()): LoyaltyData => loyaltyOn(db);

/** Para `settle`: las mismas lecturas dentro de la transacción de marcar (una sola conexión: nunca abrir otra adentro). */
export const loyaltyDataFor = (tx: Database): LoyaltyData => loyaltyOn(tx);
