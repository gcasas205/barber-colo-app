import { describe, expect, it, vi } from "vitest";
import { authEnv, cronEnv, linkEnv, pushEnv, serverEnv } from "./env";

describe("serverEnv", () => {
  it("acepta una URL de Postgres", () => {
    expect(serverEnv({ DATABASE_URL: "postgresql://u:p@127.0.0.1:54332/postgres" }).DATABASE_URL).toMatch(/^postgresql/);
  });

  it("nombra las variables con problemas sin mostrar sus valores", () => {
    expect(() => serverEnv({ DATABASE_URL: "https://secreto@example.com" })).toThrow(/DATABASE_URL/);
    expect(() => serverEnv({ DATABASE_URL: "https://secreto@example.com" })).not.toThrow(/secreto/);
    expect(() => serverEnv({})).toThrow(/DATABASE_URL/);
  });

  it("rechaza un certificado que no es PEM", () => {
    expect(() => serverEnv({ DATABASE_URL: "postgres://u:p@h/db", DATABASE_CA_CERT: "abc" })).toThrow(/DATABASE_CA_CERT/);
  });
});

describe("serverEnv con process.env", () => {
  it("lee process.env una sola vez; otra fuente no usa ni pisa ese valor", async () => {
    vi.resetModules();
    const { serverEnv: fresh } = await import("./env");
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@127.0.0.1:54332/primera");
    try {
      expect(fresh().DATABASE_URL).toMatch(/primera$/);
      expect(fresh({ DATABASE_URL: "postgres://u:p@h/otra" }).DATABASE_URL).toMatch(/otra$/);
      vi.stubEnv("DATABASE_URL", "postgresql://u:p@127.0.0.1:54332/segunda");
      expect(fresh().DATABASE_URL).toMatch(/primera$/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("authEnv", () => {
  const base = { NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_0123456789" };

  it("la demo está apagada salvo que diga exactamente true", () => {
    expect(authEnv(base).DEMO_ENABLED).toBe(false);
    expect(authEnv({ ...base, DEMO_ENABLED: "true" }).DEMO_ENABLED).toBe(true);
    expect(() => authEnv({ ...base, DEMO_ENABLED: "si" })).toThrow(/DEMO_ENABLED/);
  });

  it("BARBER_EMAIL (spec 011): vacío o con espacios es 'sin configurar' y no tira abajo la app; mal escrito, sí falla", () => {
    expect(authEnv(base).BARBER_EMAIL).toBeUndefined();
    expect(authEnv({ ...base, BARBER_EMAIL: "" }).BARBER_EMAIL).toBeUndefined();
    expect(authEnv({ ...base, BARBER_EMAIL: "  " }).BARBER_EMAIL).toBeUndefined();
    expect(authEnv({ ...base, BARBER_EMAIL: " colo@gmail.com " }).BARBER_EMAIL).toBe("colo@gmail.com");
    expect(() => authEnv({ ...base, BARBER_EMAIL: "colo" })).toThrow(/BARBER_EMAIL/);
  });

  it("nombra las variables con problemas sin mostrar sus valores", () => {
    expect(() => authEnv({ ...base, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "corta" })).toThrow(/NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
    expect(() => authEnv({ ...base, IP_HASH_PEPPER: "pimienta-secreta" })).toThrow(/IP_HASH_PEPPER/);
    expect(() => authEnv({ ...base, IP_HASH_PEPPER: "pimienta-secreta" })).not.toThrow(/pimienta/);
  });
});

describe("linkEnv (spec 005, enlace del turno)", () => {
  const ok = { LINK_TOKEN_SECRET: "s".repeat(32), LINK_HASH_PEPPER: "p".repeat(32) };

  it("exige las dos variables, de 32 caracteres o más", () => {
    expect(linkEnv(ok)).toEqual({ LINK_TOKEN_SECRET: ok.LINK_TOKEN_SECRET, LINK_HASH_PEPPER: ok.LINK_HASH_PEPPER });
    expect(() => linkEnv({ LINK_HASH_PEPPER: ok.LINK_HASH_PEPPER })).toThrow(/LINK_TOKEN_SECRET/);
    expect(() => linkEnv({ ...ok, LINK_HASH_PEPPER: "corta" })).toThrow(/LINK_HASH_PEPPER/);
  });

  it("no acepta el mismo valor para las dos (si se filtra uno, no sirve para el otro)", () => {
    expect(() => linkEnv({ LINK_TOKEN_SECRET: ok.LINK_TOKEN_SECRET, LINK_HASH_PEPPER: ok.LINK_TOKEN_SECRET })).toThrow(/LINK_HASH_PEPPER/);
  });

  it("nunca muestra los valores en el error", () => {
    expect(() => linkEnv({ LINK_TOKEN_SECRET: "secreto-corto" })).not.toThrow(/secreto-corto/);
  });
});

describe("pushEnv (spec 006, avisos por push)", () => {
  const ok = {
    VAPID_PUBLIC_KEY: "B".repeat(87),
    VAPID_PRIVATE_KEY: "p".repeat(43),
    VAPID_SUBJECT: "mailto:colo@example.com",
    ACTION_TOKEN_SECRET: "a".repeat(32),
  };

  it("con las cuatro variables, el push está listo", () => {
    expect(pushEnv(ok)).toEqual(ok);
  });

  it("caso 18: sin ninguna variable, no hay push (null), y la app sigue andando", () => {
    expect(pushEnv({})).toBeNull();
  });

  it("acepta un sujeto https además de mailto", () => {
    expect(pushEnv({ ...ok, VAPID_SUBJECT: "https://barber-colo.vercel.app" })?.VAPID_SUBJECT).toMatch(/^https:/);
    expect(() => pushEnv({ ...ok, VAPID_SUBJECT: "colo@example.com" })).toThrow(/VAPID_SUBJECT/);
  });

  it("si está a medio cargar o algo es inválido, lo dice sin mostrar valores", () => {
    expect(() => pushEnv({ ...ok, VAPID_PRIVATE_KEY: undefined })).toThrow(/VAPID_PRIVATE_KEY/);
    expect(() => pushEnv({ ...ok, ACTION_TOKEN_SECRET: "secreto-corto" })).toThrow(/ACTION_TOKEN_SECRET/);
    expect(() => pushEnv({ ...ok, ACTION_TOKEN_SECRET: "secreto-corto" })).not.toThrow(/secreto-corto/);
    expect(() => pushEnv({ ...ok, VAPID_PUBLIC_KEY: "corta" })).toThrow(/VAPID_PUBLIC_KEY/);
  });
});

describe("cronEnv (spec 006, reloj de cada minuto)", () => {
  it("exige CRON_SECRET de 32 caracteres o más, aparte de las claves de push (DA-19)", () => {
    expect(cronEnv({ CRON_SECRET: "c".repeat(32) })).toEqual({ CRON_SECRET: "c".repeat(32) });
    expect(() => cronEnv({})).toThrow(/CRON_SECRET/);
    expect(() => cronEnv({ CRON_SECRET: "reloj-corto" })).toThrow(/CRON_SECRET/);
    expect(() => cronEnv({ CRON_SECRET: "reloj-corto" })).not.toThrow(/reloj-corto/);
  });
});
