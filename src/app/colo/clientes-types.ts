import type { CustomerListItem, ListCursor } from "@/modules/customers";

/** Spec 005, T9: lo que la pantalla de Clientes recibe del servidor (fechas en milisegundos). */
export type LinkedView = { manualId: string; manualName: string; targetName: string; by: "system" | "barber"; linkedAt: number };
export type NoticeView = { id: string; manualId: string; manualName: string; targetName: string; linkedAt: number };

/** Una tanda de la lista, con lo que quedó vinculado a cada cuenta que aparece en ella. */
export type ClientesPage = { items: CustomerListItem[]; next: ListCursor | null; linked: Record<string, LinkedView[]> };

export type LinkResult = { ok: true } | { ok: false; error: string };
