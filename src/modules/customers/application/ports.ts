import type { PhoneE164 } from "../domain/phone";
import type { Birthday } from "../domain/profile";
import type { DemoKind } from "@/modules/identity";

export type CustomerRow = {
  id: string;
  role: "holder" | "dependent" | "guest";
  accountUserId: string | null;
  fullName: string;
  phone: PhoneE164 | null;
  birthday: Birthday | null;
  nickname: string | null;
  isDemo: boolean;
  createdAt: Date;
};

export type CustomerListItem = Pick<CustomerRow, "id" | "role" | "fullName" | "phone" | "nickname" | "isDemo" | "createdAt">;
export type ListCursor = { createdAt: Date; id: string };

/**
 * Spec 005, RF-2: un cliente que encuentra Colo al cargar un turno. De una persona a cargo, `phone` es el del
 * titular y `holderName` su nombre (para reconocerla).
 */
export type CustomerMatch = {
  id: string;
  kind: CustomerRow["role"];
  name: string;
  nickname: string | null;
  phone: PhoneE164 | null;
  holderName: string | null;
};

/** Spec 005: qué buscar. `name` ya sin tildes ni mayúsculas; `digits`, parte del celular. */
export type CustomerQuery = { name: string | null; digits: string | null };

/** Operaciones de clientes dentro de una transacción. */
export interface CustomersTx {
  /** Dueño activo del teléfono, con la fila bloqueada hasta el final de la transacción. */
  lockPhoneOwner(phone: PhoneE164): Promise<CustomerRow | null>;
  getCustomer(id: string): Promise<CustomerRow | null>;
  updateProfile(id: string, profile: { fullName: string; phone: PhoneE164; birthday: Birthday | null }): Promise<void>;
  linkGuest(guestId: string, holderId: string): Promise<void>;
  recordPhoneChange(change: { customerId: string; oldPhone: string | null; newPhone: string; changedBy: string }): Promise<void>;
  countGuestAttempts(ipHash: string, since: Date): Promise<number>;
  recordGuestAttempt(ipHash: string, at: Date): Promise<void>;
  createGuest(guest: { fullName: string; phone: PhoneE164 }): Promise<string>;
  addGuestDevice(authUserId: string, customerId: string): Promise<void>;
  findDemoAccount(authUserId: string): Promise<{ kind: DemoKind; customerId: string | null } | null>;
  saveDemoAccount(authUserId: string, kind: DemoKind, customerId: string | null): Promise<void>;
  createDemoHolder(authUserId: string, fullName: string): Promise<string>;
  listCustomers(limit: number, after: ListCursor | null): Promise<CustomerListItem[]>;
  setNickname(customerId: string, nickname: string | null): Promise<boolean>;
  /** Spec 004b: el titular de la cuenta, con la fila bloqueada (para contar y agregar de a uno). */
  lockHolder(accountUserId: string): Promise<CustomerRow | null>;
  /** Personas a cargo activas de la cuenta, por orden de alta. */
  listDependents(accountUserId: string): Promise<CustomerRow[]>;
  createDependent(d: { accountUserId: string; fullName: string; birthday: Birthday | null; isDemo: boolean }): Promise<string>;
  updateDependent(id: string, d: { fullName: string; birthday: Birthday | null }): Promise<void>;
  /** Saca los datos personales (nombre, cumpleaños, sobrenombre) y la marca como anonimizada (RNF-2). */
  anonymize(id: string): Promise<void>;
  /** 004b, RNF-1: la persona a cargo `id` de la cuenta, con la fila bloqueada (la reserva bloquea la misma). */
  lockDependent(accountUserId: string, id: string): Promise<CustomerRow | null>;
  /**
   * 004b, RF-4: ¿tiene un turno activo que todavía no terminó? Va en la misma transacción porque el pool
   * tiene una sola conexión (ADR-02): pedir otra desde adentro se traba.
   */
  hasUpcomingAppointment(customerId: string, now: Date): Promise<boolean>;
  /** Spec 005, RF-2: clientes activos (titulares, personas a cargo y sin cuenta), por nombre o celular. */
  searchCustomers(query: CustomerQuery, limit: number): Promise<CustomerMatch[]>;
  /** Spec 005, RF-3: cliente sin cuenta cargado por Colo (`guest` con `registered_by = 'barber'`). */
  createManualCustomer(c: { fullName: string; phone: PhoneE164; isDemo: boolean }): Promise<string>;
}

export interface CustomersStore {
  transaction<T>(fn: (tx: CustomersTx) => Promise<T>): Promise<T>;
}

/** Error de la base por teléfono duplicado (dos personas cargaron el mismo número a la vez). */
export class PhoneConflictError extends Error {
  constructor() {
    super("PHONE_CONFLICT");
  }
}
