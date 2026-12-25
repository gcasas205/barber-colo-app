import type { CustomerMatch } from "@/modules/customers";

/** Spec 005, T7: lo que se intercambian la hoja "Cargar turno" y las acciones del servidor (solo datos simples). */
export type { CustomerMatch };

export type NewCustomerResult =
  | { ok: true; id: string }
  | { ok: false; fields: { name?: string; phone?: string } }
  | { ok: false; existing: CustomerMatch }
  | { ok: false; error: string };

/** El turno que ya tiene el cliente (RF-7): para llevarlo a la agenda de ese día. */
export type UpcomingTurno = { start: number; end: number; serviceName: string };

export type LoadResult =
  | {
      ok: true;
      id: string;
      start: number;
      /** WhatsApp con el mensaje armado; null si el cliente no tiene celular. */
      href: string | null;
      /** Si el cliente no tiene cuenta, el mensaje lleva el enlace; si tiene, lo ve en la app (RF-10). */
      hasLink: boolean;
    }
  | { ok: false; error: string; upcoming?: UpcomingTurno };

export type ShareResult = { ok: true; href: string } | { ok: false; error: string };
