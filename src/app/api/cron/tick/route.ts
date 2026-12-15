import { runTick } from "@/server/tick";
import { cronEnv } from "@/shared/config/env";
import { sameSecret } from "@/shared/security/cron-secret";

/** Sin CRON_SECRET (o inválido): "" y el reloj responde 401 a todo (plan §5). */
function expectedSecret(): string {
  try {
    return cronEnv().CRON_SECRET;
  } catch {
    return "";
  }
}

/**
 * Reloj de cada minuto (spec 006, RF-46, plan §6). Lo llama Supabase Cron con la cabecera `x-cron-secret`. Solo
 * `POST` (cualquier otro método: 405 de Next). Sin el secreto correcto: 401 sin cuerpo y sin procesar nada.
 */
export async function POST(request: Request): Promise<Response> {
  if (!sameSecret(request.headers.get("x-cron-secret"), expectedSecret())) {
    return new Response(null, { status: 401 });
  }
  return Response.json(await runTick(new Date()), { headers: { "Cache-Control": "no-store" } });
}
