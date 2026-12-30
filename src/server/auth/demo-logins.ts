import "server-only";
import { DEMO_ACCOUNTS, type DemoKind } from "@/modules/identity";

/**
 * Las cuentas de prueba (D-11, RF-22) desde el lado del servidor. Las contraseñas son las de `supabase/seed.sql` y
 * viven solo acá: el navegador manda una clave (`colo`, `cliente1`, `cliente2`) y el servidor arma el ingreso. Antes
 * estaban en un componente cliente y viajaban en el JavaScript de la página aunque la demo estuviera apagada (S-01).
 * Este archivo no puede importarse desde el cliente (`server-only`), y `tests/demo-bundle.test.ts` lo comprueba.
 */
const LOGINS = {
  colo: { kind: "barber", password: "colo1234" },
  cliente1: { kind: "client_1", password: "cliente1234" },
  cliente2: { kind: "client_2", password: "cliente1234" },
} as const satisfies Record<string, { kind: DemoKind; password: string }>;

export type DemoKey = keyof typeof LOGINS;
export const DEMO_KEYS = Object.keys(LOGINS) as DemoKey[];

const accountOf = (kind: DemoKind) => {
  const account = DEMO_ACCOUNTS.find((a) => a.kind === kind);
  if (!account) throw new Error(`Falta la cuenta de prueba ${kind}`);
  return account;
};

/** Correo y contraseña de una clave. Cualquier otra cosa (incluido lo que hereda un objeto, como `__proto__`) es `null`. */
export function demoLogin(key: unknown): { email: string; password: string } | null {
  if (typeof key !== "string" || !Object.hasOwn(LOGINS, key)) return null;
  const login = LOGINS[key as DemoKey];
  return { email: accountOf(login.kind).email, password: login.password };
}

/** Lo único que se le pasa a la pantalla para dibujar los botones: nunca la contraseña. */
export function demoOptions(): { key: DemoKey; role: string; email: string }[] {
  return DEMO_KEYS.map((key) => {
    const account = accountOf(LOGINS[key].kind);
    return { key, role: account.label, email: account.email };
  });
}
