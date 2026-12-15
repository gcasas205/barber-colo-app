import { unreadCount } from "@/modules/notifications";
import { getActor } from "@/server/auth/actor";
import { notificationsDeps } from "@/server/notifications";
import { Bell } from "./Bell";

/** La campana con la cantidad del servidor (una consulta corta; la sesión ya está leída en este pedido). */
export async function BellSlot() {
  const now = new Date();
  const count = await unreadCount(notificationsDeps(), await getActor(), now).catch(() => 0);
  return <Bell initial={count} renderedAt={now.getTime()} />;
}
