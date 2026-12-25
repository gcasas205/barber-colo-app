import type { InboxItem } from "@/modules/notifications";

/** Un aviso como lo ven la bandeja y la ventana de la campana (fechas en milisegundos para cruzar al cliente). */
export type AvisoView = {
  id: string;
  title: string;
  body: string;
  url: string;
  createdAt: number;
  unread: boolean;
  /** RF-17. */
  state: "undelivered" | "expired" | null;
};

export const toAvisoView = (i: InboxItem): AvisoView => ({
  id: i.id,
  title: i.title,
  body: i.body,
  url: i.url,
  createdAt: i.createdAt.getTime(),
  unread: i.unread,
  state: i.state,
});
