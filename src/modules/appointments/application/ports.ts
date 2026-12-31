import type { Interval, ScheduleConfig, WeeklyRange } from "@/modules/schedule";
import type { LocalDate } from "@/shared/kernel";
import type { Notifier } from "@/modules/notifications";
import type { NoticeSettings } from "../domain/deadlines";
import type { Eligibility, Mark } from "@/modules/conduct";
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
  /** Spec 007 (RN-29, D7-11): reserva o última reprogramación. */
  slotSetAt: Date;
  /** Spec 007: marcas de lo que ya pasó con el turno (cada una, una sola vez: RF-27). */
  reminderSentAt: Date | null;
  confirmationRequestedAt: Date | null;
  lateConfirmedAt: Date | null;
  /** Spec 008: hora de la primera marca (Asistió o Faltó, DA-4) y precio final si Asistió (RNF-08). */
  markedAt: Date | null;
  finalPriceCents: number | null;
  /**
   * Spec 009 (campos de lectura, opcionales para no tocar los fixtures de la 008): si el servicio del turno suma para los
   * beneficios (lo trae `base()` sin otra consulta), el descuento de la liquidación (null si no está marcado Asistió) y su
   * detalle por beneficio.
   */
  serviceCountsForBenefits?: boolean;
  discountCents?: number | null;
  discounts?: SettlementDiscount[];
};

/** Spec 009 (RNF-8): un descuento de la liquidación de un turno Asistió, con los valores del momento en que se marcó. */
export type SettlementDiscount = { ruleId: string; kind: string; n: number | null; percent: number; amountCents: number };

/**
 * Spec 009 (RF-33): un beneficio que cumpliría el próximo corte. La unión de `kind` se repite a propósito (como en Avisos):
 * Turnos no importa Precios, y así el aviso se arma sin conversiones.
 */
export type NextCutBenefit = { kind: "nth_in_month" | "every_nth" | "birthday"; n: number | null; percent: number };

/**
 * Spec 009 (plan §4.2): la liquidación de un turno Asistió. La arma el servidor con Precios (`settleAttendance`); Turnos solo
 * la guarda (`setMark`) y avisa el próximo corte con `nextCut`, que viene vacío si no corresponde (RF-33, RF-34, RF-37).
 */
export type Settlement = {
  basePriceCents: number;
  discountCents: number;
  finalPriceCents: number;
  discounts: SettlementDiscount[];
  /** La visita suma: la persona acumula y el servicio suma (RF-7, RF-10). */
  countsForBenefits: boolean;
  /** Año del cumpleaños gastado, solo si el descuento de cumpleaños quedó en el detalle. */
  birthdayYear: number | null;
  nextCut: NextCutBenefit[];
};

/** Spec 007: un turno recién reservado o cargado (sin recordatorio, pedido ni respuesta tarde; 008: sin marca). */
export const FRESH_MARKS = (bookedAt: Date) => ({
  slotSetAt: bookedAt,
  reminderSentAt: null,
  confirmationRequestedAt: null,
  lateConfirmedAt: null,
  markedAt: null,
  finalPriceCents: null,
});

/** Lo último que hizo Colo con un turno del cliente y el cliente todavía no vio (RF-20). */
export type BarberNotice = {
  eventId: string;
  /** Para quién era el turno (spec 004b, RF-14). */
  customerId: string;
  customerName: string;
  /** Spec 007: "released", Colo liberó el turno sin confirmar (RF-18). */
  kind: "cancelled" | "rescheduled" | "released";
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
  /** Spec 005: lo sacó el cliente o lo cargó Colo ("Cargado por Colo" en la agenda). */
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

export type ServiceInfo = {
  id: string;
  name: string;
  durationMinutes: number;
  priceCents: number;
  active: boolean;
  /** Spec 009 (RF-10): si el servicio suma para los beneficios, tal como está cuando se marca el turno. */
  countsForBenefits: boolean;
};

export type AppointmentEvent = {
  appointmentId: string;
  at: Date;
  /** Spec 007: "system" es el reloj (sin usuario). */
  actor: "customer" | "barber" | "system";
  /** null: el cliente desde el enlace del turno, sin sesión (spec 005, RF-12), o el sistema. */
  actorUserId: string | null;
  kind: AppointmentEventKind;
  from: Interval | null;
  to: Interval | null;
  late: boolean;
  reason: string | null;
  /** Spec 008 (P-17, RF-3): cambio de servicio al marcar Asistió. */
  serviceChange?: ServiceChange | null;
};

export type ServiceChange = { fromServiceId: string; toServiceId: string; fromPriceCents: number; toPriceCents: number };

/** RF-1 de la 007 (RNF-13): cada paso del proceso de confirmación queda en el historial. */
export type AppointmentEventKind =
  | "booked"
  | "cancelled"
  | "rescheduled"
  | "reminder_sent"
  | "confirmation_requested"
  | "confirmed"
  | "expired"
  | "late_confirmation"
  | "kept"
  | "released"
  // Spec 008 (RF-10).
  | "approved"
  | "rejected"
  | "attended"
  | "no_show"
  | "attendance_corrected";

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
  /** Spec 007, RF-21: `at` pasa a ser el momento de referencia y se limpian las marcas de recordatorio y pedido. */
  move(id: string, period: Interval, status: ActiveStatus, customerReschedules: number, at: Date): Promise<"ok" | "OVERLAP">;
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

  // Spec 007.
  /** Horas del recordatorio y del resumen (Ajustes, RF-26). */
  noticeSettings(): Promise<NoticeSettings>;
  /** Cambia el estado solo si sigue en `from` (gana el primero, caso 17). */
  setStatusIf(id: string, from: AppointmentStatus, to: AppointmentStatus): Promise<boolean>;
  /** RF-13: marca la respuesta tarde si todavía no estaba (una sola vez, caso 15). */
  markLateConfirmed(id: string, at: Date): Promise<boolean>;
  /**
   * Avisos de la 006 (`Notifier`), en la misma transacción. El servidor lo envuelve en un savepoint: si el aviso
   * falla, el cambio del turno sigue (RNF-3).
   */
  notify: Notifier["notify"];

  // Spec 007, pasos del reloj (plan §4).
  /**
   * Turnos que pueden tener algo pendiente: Reservado o Confirmado, con inicio entre ayer y pasado mañana, sin
   * recordatorio o con el pedido pendiente o por vencer. Los más próximos primero.
   */
  deadlineCandidates(now: Date, limit: number): Promise<string[]>;
  /** `for update skip locked`: null si no existe o si otra corrida del reloj lo tiene (caso 11). */
  lockForDeadline(id: string): Promise<Appointment | null>;
  /** RF-2: marca el recordatorio si todavía no estaba. */
  markReminded(id: string, at: Date): Promise<boolean>;
  /** RF-7: marca el pedido si todavía no estaba (abre la ventana). */
  markConfirmationRequested(id: string, at: Date): Promise<boolean>;
  /** RF-25, RF-27: `true` solo la primera vez para ese trabajo y día. */
  claimRun(job: DailyJob, day: LocalDate): Promise<boolean>;
  /** Los turnos activos de ese día local, por hora (RF-5, RF-24). */
  dayAppointments(day: LocalDate): Promise<{ id: string; start: Date }[]>;
  /** Cuáles de esos turnos le llegan al celular de su cliente ("Recibe avisos" de la 006, D7-21). Lo arma el servidor. */
  reachable(appointmentIds: string[]): Promise<Set<string>>;
  /** RF-29. */
  lastTickAt(): Promise<Date | null>;
  touchTick(at: Date): Promise<void>;

  // Spec 008 (plan §4.1).
  /** Las marcas del cliente (Asistió y Faltó, por inicio) para contar las faltas seguidas (RF-6). */
  marksOf(customerId: string): Promise<Mark[]>;
  /**
   * RF-2, RF-3, RF-5, RF-8: guarda la marca y, si cambió el servicio, el servicio, el período y el precio base. Spec 009: Asistió
   * guarda la liquidación completa (descuento, detalle, si cuenta y el año del cumpleaños); Faltó la borra y libera el cumpleaños
   * (RF-19, RF-20).
   */
  setMark(
    id: string,
    m:
      | { status: "attended"; markedAt: Date; settlement: Settlement; service?: { id: string; period: Interval; priceCents: number } }
      | { status: "no_show"; markedAt: Date },
  ): Promise<void>;
  /** RF-4: los turnos activos (con su cliente) que se superponen con `period`, sin `exclude`. */
  activeOverlapping(period: Interval, exclude: string): Promise<{ id: string; start: Date; end: Date; customerName: string }[]>;
  /**
   * Spec 009 (RF-11 a RF-19, RF-33): los descuentos del turno que se marca, con las visitas previas a su inicio. Lo arma el
   * servidor con Precios dentro de la misma transacción. `countsForBenefits` es el del servicio con que queda el turno.
   */
  settle(q: { customerId: string; countsForBenefits: boolean; basePriceCents: number; start: Date; now: Date }): Promise<Settlement>;
  /** RF-11, RF-19: habilitación de la persona (bloqueo propio o del titular, y faltas seguidas). Lo arma el servidor con Conducta. */
  eligibilityOf(customerId: string): Promise<{ eligibility: Eligibility; consecutiveNoShows: number }>;
  /** RF-11 (DA-5): las dos anticipaciones de los ajustes de la agenda. */
  bookingNotice(): Promise<BookingNotice>;
  /** RF-15: ids de reservas Por aprobar vencidas (inicio − 1 h <= now), las más próximas primero. */
  pendingApprovalCandidates(now: Date, limit: number): Promise<string[]>;
  /** `for update skip locked`: null si no existe o si otra corrida del reloj lo tiene. */
  lockPendingApproval(id: string): Promise<Appointment | null>;
  /** RF-27: los turnos del cliente con sus eventos, del más nuevo al más viejo (hasta `limit`). */
  customerHistory(customerId: string, limit: number): Promise<HistoryItem[]>;
  /** RF-26: turnos que se pueden marcar (Reservado, Confirmado, Sin confirmar) con inicio antes de `before`. */
  unmarkedBefore(before: Date): Promise<{ status: AppointmentStatus; start: Date }[]>;
}

export type BookingNotice = { minNoticeMinutes: number; approvalMinNoticeMinutes: number };

/** Spec 008, RF-27: un turno de la ficha con su historial (quién hizo cada cambio y cuándo). */
export type HistoryItem = {
  id: string;
  start: Date;
  end: Date;
  serviceName: string;
  priceCents: number;
  finalPriceCents: number | null;
  /** Spec 009: descuento de la liquidación y su detalle (opcionales, como en `Appointment`). */
  discountCents?: number | null;
  discounts?: SettlementDiscount[];
  status: AppointmentStatus;
  events: HistoryEvent[];
};
export type HistoryEvent = {
  at: Date;
  kind: AppointmentEventKind;
  actor: AppointmentEvent["actor"];
  late: boolean;
  reason: string | null;
  /** P-17: "Corte $ 18.000 → Completo $ 20.000". */
  serviceChange: { fromServiceName: string; toServiceName: string; fromPriceCents: number; toPriceCents: number } | null;
};

/** Avisos de día fijo (RF-5, RF-24). */
export type DailyJob = "daily_summary" | "unreachable_tomorrow" | "birthday_week";

/**
 * Spec 009, plan §4.1: de qué persona se cuentan las visitas. `start` es el inicio del turno (las visitas previas son las
 * anteriores a él) y `monthStart` las 00:00 locales del 1.º de su mes. Tiene la forma del `VisitKey` de Precios (Turnos no
 * importa Precios: el servidor los junta).
 */
export type VisitQuery = { customerId: string; start: Date; monthStart: Date };
/** Lo que se sabe de las visitas de una persona; tiene la forma del `VisitSummary` de Precios. */
export type VisitTotals = {
  lifetimeBefore: number;
  inMonthBefore: number;
  lifetimeTotal: number;
  inMonthNow: number;
  birthdayYearsUsed: number[];
  /** Descuentos otorgados en TODOS los turnos de la persona (RF-32). */
  discounts: { count: number; cents: number };
};
/** Lectura de visitas para los beneficios (spec 009): la implementa el store de Turnos y la compone `src/server/loyalty.ts`. */
export interface VisitReads {
  /**
   * UNA consulta con `unnest`, alineada con `keys`: cuenta los turnos Asistió que suman (`counts_for_benefits`). Las llaves
   * cuyo `customerId` no es un UUID dan un resumen en cero y no van a la base (como `marksOf`); sin llaves válidas no consulta.
   * `currentMonthStart`: las 00:00 locales del 1.º del mes de hoy (lo calcula el kernel, nunca SQL con zona).
   */
  visitSummaries(keys: VisitQuery[], currentMonthStart: Date): Promise<VisitTotals[]>;
}

export type AppointmentsDeps = {
  transaction<T>(fn: (tx: AppointmentsTx) => Promise<T>): Promise<T>;
  /** Una sola lectura, sin transacción (dos idas y vueltas menos a la base). No para escribir ni para bloquear filas. */
  read<T>(fn: (tx: AppointmentsTx) => Promise<T>): Promise<T>;
};
