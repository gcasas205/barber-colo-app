import type { CustomerMatch } from "@/modules/customers";
import type { AgendaTurno } from "./AgendaDay";

/** Spec 005, RF-2: un cliente encontrado (o recién creado) para cargarle un turno. */
export type CustomerOption = {
  id: string;
  kind: "holder" | "dependent" | "guest";
  name: string;
  nickname: string | null;
  /** De una persona a cargo, el del titular (a quien se le escribe). */
  phone: string | null;
  holderName: string | null;
};

export const optionOf = (c: CustomerMatch): CustomerOption => ({ id: c.id, kind: c.kind, name: c.name, nickname: c.nickname, phone: c.phone, holderName: c.holderName });

/** RF-8: a dónde abre "Enviar por WhatsApp" (null: no hay celular) y el texto, para mostrarlo antes. */
export type ShareView = { href: string | null; text: string };

export type CreateCustomerResult =
  | { ok: true; customer: CustomerOption }
  | { ok: false; fields: { name?: string; phone?: string } }
  /** RF-4: el celular ya es de otro cliente. */
  | { ok: false; existing: CustomerOption }
  | { ok: false; error: string };

export type LoadTurnoResult =
  | { ok: true; start: number; share: ShareView }
  /** RF-7: ya tiene un turno futuro; se muestra para cambiarlo o cancelarlo. */
  | { ok: false; upcoming: AgendaTurno }
  | { ok: false; error: string };

export type ShareResult = { ok: true; share: ShareView } | { ok: false; error: string };
