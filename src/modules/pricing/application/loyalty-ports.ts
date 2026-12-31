import type { BenefitDraft, BenefitRule, Applied, Settled, VisitSummary } from "../domain/benefits";
import type { MonthDay } from "../domain/birthday";

/** De quién se calcula: si acumula visitas (no es un invitado que se registró solo, S-7) y su cumpleaños, si lo cargó. */
export type LoyaltyProfile = { customerId: string; earns: boolean; birthday: MonthDay | null };

/**
 * Lo que se pregunta por cada persona: `start` es el instante del turno (las visitas previas son las anteriores a él) y
 * `monthStart` las 00:00 locales del 1.º de su mes (`instantAt(monthStartOf(día local), 0)`: lo calcula el kernel, nunca SQL con zona).
 */
export type VisitKey = { customerId: string; start: Date; monthStart: Date };

/**
 * UN solo almacén de reglas: lo leen marcar, las pantallas y el reloj, y lo escribe Ajustes (T5a lo reusa). La escritura
 * devuelve "DUPLICATE" cuando la frena el índice único de la base (un activo por tipo y N, RF-3).
 */
export interface BenefitRulesStore {
  listActive(): Promise<BenefitRule[]>;
  /** Todas, con los activos primero (Ajustes, RF-6). */
  listAll(): Promise<BenefitRule[]>;
  insert(draft: BenefitDraft, active: boolean, now: Date): Promise<string | "DUPLICATE">;
  /** El tipo no cambia (RF-2). */
  update(id: string, edit: Omit<BenefitDraft, "kind">, now: Date): Promise<"ok" | "DUPLICATE" | "NOT_FOUND">;
  setActive(id: string, active: boolean, now: Date): Promise<"ok" | "DUPLICATE" | "NOT_FOUND">;
}

/** Lecturas de fidelización. Cada método es UNA consulta (RNF-4). */
export interface LoyaltyData {
  activeRules(): Promise<BenefitRule[]>;
  /** Una consulta, alineada con `keys`. Las llaves que no son UUID dan un resumen en cero. `currentMonthStart`: las 00:00 locales del 1.º del mes de hoy. */
  visitSummaries(keys: VisitKey[], currentMonthStart: Date): Promise<VisitSummary[]>;
  /** Solo trae a quienes existen: quien falta no acumula. */
  profiles(customerIds: string[]): Promise<LoyaltyProfile[]>;
}

/** Lo que se guarda al marcar Asistió (RF-11 a RF-19) más el aviso del próximo corte (RF-33). */
export type LoyaltySettlement = Settled & {
  /** La visita suma: la persona acumula y el servicio suma (RF-7, RF-10). */
  countsForBenefits: boolean;
  /** Año del cumpleaños gastado, solo si el descuento de cumpleaños quedó en el detalle. */
  birthdayYear: number | null;
  nextCut: Applied[];
};

/** Una persona de la foto: solo quienes acumulan, con su resumen. */
export type SnapshotPerson = { customerId: string; earns: boolean; birthday: MonthDay | null; summary: VisitSummary };

/**
 * Datos planos y serializables que pasan de la pantalla del servidor a la del cliente (RF-24, RF-27 a RF-30).
 * `asOf`: el instante (ms) en que se leyó.
 */
export type BenefitsSnapshot = { asOf: number; rules: BenefitRule[]; people: SnapshotPerson[] };

/** Una persona tal como la conocen las pantallas del cliente (su perfil y sus personas a cargo). */
export type SnapshotInput = { customerId: string; earns: boolean; birthday: MonthDay | null };

/** Un turno al que se le calcula el estimado. */
export type EstimateTurn = { turnId: string; customerId: string; countsForBenefits: boolean; basePriceCents: number; start: Date };
