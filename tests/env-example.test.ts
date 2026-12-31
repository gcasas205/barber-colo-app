import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { authEnv } from "@/shared/config/env";

// Hallazgo B-02 (y S-01): `.env.example` es lo que se copia a `.env.local` y lo que mira quien carga las variables en
// Vercel. Tiene que nombrar todo lo que la app lee, no traer valores reales y dejar la demo cerrada por defecto.

const LINES = readFileSync(fileURLToPath(new URL("../.env.example", import.meta.url)), "utf8").split("\n");

/** Las asignaciones activas (`NOMBRE=valor`), sin las comentadas. */
const active = Object.fromEntries(
  LINES.filter((l) => /^[A-Z][A-Z0-9_]*=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);

/** Todo lo que menciona el archivo como variable, activa o comentada (`# NOMBRE=`). */
const documented = (name: string) => LINES.some((l) => new RegExp(`^#?\\s*${name}=`).test(l));

/** El bloque de comentarios que está justo encima de la variable. */
function commentsAbove(name: string): string {
  const at = LINES.findIndex((l) => new RegExp(`^#?\\s*${name}=`).test(l));
  const block: string[] = [];
  for (let i = at - 1; i >= 0 && LINES[i]!.startsWith("#") && !/^#\s*[A-Z][A-Z0-9_]*=/.test(LINES[i]!); i--) block.unshift(LINES[i]!);
  return block.join("\n");
}

describe(".env.example", () => {
  it("B-02: documenta IP_HASH_PEPPER: 32 caracteres o más, para qué sirve y cómo generarla", () => {
    expect(documented("IP_HASH_PEPPER")).toBe(true);
    const doc = commentsAbove("IP_HASH_PEPPER");
    expect(doc).toMatch(/32 caracteres o más/);
    expect(doc).toMatch(/producción/i);
    expect(doc).toMatch(/invitado/);
    expect(doc).toContain("randomBytes(32)");
  });

  it("S-01: DEMO_ENABLED sale en `false` y el comentario dice que en producción tiene que ser `false` o no estar", () => {
    expect(active.DEMO_ENABLED).toBe("false");
    const doc = commentsAbove("DEMO_ENABLED");
    expect(doc).toMatch(/producción/i);
    expect(doc).toMatch(/`false`/);
    expect(doc).toMatch(/ausente/);
  });

  it("no trae valores reales: todo lo que parece un secreto va vacío (o es un ejemplo con CAMBIAR)", () => {
    for (const [name, value] of Object.entries(active)) {
      if (/SECRET|PEPPER|PRIVATE_KEY|TOKEN|PASSWORD/.test(name)) expect(value, name).toBe("");
      if (name === "DATABASE_URL") expect(value).toContain("CAMBIAR");
    }
    // Ninguna clave con pinta de real (JWT de Supabase, claves de servicio, llaves privadas).
    expect(LINES.join("\n")).not.toMatch(/eyJhbGciOi|sb_secret_|-----BEGIN [A-Z ]*PRIVATE KEY-----[^.]/);
  });

  it("copiado tal cual a `.env.local` (con la URL y la clave de Supabase completadas) la app arranca con la demo apagada", () => {
    const env = { ...active, NEXT_PUBLIC_SUPABASE_URL: "https://ejemplo.supabase.co", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "k".repeat(32) };
    expect(authEnv(env).DEMO_ENABLED).toBe(false);
    // Una IP_HASH_PEPPER activa pero vacía tira abajo toda la app (min 32): en el ejemplo va comentada o con valor.
    expect(() => authEnv(env)).not.toThrow();
  });

  it("nombra todas las variables que lee la app en producción", () => {
    for (const name of [
      "DATABASE_URL",
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      "BARBER_EMAIL",
      "IP_HASH_PEPPER",
      "DEMO_ENABLED",
      "LINK_TOKEN_SECRET",
      "LINK_HASH_PEPPER",
      "VAPID_PUBLIC_KEY",
      "VAPID_PRIVATE_KEY",
      "VAPID_SUBJECT",
      "ACTION_TOKEN_SECRET",
      "CRON_SECRET",
    ]) {
      expect(documented(name), name).toBe(true);
    }
  });
});
