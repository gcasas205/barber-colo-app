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
  /** Spec 005: el cliente de la cuenta con el que se vinculó (I-11), o null. */
  linkedTo: string | null;
};

/**
 * Spec 009 (RF-8, RF-35): lo que Precios necesita de una persona para calcular sus beneficios: si acumula visitas y su
 * cumpleaños. Tiene la misma forma que el `LoyaltyProfile` de Precios (un módulo no importa al otro).
 */
export type CustomerLoyaltyProfile = { customerId: string; earns: boolean; birthday: Birthday | null };

/**
 * Spec 009, T8 (RF-35): una persona con cuenta cuyo cumpleaños cae en una de las fechas pedidas. Tiene la misma forma que el
 * `BirthdayCandidate` de Precios (un módulo no importa al otro).
 */
export type CustomerBirthdayCandidate = { customerId: string; fullName: string; birthday: Birthday };

export type CustomerListRow = Pick<CustomerRow, "id" | "role" | "fullName" | "phone" | "nickname" | "isDemo" | "createdAt">;
/**
 * Spec 005, RF-22b: un cliente sin cuenta vinculado a esta cuenta (vinculación abierta), para poder desvincularlo.
 * `via`: la persona a cargo con la que se vinculó, o null si fue con el titular.
 */
export type LinkedCustomer = { manualId: string; name: string; via: string | null };
/** Un cliente en la lista de Colo; en un titular, los vinculados a su cuenta (spec 005). */
export type CustomerListItem = CustomerListRow & { linked: LinkedCustomer[] };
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
export type CustomerQuery = { name: string | null; digits: string | null; /** RF-19: solo titulares y personas a cargo. */ accountsOnly?: boolean };

/** Spec 005, RF-18 a RF-22b: una vinculación abierta (lo que se movió, para devolverlo al desvincular). */
export type Linking = { id: string; manualId: string; targetId: string; movedAppointmentIds: string[]; /** Sin aprobar por Colo (decisión del 2026-12-25). */ pending: boolean };

/**
 * Spec 005, RF-18 (cambio del 2026-12-25): una cuenta se registró con el celular de un cliente que cargó Colo y quedó unida
 * a él, pero Colo todavía tiene que aprobarlo. `targetName` es el nombre de la cuenta.
 */
export type PendingLinking = { id: string; manualId: string; manualName: string; targetId: string; targetName: string; linkedAt: Date };

/** Spec 005, RF-22b: enlace nuevo de un turno (lo arma el servidor con sus secretos). */
export type NewLink = (appointmentId: string) => { nonce: Uint8Array; hash: Uint8Array };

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
  /**
   * Spec 011, RF-3 y RF-13: el titular de una cuenta que entró con Google. Lo crea (sin celular, que no es de prueba, con su
   * email) o, si la cuenta ya tiene uno, devuelve ese sin tocarlo. Seguro si dos pedidos llegan a la vez.
   */
  registerAccount(authUserId: string, input: { fullName: string; email: string }): Promise<CustomerRow>;
  listCustomers(limit: number, after: ListCursor | null): Promise<CustomerListRow[]>;
  /** Spec 005, RF-22b: las vinculaciones abiertas con estos titulares o con sus personas a cargo, por fecha. */
  linkedToHolders(holderIds: string[]): Promise<(LinkedCustomer & { holderId: string })[]>;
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
  /** Spec 005, RNF-3: bloquea las filas de estos clientes no dados de baja, en orden por id (no se traban). */
  lockCustomers(ids: string[]): Promise<CustomerRow[]>;
  /**
   * Spec 005, RF-20: pasa todos los turnos de `fromId` a `toId` y les borra el enlace. Devuelve cuáles movió.
   * Escribe en la tabla de Turnos: va en la misma transacción que la vinculación (plan §4).
   */
  moveAppointments(fromId: string, toId: string): Promise<string[]>;
  /** RF-22b: devuelve a `toId` los turnos `ids` que siguen en `fromId`. */
  moveAppointmentsBack(ids: string[], fromId: string, toId: string): Promise<void>;
  /** RF-22b: un enlace nuevo para cada turno futuro activo del cliente. */
  reissueLinks(customerId: string, now: Date, newLink: NewLink): Promise<void>;
  /** RF-22b: saca la vinculación. Si otro cliente activo tomó el celular, `PhoneConflictError`. */
  unlinkCustomer(id: string): Promise<void>;
  recordLinking(l: {
    manualId: string;
    targetId: string;
    at: Date;
    by: "system" | "barber";
    userId: string | null;
    movedAppointmentIds: string[];
    /** Colo las aprueba al hacerlas; las del sistema quedan pendientes. */
    approved: boolean;
  }): Promise<void>;
  openLinkingOf(manualId: string): Promise<Linking | null>;
  closeLinking(id: string, at: Date, userId: string): Promise<void>;
  /** RF-18: las vinculaciones del sistema que esperan la aprobación de Colo, la más nueva primero. */
  pendingLinkings(): Promise<PendingLinking[]>;
  /** Colo aprobó: se guardan los turnos que se movieron (para poder deshacerlo). */
  approveLinking(id: string, at: Date, movedAppointmentIds: string[]): Promise<void>;
  /** Colo rechazó: la cuenta se queda sin el celular que no era suyo. */
  clearPhone(customerId: string): Promise<void>;
  /**
   * Spec 009: UNA consulta con `id = any(...)`. Trae solo a quienes existen (también a una persona dada de baja, sin cumpleaños):
   * quien falta no acumula. Ignora los ids que no son UUID.
   */
  loyaltyProfiles(ids: string[]): Promise<CustomerLoyaltyProfile[]>;
  /**
   * Spec 009, T8 (RF-35 a RF-37): UNA consulta, para el aviso de cumpleaños. Solo personas con cuenta (titular o persona a cargo),
   * no vinculadas ni dadas de baja, con el cumpleaños cargado y su (día, mes) en `pairs`. Un cliente sin cuenta no es candidato
   * aunque tuviera una fecha cargada (la aplicación no se lo deja cargar, pero la base sí).
   */
  birthdayCandidates(pairs: Birthday[]): Promise<CustomerBirthdayCandidate[]>;
  /** Spec 005, RF-3: cliente sin cuenta cargado por Colo (`guest` con `registered_by = 'barber'`). */
  createManualCustomer(c: { fullName: string; phone: PhoneE164; isDemo: boolean }): Promise<string>;
}

export interface CustomersStore {
  transaction<T>(fn: (tx: CustomersTx) => Promise<T>): Promise<T>;
  /** Solo lecturas, sin transacción (dos idas y vueltas menos a la base). No para escribir ni para bloquear filas. */
  read<T>(fn: (tx: CustomersTx) => Promise<T>): Promise<T>;
}

/** Error de la base por teléfono duplicado (dos personas cargaron el mismo número a la vez). */
export class PhoneConflictError extends Error {
  constructor() {
    super("PHONE_CONFLICT");
  }
}
