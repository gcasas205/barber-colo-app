import { z } from "zod";
import { REJECTED, runNoticeAction } from "@/server/notice-actions";

const Body = z.object({ token: z.string().min(1).max(1000), endpoint: z.string().min(1).max(1000) });

/**
 * Acciones directas de la notificación (spec 006, RF-39, RF-40, plan §6). La llama el service worker con el token
 * firmado y el endpoint de su suscripción (no hay sesión garantizada con la app cerrada). Cualquier rechazo
 * responde lo mismo.
 */
export async function POST(request: Request): Promise<Response> {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  const out = parsed.success ? await runNoticeAction(parsed.data, new Date()) : REJECTED;
  return Response.json(out, { headers: { "Cache-Control": "no-store" } });
}
