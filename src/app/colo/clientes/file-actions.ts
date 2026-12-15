"use server";

import { blockCustomer, unblockCustomer } from "@/modules/conduct";
import { getActor } from "@/server/auth/actor";
import { conductDeps } from "@/server/conduct";
import { getCustomerFile } from "@/server/customer-file";
import { toFileView, type FileView } from "./file-view";

// Spec 008, T8: bloquear y desbloquear desde la ficha (RF-18). La autorización está en el caso de uso.

export type FileResult = { ok: true; file: FileView | null } | { ok: false; error: string };

const MESSAGES: Record<string, string> = {
  NOTE_LENGTH: "La nota tiene que tener entre 3 y 200 caracteres (o dejala vacía).",
  ALREADY_BLOCKED: "Ya estaba bloqueado.",
  NOT_BLOCKED: "Ya estaba desbloqueado.",
  NOT_FOUND: "Ese cliente ya no está.",
  NOT_ALLOWED: "No tenés permiso para hacer esto.",
};
/** La ficha de nuevo, para mostrar el cambio sin recargar la pantalla (y el turno futuro al bloquear, RF-20). */
async function done(customerId: string): Promise<FileResult> {
  const f = await getCustomerFile(await getActor(), customerId, new Date());
  return { ok: true, file: f.ok ? toFileView(f.value) : null };
}
const fail = (code: string): FileResult => ({ ok: false, error: MESSAGES[code] ?? "No se pudo guardar. Probá de nuevo." });

export async function blockAction(customerId: unknown, note: unknown): Promise<FileResult> {
  if (typeof customerId !== "string" || typeof note !== "string") return fail("TRY_AGAIN");
  const r = await blockCustomer(conductDeps(), await getActor(), customerId, note.slice(0, 400), new Date());
  return r.ok ? done(customerId) : fail(r.error);
}

export async function unblockAction(customerId: unknown): Promise<FileResult> {
  if (typeof customerId !== "string") return fail("TRY_AGAIN");
  const r = await unblockCustomer(conductDeps(), await getActor(), customerId, new Date());
  return r.ok ? done(customerId) : fail(r.error);
}
