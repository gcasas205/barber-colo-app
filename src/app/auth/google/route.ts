import { startGoogleSignIn } from "@/server/auth/google-start";
import { supabaseForRoute } from "@/server/auth/route-client";

/**
 * Spec 011, RF-2: "Entrar con Google". Es un enlace (GET) y no un formulario: así la CSP (`form-action 'self'`) no
 * estorba y anda sin JavaScript (plan DT-1). Lee los encabezados del pedido, así que Next la corre en cada pedido.
 */
export function GET(request: Request) {
  return startGoogleSignIn(request, { connect: supabaseForRoute });
}
