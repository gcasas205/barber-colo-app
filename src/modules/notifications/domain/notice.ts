import { localDateOf, type LocalDate } from "@/shared/kernel";

/** Quién recibe: un cliente (su usuario) o Colo como rol (DA-10). */
export type NoticeAudience = "customer" | "barber";

/**
 * Botones de la notificación. DA-2, DA-3: lo que cancela o libera un horario abre la app ("open"); el resto se
 * hace desde la notificación ("direct", con token de uso único, RF-40).
 */
export const ACTION_MODE = {
  confirm: "direct", // 007
  keep: "direct", // 007
  approve: "direct", // 008
  cancel: "open", // 006
  release: "open", // 007
  reject: "open", // 008
} as const satisfies Record<string, "direct" | "open">;

export type NoticeAction = keyof typeof ACTION_MODE;

export const ACTION_LABEL: Readonly<Record<NoticeAction, string>> = {
  cancel: "Cancelar turno",
  confirm: "Confirmar",
  keep: "Mantener",
  release: "Liberar",
  approve: "Aprobar",
  reject: "Rechazar",
};

/** Para leer una acción que llega de afuera (token, cuerpo de un pedido). */
export function isNoticeAction(raw: string): raw is NoticeAction {
  return Object.hasOwn(ACTION_MODE, raw);
}

/**
 * Tipos de aviso. Unión cerrada: un tipo nuevo obliga a escribir su texto en `renderNotice` (y su test).
 */
export type NoticeKind =
  | "appointment_booked" // a Colo (RF-25)
  | "appointment_cancelled" // a la otra parte (RF-26, RF-28)
  | "appointment_rescheduled" // a la otra parte (RF-27, RF-29)
  | "appointment_booked_by_barber" // al titular (RF-30)
  | "customer_linked" // a Colo (RF-31)
  | "action_result" // resultado de una acción directa (RF-39)
  | "test" // "Probar aviso" (RF-9)
  // Spec 007
  | "appointment_reminder" // al cliente, el día anterior (RF-2)
  | "confirmation_request" // al cliente, 1 h antes (RF-7)
  | "appointment_released" // al cliente, Colo liberó el horario (RF-18)
  | "appointment_confirmed" // a Colo (RF-11)
  | "appointment_unconfirmed" // a Colo, venció la ventana (RF-16)
  | "late_confirmation" // a Colo, "Voy igual" (RF-13)
  | "daily_summary" // a Colo, resumen del día (RF-24)
  | "unreachable_tomorrow" // a Colo, turnos de mañana de clientes sin avisos (RF-5)
  // Spec 008
  | "no_show_recorded" // al cliente, falta registrada (RF-7)
  | "approval_requested" // a Colo, reserva por aprobar (RF-12)
  | "booking_approved" // al cliente (RF-13)
  | "booking_rejected" // al cliente (RF-14)
  | "booking_expired" // al cliente, venció sin decisión (RF-15)
  // Spec 009
  | "benefit_next_cut" // al cliente, su próximo corte tiene descuento (RF-33)
  | "birthday_week"; // al cliente, empezó la ventana de su cumpleaños (RF-35)

/**
 * Un beneficio nombrado en un aviso (spec 009). La unión de `kind` se repite a propósito: el dominio de Avisos no
 * importa el de Precios.
 */
export type NoticeBenefit = { kind: "nth_in_month" | "every_nth" | "birthday"; n: number | null; percent: number };

/** Datos para armar el texto: cada spec pasa datos, nunca textos armados (salvo `resultText`, ver abajo). */
export type NoticeData = {
  /** Nombre de la persona del turno (se usa solo el de pila). */
  personName?: string;
  /** `customer_linked`: la cuenta que se registró con el celular de `personName` (solo el nombre de pila). */
  accountName?: string;
  /** Titular que hizo el cambio por una persona a cargo (avisos a Colo, RF-32); null si es la misma persona. */
  holderName?: string | null;
  /** P-16: persona a cargo de quien es el turno. Lo completa la resolución del destinatario, no el que llama. */
  forName?: string | null;
  serviceName?: string;
  start?: Date;
  fromStart?: Date;
  toStart?: Date;
  priceCents?: number;
  reason?: string | null;
  late?: boolean;
  count?: number;
  /** 007: vencimiento de la ventana de confirmación (RF-7). */
  until?: Date;
  /** 007: turnos de clientes sin avisos (RF-5, RF-24). */
  unreachableCount?: number;
  /** Solo para "action_result": el texto que devuelve el handler de la acción directa (plan §4). */
  resultText?: string;
  /** 009: descuento en %. `benefit_next_cut`: el total de `benefits`; `birthday_week`: el del cumpleaños. */
  percent?: number;
  /** 009, `benefit_next_cut`: los beneficios que cumpliría el próximo corte (RF-33). */
  benefits?: NoticeBenefit[];
  /** 009, `birthday_week`: el último día de la ventana, inclusive (RF-35). No es `until`, que es otra cosa (007). */
  windowEnd?: LocalDate;
};

/** A quién va un aviso. `appointmentId`: para un invitado, el celular que sacó ese turno (RF-33). */
export type Recipient = { to: "barber" } | { to: "customer"; customerId: string; appointmentId: string | null };

/** Pedido de aviso (RF-42, plan §4). */
export type NotifyInput = {
  recipient: Recipient;
  kind: NoticeKind;
  data: NoticeData;
  appointmentId: string | null;
  /** Hasta 2, en el orden en que se muestran. */
  actions?: NoticeAction[];
  /** Ruta interna adonde lleva tocar el aviso. */
  url?: string;
  /** Estable por hecho, nunca derivada de "ahora" (RF-23): "<kind>:<appointmentId>:<marca>". */
  dedupeKey: string;
  /** Vence el push y las acciones (RF-21, RF-40). */
  expiresAt?: Date | null;
  urgent?: boolean;
};

const id = (appointmentId: string) => encodeURIComponent(appointmentId);

/** Pantalla del turno para quien recibe el aviso: Inicio del cliente o la agenda de Colo en el día local del turno. */
export function appointmentUrl(audience: NoticeAudience, start: Date): string {
  return audience === "customer" ? "/turnos" : `/colo?dia=${localDateOf(start)}`;
}

/**
 * Adónde lleva una acción "open" (la pantalla pide confirmación, RF-38). Para una acción directa que ya no vale
 * (RF-39), abre el turno.
 */
export function openActionUrl(action: NoticeAction, appointmentId: string, audience: NoticeAudience, start: Date): string {
  switch (action) {
    case "cancel":
      return `/turnos?cancelar=${id(appointmentId)}`;
    case "release":
      return `${appointmentUrl("barber", start)}&liberar=${id(appointmentId)}`;
    case "reject":
      return `${appointmentUrl("barber", start)}&rechazar=${id(appointmentId)}`;
    default:
      return appointmentUrl(audience, start);
  }
}
