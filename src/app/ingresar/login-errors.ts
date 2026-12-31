import { NO_CONNECTION } from "../_sesion/attempt";
import { errorText } from "../_sesion/messages";

/**
 * Código de estado del ingreso cuando se cortó la red al enviar (lo arma `guardedForm`, no un caso de uso).
 * Aparte de `NO_CONNECTION` de `messages.ts`: ese dice "mirá si quedó guardado", y entrar no guarda nada que mirar
 * (no hay sesión que revisar). Acá el consejo es el de siempre: revisar el internet y volver a tocar.
 */
export const OFFLINE = "OFFLINE";

/** El texto de un error del ingreso (invitado o cuenta de prueba). */
export const loginErrorText = (code: string | undefined): string | undefined => (code === OFFLINE ? NO_CONNECTION : errorText(code));
