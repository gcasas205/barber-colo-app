import type { Interval, ScheduleConfig, WeeklyRange } from "@/modules/schedule";
import type { LocalDate } from "@/shared/kernel";
import type { ActiveStatus, AppointmentStatus } from "../domain/policy";

export type Appointment = {
  id: string;
  customerId: string;
  /** Nombre de la persona del turno (spec 004b: puede ser una persona a cargo). */
  customerName: string;
  serviceId: string;
  serviceName: string;
  start: Date;
  end: Date;
  status: AppointmentStatus;
  /** Precio congelado al reservar (RN-06b). */
  priceCents: number;
  customerReschedules: number;
  bookedAt: Date;
};

/** Lo último que hizo Colo con un turno del cliente y el cliente todavía no vio (RF-20). */
export type BarberNotice = {
  eventId: string;
  /** Para quién era el turno (spec 004b, RF-14). */
  customerId: string;
  customerName: string;
  kind: "cancelled" | "rescheduled";
  serviceName: string;
  fromStart: Date;
  toStart: Date | null;
  reason: string;
};

/** Un turno en la agenda de Colo (RF-22). */
export type AgendaItem = Appointment & {
  /** Spec 004b, RF-16: de una persona a cargo, el titular y su celular. */
  customer: { name: string; nickname: string | null; phone: string | null; isGuest: boolean; holderName: string | null };
  /** Última reserva o reprogramación hecha por el cliente (para "Nuevo"). */
  lastCustomerChangeAt: Date | null;
  /** Spec 005, RF-9: quién lo cargó ("Cargado por Colo" y reenviar el mensaje solo valen para `barber`). */
  origin: AppointmentOrigin;
};

/** Spec 005, RF-5: el turno lo sacó el cliente o lo cargó Colo. */
export type AppointmentOrigin = "customer" | "barber";

/**
 * Spec 005: el cliente del turno y a quién escribirle. `hasAccount`: titular o persona a cargo (sin enlace,
 * RF-10). De una persona a cargo, `phone` es el del titular y `holderName` su nombre.
 */
export type CustomerContact = { name: string; phone: string | null; hasAccount: boolean; holderName: string | null; /** Ya se vinculó a una cuenta: no se le cargan turnos nuevos. */ linked: boolean };

/**
 * Spec 005, plan §2: arma el enlace del turno. Lo implementa el servidor con los secretos; los casos de uso no
 * los conocen. `issue` crea uno nuevo (nonce al azar); `url` rearma el de un nonce guardado (RF-9).
 */
export interface LinkIssuer {
  issue(appointmentId: string): { nonce: Uint8Array; hash: Uint8Array; url: string };
  url(appointmentId: string, nonce: Uint8Array): string;
  /** RF-14: el hash con el que se busca un token recibido; null si no puede ser un token (no se busca). */
  hash(token: string): Uint8Array | null;
}

export type ServiceInfo = { id: string; name: string; durationMinutes: number; priceCents: number; active: boolean };

export type AppointmentEvent = {
  appointmentId: string;
  at: Date;
  actor: "customer" | "barber";
  /** null: el cliente desde el enlace del turno, sin sesión (spec 005, RF-12). */
  actorUserId: string | null;
  kind: "booked" | "cancelled" | "rescheduled";
  from: Interval | null;
  to: Interval | null;
  late: boolean;
  reason: string | null;
};

/** Lo que necesita Turnos de Agenda para recalcular los horarios libres en el servidor (RF-9). */
export type SlotContext = { ranges: WeeklyRange[]; config: ScheduleConfig; occupations: Interval[] };

/** Operaciones de turnos dentro de una transacción (clarificación 3 y 4). */
export interface AppointmentsTx {
  /** Bloquea la fila de ajustes en modo compartido: Ajustes espera a las reservas y viceversa. */
  lockScheduleShared(): Promise<void>;
  /** Bloquea la fila del cliente: dos pestañas del mismo cliente se ordenan. */
  lockCustomer(customerId: string): Promise<boolean>;
  /** Franjas, configuración y lapsos ocupados (bloqueos y turnos activos, menos `exclude`) en `range`. */
  slotContext(range: Interval, exclude: string | null): Promise<SlotContext>;
  service(id: string): Promise<ServiceInfo | null>;
  /**
   * El turno activo del cliente que todavía no terminó, si hay. Con `bookedBy`, solo uno que sacó esa sesión
   * de invitado (002 RF-17).
   */
  upcomingFor(customerId: string, now: Date, bookedBy?: string | null): Promise<Appointment | null>;
  /**
   * Todos los turnos activos que todavía no terminaron de estos clientes, por fecha (spec 005, RF-22: al vincular,
   * una persona puede quedar con más de uno). Con `bookedBy`, solo los que sacó esa sesión de invitado.
   */
  upcomingAll(customerIds: string[], now: Date, bookedBy?: string | null): Promise<Appointment[]>;
  /** La sesión del cliente que sacó el turno (evento `booked` del cliente), o null si lo cargó Colo. */
  bookedBy(appointmentId: string): Promise<string | null>;
  /** Con la fila bloqueada. */
  get(id: string): Promise<Appointment | null>;
  /** "OVERLAP" si la restricción de exclusión de la base lo frenó (RF-12). Spec 005: `origin` = quién lo cargó. */
  insert(a: {
    customerId: string;
    serviceId: string;
    period: Interval;
    status: ActiveStatus;
    priceCents: number;
    bookedAt: Date;
    origin: AppointmentOrigin;
  }): Promise<string | "OVERLAP">;
  /** Spec 005, RF-5: guarda el nonce y el hash del enlace (nunca el token). */
  setLink(id: string, link: { nonce: Uint8Array; hash: Uint8Array }): Promise<void>;
  /** Spec 005, plan §2: el turno se canceló o su cliente se vinculó; el enlace deja de existir. */
  clearLink(id: string): Promise<void>;
  /** Spec 005, RF-14: el turno de ese hash de enlace y si su cliente ya está vinculado. */
  findByLinkHash(hash: Uint8Array): Promise<{ id: string; linked: boolean } | null>;
  /** Spec 005, RF-15: enlaces que no sirvieron desde esa conexión después de `after` (sin incluirlo). */
  countLinkFailures(ipHash: string, after: Date): Promise<number>;
  recordLinkFailure(ipHash: string, at: Date): Promise<void>;
  /** Spec 005, RF-16: la última vez que Colo movió este turno, con su motivo. */
  lastBarberMove(appointmentId: string): Promise<{ fromStart: Date; toStart: Date; reason: string } | null>;
  /** Spec 005, RF-16: el motivo, si lo último que pasó con el turno es que Colo lo canceló; si no, null. */
  lastBarberCancel(appointmentId: string): Promise<string | null>;
  /** Spec 005, RF-9: el nonce del enlace vigente, para rearmar el mismo enlace; null si no tiene. */
  linkNonce(id: string): Promise<Uint8Array | null>;
  /** Spec 005, RF-8 y RF-10: a quién se le escribe por WhatsApp por un turno de este cliente. */
  contactFor(customerId: string): Promise<CustomerContact | null>;
  move(id: string, period: Interval, status: ActiveStatus, customerReschedules: number): Promise<"ok" | "OVERLAP">;
  setStatus(id: string, status: AppointmentStatus): Promise<void>;
  addEvent(e: AppointmentEvent): Promise<void>;
  /** Lo último que hizo Colo con un turno de estos clientes y no se vio. */
  unseenBarberNotice(customerIds: string[], bookedBy?: string | null): Promise<BarberNotice | null>;
  markNoticeSeen(eventId: string, customerIds: string[], at: Date): Promise<void>;
  /** Spec 004b: el titular y sus personas a cargo activas (la cuenta), titular primero. */
  accountMembers(accountUserId: string): Promise<{ customerId: string; name: string; isHolder: boolean }[]>;
  agenda(range: Interval): Promise<AgendaItem[]>;
  /** Cuándo vio Colo por última vez la agenda de cada día, desde `since` (fecha local) en adelante. */
  agendaSeen(userId: string, since: LocalDate): Promise<Map<LocalDate, Date>>;
  setAgendaSeen(userId: string, day: LocalDate, at: Date): Promise<void>;
}

export type AppointmentsDeps = { transaction<T>(fn: (tx: AppointmentsTx) => Promise<T>): Promise<T> };
