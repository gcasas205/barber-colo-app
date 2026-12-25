import "server-only";
import { createHash } from "node:crypto";
import { headers } from "next/headers";
import type { CustomersStore } from "@/modules/customers";
import { forgetCustomer } from "@/modules/notifications";
import { createConductStore } from "@/modules/conduct/infrastructure/conduct-store";
import { createCustomersTx } from "@/modules/customers/infrastructure/customers-store";
import { createNotificationsStore } from "@/modules/notifications/infrastructure/notifications-store";
import { database, type Database } from "@/shared/db/client";
import { authEnv } from "@/shared/config/env";
import { deliverSoon, noticeForLinking, notifierFor } from "./notifications";

/**
 * Clientes, con los avisos de la spec 006 en la misma transacción: dar de baja a alguien borra los avisos sobre
 * esa persona (RF-44) y la nota de sus bloqueos (spec 008, RNF-7), y una vinculación del sistema avisa a Colo (RF-31). Clientes no conoce a Avisos.
 */
export function customersStore(db: Database = database()): CustomersStore {
  return {
    // Solo lecturas: sin transacción y sin los avisos que acompañan a las escrituras.
    read: (fn) => fn(createCustomersTx(db)),
    transaction: async (fn) => {
      let queued = false;
      const out = await db.transaction().execute((trx) => {
        const tx = createCustomersTx(trx);
        return fn({
          ...tx,
          anonymize: async (id) => {
            await tx.anonymize(id);
            await forgetCustomer(createNotificationsStore(trx), id);
            await createConductStore(trx).forgetBlockNotes(id);
          },
          recordLinking: async (l) => {
            await tx.recordLinking(l);
            if (l.by === "system" && (await noticeForLinking(trx, notifierFor(trx), l))) queued = true;
          },
        });
      });
      if (queued) deliverSoon();
      return out;
    },
  };
}

/**
 * Hash de la IP para limitar los intentos de invitado (RF-18b). Nunca se guarda la IP: solo
 * sha256(pepper + IP). La IP sale del primer valor de x-forwarded-for, que pone el hosting.
 */
export async function ipHash(): Promise<string> {
  const pepper = authEnv().IP_HASH_PEPPER;
  if (!pepper && process.env.NODE_ENV === "production") throw new Error("Falta IP_HASH_PEPPER");
  const forwarded = (await headers()).get("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0]?.trim() || "desconocida";
  return createHash("sha256").update(`${pepper ?? "solo-desarrollo"}:${ip}`).digest("hex");
}
