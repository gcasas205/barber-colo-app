import type { Actor } from "@/modules/identity";
import { err, ok, type Result } from "@/shared/kernel";
import { withDemoMark } from "../domain/dependent";
import { normalizeArPhone, type PhoneE164 } from "../domain/phone";
import { validateName } from "../domain/profile";
import { PhoneConflictError, type CustomerMatch, type CustomerQuery, type CustomerRow, type CustomersStore } from "./ports";

type Deps = { store: CustomersStore };
const SEARCH_LIMIT = 10;

/** "José  María" → "jose maria": sin tildes, minúsculas y espacios simples (la base hace lo mismo). */
const searchKey = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/**
 * Spec 005, RF-2: con letras se busca por nombre (desde 2); sin letras, por parte del celular (desde 4 dígitos).
 * Los comodines de LIKE no cuentan como texto. null: no hay nada que buscar.
 */
export function searchQuery(raw: string): CustomerQuery | null {
  const text = searchKey(raw.replace(/[%_\\]/g, ""));
  if (/\p{L}/u.test(text)) return text.length >= 2 ? { name: text, digits: null } : null;
  const digits = text.replace(/\D/g, "");
  return digits.length >= 4 ? { name: null, digits } : null;
}

/** Spec 005, RF-2: hasta 10 clientes activos. Solo Colo. */
export async function searchCustomers(deps: Deps, actor: Actor, raw: string, opts: { accountsOnly?: boolean } = {}): Promise<CustomerMatch[]> {
  if (actor.kind !== "barber") return [];
  const query = searchQuery(raw);
  if (!query) return [];
  return deps.store.transaction((tx) => tx.searchCustomers({ ...query, accountsOnly: opts.accountsOnly }, SEARCH_LIMIT));
}

const matchOf = (c: CustomerRow): CustomerMatch => ({ id: c.id, kind: c.role, name: c.fullName, nickname: c.nickname, phone: c.phone, holderName: null });

type ManualFields = { fields: Partial<Record<"name" | "phone", string>> };

/** RF-3: nombre (como el perfil) y celular argentino, con el error de cada campo. */
function validateManual(input: { name: string; phone: string }): Result<{ name: string; phone: PhoneE164 }, ManualFields> {
  const name = validateName(input.name);
  const phone = normalizeArPhone(input.phone);
  if (name.ok && phone.ok) return ok({ name: name.value, phone: phone.value });
  return err({ fields: { ...(name.ok ? {} : { name: name.error }), ...(phone.ok ? {} : { phone: phone.error }) } });
}

export type ManualCustomerError = "NOT_ALLOWED" | ManualFields | { existing: CustomerMatch };

/**
 * Spec 005, RF-3 y RF-4: Colo carga un cliente sin cuenta. Si el celular ya es de alguien, no crea otro y devuelve
 * ese cliente para elegirlo (caso 1). Colo de prueba crea clientes de prueba (D-11).
 */
export async function createManualCustomer(
  deps: Deps,
  actor: Actor,
  input: { name: string; phone: string },
): Promise<Result<{ id: string }, ManualCustomerError>> {
  if (actor.kind !== "barber") return err("NOT_ALLOWED");
  const valid = validateManual(input);
  if (!valid.ok) return valid;
  const { name, phone } = valid.value;
  const create = () =>
    deps.store.transaction(async (tx): Promise<Result<{ id: string }, ManualCustomerError>> => {
      const owner = await tx.lockPhoneOwner(phone);
      if (owner) return err({ existing: matchOf(owner) });
      return ok({ id: await tx.createManualCustomer({ fullName: withDemoMark(name, actor.demo), phone, isDemo: actor.demo }) });
    });
  // Otro cargó el mismo celular a la vez (índice único): se vuelve a mirar y se devuelve el que quedó.
  return create().catch((e) => {
    if (e instanceof PhoneConflictError) return create();
    throw e;
  });
}
