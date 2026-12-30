import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEMO_ACCOUNTS } from "@/modules/identity";
import {
  DEMO_AUTH_EMAILS,
  PURGE_STEPS,
  formatReport,
  main,
  parseArgs,
  purgeDemo,
  remainingAuthUsers,
  runPurge,
  type PurgeReport,
  type Queryable,
} from "../scripts/purge-demo.mts";

// Hallazgo S-02 (y S-01): `npm run demo:purge` se corre contra producción. Por defecto es un simulacro, borra todo lo
// que cuelga de las cuentas de prueba (las suscripciones push de "Colo demo" incluidas) en el orden de las claves
// foráneas, y avisa del paso manual que falta. Estos tests no usan la base: la parte que sí la usa está en
// tests/integration/*.test.ts (customers-use-cases, notifications, attendance-schema).

type Fake = Queryable & { log: string[]; ended: boolean; end(): Promise<void> };

/** Un cliente de mentira: anota cada sentencia y responde por paso (cuentas para el simulacro, filas para el borrado). */
function fake(opts: { counts?: Record<string, number>; rows?: Record<string, number>; failOn?: string; authEmails?: string[] | Error } = {}): Fake {
  const log: string[] = [];
  const f: Fake = {
    log,
    ended: false,
    async end() {
      f.ended = true;
    },
    async query(sql: string, values?: unknown[]) {
      log.push(sql);
      const step = PURGE_STEPS.find((s) => s.sql === sql || s.countSql === sql);
      if (step && opts.failOn === step.id) throw new Error(`falló ${step.id}`);
      if (step?.countSql === sql) return { rows: [{ n: opts.counts?.[step.id] ?? 0 }], rowCount: 1 };
      if (step) return { rows: [], rowCount: opts.rows?.[step.id] ?? 0 };
      if (/auth\.users/.test(sql)) {
        if (opts.authEmails instanceof Error) throw opts.authEmails;
        expect(values).toEqual([DEMO_AUTH_EMAILS]);
        return { rows: (opts.authEmails ?? []).map((email) => ({ email })), rowCount: 0 };
      }
      return { rows: [], rowCount: null }; // begin, commit, rollback
    },
  };
  return f;
}

const statements = (log: string[]) => log.filter((s) => !/^(begin|commit|rollback)/.test(s));
const idx = (id: string) => PURGE_STEPS.findIndex((s) => s.id === id);

describe("simulacro (el comportamiento por defecto)", () => {
  it("solo cuenta: abre una transacción de solo lectura, no escribe nada y la deshace", async () => {
    const c = fake({ counts: { customers: 4, demo_accounts: 3, push_subscriptions: 2 } });
    const report = await runPurge(c, { confirm: false });
    expect(c.log[0]).toBe("begin read only");
    expect(c.log.at(-1)).toBe("rollback");
    expect(c.log).not.toContain("commit");
    // Ninguna sentencia que escriba: lo que corre son solo los conteos, todos `select`.
    expect(statements(c.log)).toEqual(PURGE_STEPS.map((s) => s.countSql));
    expect(statements(c.log).every((s) => /^select\b/i.test(s))).toBe(true);
    expect(statements(c.log).some((s) => /\b(update|delete|insert|truncate|drop|alter)\b/i.test(s))).toBe(false);
    expect(report.mode).toBe("preview");
    expect(report.lines.find((l) => l.id === "push_subscriptions")?.rows).toBe(2);
    expect(report.lines.find((l) => l.id === "customers")?.rows).toBe(4);
  });

  it("si un conteo falla, deshace y avisa (no queda nada a medias)", async () => {
    const c = fake({ failOn: "notifications" });
    await expect(runPurge(c, { confirm: false })).rejects.toThrow("falló notifications");
    expect(c.log.at(-1)).toBe("rollback");
    expect(c.log).not.toContain("commit");
  });
});

describe("borrado (solo con confirmación explícita)", () => {
  it("corre cada paso en el orden del plan, en una transacción, y la confirma", async () => {
    const c = fake({ rows: { customers: 4, demo_accounts: 3 } });
    const report = await runPurge(c, { confirm: true });
    expect(c.log[0]).toBe("begin");
    expect(c.log.at(-1)).toBe("commit");
    expect(statements(c.log)).toEqual(PURGE_STEPS.map((s) => s.sql));
    expect(report.mode).toBe("purged");
    expect(report.lines.map((l) => l.id)).toEqual(PURGE_STEPS.map((s) => s.id));
  });

  it("si un paso falla, deshace todo y no confirma", async () => {
    const c = fake({ failOn: "demo_accounts" });
    await expect(runPurge(c, { confirm: true })).rejects.toThrow("falló demo_accounts");
    expect(c.log.at(-1)).toBe("rollback");
    expect(c.log).not.toContain("commit");
    expect(statements(c.log).at(-1)).toBe(PURGE_STEPS[idx("demo_accounts")]!.sql);
  });

  it("purgeDemo (lo que usan los tests de integración) conserva su resultado: clientes y cuentas borradas", async () => {
    const c = fake({ rows: { customers: 1, demo_accounts: 2, push_subscriptions: 5 } });
    expect(await purgeDemo(c)).toEqual({ customers: 1, demoAccounts: 2 });
    expect(c.log.at(-1)).toBe("commit");
  });
});

describe("qué se borra y en qué orden (claves foráneas)", () => {
  it("cada paso borra o actualiza, nada más, y su conteo es un select de lo mismo", () => {
    for (const s of PURGE_STEPS) {
      expect(s.sql, s.id).toMatch(s.action === "delete" ? /^delete from app\./ : /^update app\./);
      expect(s.countSql, s.id).toMatch(/^select count\((distinct [\w.]+)?\*?\)::int as n\b/);
      expect(s.table, s.id).toMatch(/^app\.\w+$/);
      expect(s.why.length, s.id).toBeGreaterThan(10);
    }
    expect(new Set(PURGE_STEPS.map((s) => s.id)).size).toBe(PURGE_STEPS.length);
  });

  it("todo lo que apunta a un cliente de prueba se va antes que el cliente, y lo que cuelga de una cuenta antes que la cuenta", () => {
    const before: [string, string][] = [
      ["customer_links", "customers"],
      ["notifications", "customers"],
      ["customer_blocks", "customers"],
      ["appointments", "customers"],
      ["phone_changes", "customers"],
      ["guest_devices", "customers"],
      ["demo_accounts", "customers"],
      // `demoSessions` lee demo_accounts y guest_devices: los avisos y las suscripciones se borran antes que ellos.
      ["notifications", "demo_accounts"],
      ["push_subscriptions", "demo_accounts"],
      ["notifications", "guest_devices"],
      ["push_subscriptions", "guest_devices"],
      ["agenda_views", "demo_accounts"],
      ["user_activity", "demo_accounts"],
      // Los clientes reales que se habían unido a uno de prueba recuperan su teléfono, su vínculo y sus turnos primero.
      ["customers_release_phone", "customers"],
      ["customers_unlink_real", "customers"],
      ["appointments_restore", "customer_links"],
      ["appointments_restore", "appointments"],
    ];
    for (const [first, second] of before) {
      expect(idx(first), `${first} antes que ${second}`).toBeGreaterThanOrEqual(0);
      expect(idx(second), `${second} existe`).toBeGreaterThanOrEqual(0);
      expect(idx(first), `${first} antes que ${second}`).toBeLessThan(idx(second));
    }
  });

  it("S-02: las suscripciones push de las sesiones de prueba, la de Colo demo incluida, se borran antes de sacar las cuentas", () => {
    const push = PURGE_STEPS[idx("push_subscriptions")]!;
    expect(push.action).toBe("delete");
    expect(push.table).toBe("app.push_subscriptions");
    // Las sesiones de prueba salen de demo_accounts SIN filtrar por tipo (el barbero demo incluido) y de los invitados unidos a un cliente de prueba.
    expect(push.sql).toContain("select auth_user_id from app.demo_accounts");
    expect(push.sql).not.toMatch(/kind\s*(<>|!=|=)/);
    expect(push.sql).toContain("app.guest_devices");
    expect(idx("push_subscriptions")).toBeLessThan(idx("demo_accounts"));
  });

  it("los correos de las cuentas de prueba son los mismos de la app (si cambian, este script se entera)", () => {
    expect([...DEMO_AUTH_EMAILS]).toEqual(DEMO_ACCOUNTS.map((d) => d.email));
  });
});

describe("cobertura del esquema (hallazgo S-02: no dejar nada colgando de las cuentas de prueba)", () => {
  const MIGRATIONS = path.join(fileURLToPath(new URL("..", import.meta.url)), "supabase/migrations");
  type Fk = { table: string; column: string; target: "app.customers" | "auth.users"; blocks: boolean };

  /** Las claves foráneas a clientes o a usuarios de Auth que declaran las migraciones, y si impiden borrar la fila de destino. */
  function foreignKeys(): Fk[] {
    const out: Fk[] = [];
    for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
      const sql = readFileSync(path.join(MIGRATIONS, file), "utf8").replace(/--[^\n]*/g, "");
      for (const stmt of sql.split(/;\s*\n/)) {
        const create = /create table (?:if not exists )?app\.(\w+)/i.exec(stmt);
        const alter = /alter table app\.(\w+)\s+add column/i.exec(stmt);
        const table = create?.[1] ?? alter?.[1];
        if (!table) continue;
        for (const line of stmt.split("\n")) {
          const ref = /^\s*(?:alter table app\.\w+\s+add column\s+)?(\w+)\s.*references\s+(app\.customers|auth\.users)\s*\(/i.exec(line);
          if (!ref) continue;
          out.push({
            table,
            column: ref[1]!,
            target: ref[2]!.toLowerCase() as Fk["target"],
            blocks: !/on delete\s+(cascade|set null)/i.test(line),
          });
        }
      }
    }
    return out;
  }

  it("mide algo: encuentra las claves foráneas conocidas", () => {
    const keys = foreignKeys().map((k) => `${k.table}.${k.column}`);
    expect(keys).toEqual(expect.arrayContaining(["appointments.customer_id", "customer_links.manual_customer_id", "guest_devices.customer_id", "customer_blocks.customer_id", "customers.account_user_id", "push_subscriptions.auth_user_id"]));
    expect(foreignKeys().length).toBeGreaterThan(15);
  });

  it("toda tabla con una clave foránea que impide borrar al cliente o al usuario tiene su paso en el plan", () => {
    const covered = new Set(PURGE_STEPS.map((s) => s.table.replace("app.", "")));
    const missing = foreignKeys()
      .filter((k) => k.blocks && !covered.has(k.table))
      .map((k) => `${k.table}.${k.column} → ${k.target}`);
    // Si falla: una tabla nueva cuelga de clientes o de usuarios y demo:purge no la limpia. Agregá su paso en scripts/purge-demo.mts.
    expect(missing).toEqual([]);
  });

  it("toda tabla que cuelga de un usuario o cliente con `on delete cascade` o `set null` se resuelve sola al borrar el usuario de Auth o está en el plan", () => {
    // Lo que queda fuera del plan se va (o se desvincula) cuando se borra el usuario de Auth, el paso manual: el historial
    // de turnos y los bloqueos de agenda pierden quién los hizo, y la auditoría de Ajustes del Colo demo se borra con él.
    const covered = new Set(PURGE_STEPS.map((s) => s.table.replace("app.", "")));
    const left = foreignKeys()
      .filter((k) => !k.blocks && !covered.has(k.table))
      .map((k) => `${k.table}.${k.column}`)
      .sort();
    expect(left).toEqual(["appointment_events.actor_user_id", "schedule_blocks.created_by", "settings_changes.changed_by"]);
  });
});

describe("opciones de la línea de comandos", () => {
  it("sin nada es el simulacro; --confirmar borra", () => {
    expect(parseArgs([])).toEqual({ confirm: false });
    expect(parseArgs(["--confirmar"])).toEqual({ confirm: true });
  });

  it("cualquier otra opción se rechaza (así `--yes`, de antes, no hace creer que se borró)", () => {
    for (const bad of [["--yes"], ["--confirmar", "--otra"], ["confirmar"], ["-y"], ["--confirmar=si"]]) {
      expect(parseArgs(bad)).toEqual({ error: expect.stringContaining(bad.find((a) => a !== "--confirmar")!) });
    }
  });
});

describe("el aviso del paso manual (borrar los usuarios de Supabase Auth)", () => {
  const report = (mode: PurgeReport["mode"]): PurgeReport => ({
    mode,
    lines: [
      { id: "push_subscriptions", table: "app.push_subscriptions", action: "delete", why: "Las suscripciones push de las sesiones de prueba", rows: 2 },
      { id: "customers", table: "app.customers", action: "delete", why: "Los clientes de prueba", rows: 4 },
    ],
  });

  it("el simulacro dice que no se borró nada, qué borraría, y cómo confirmar", () => {
    const text = formatReport(report("preview"), null);
    expect(text).toMatch(/SIMULACRO/);
    expect(text).toMatch(/no se (borró|modificó) nada/i);
    expect(text).toMatch(/app\.push_subscriptions\s+2/);
    expect(text).toMatch(/app\.customers\s+4/);
    expect(text).toContain("npm run demo:purge -- --confirmar");
  });

  it("después de borrar, dice cuántas filas se tocaron y no vuelve a ofrecer el comando", () => {
    const text = formatReport(report("purged"), null);
    expect(text).toMatch(/LISTO/);
    expect(text).not.toContain("npm run demo:purge -- --confirmar");
  });

  it("en los dos casos imprime clarísimo el paso manual, con los tres correos y el panel donde se borran", () => {
    for (const mode of ["preview", "purged"] as const) {
      const text = formatReport(report(mode), null);
      expect(text).toMatch(/PASO MANUAL/);
      expect(text).toContain("Supabase → Authentication → Users");
      for (const email of DEMO_AUTH_EMAILS) expect(text).toContain(email);
      expect(text).toMatch(/DEMO_ENABLED=false/);
    }
  });

  it("si puede mirar Auth, dice cuáles de esos usuarios siguen existiendo; si no, pide revisarlo a mano", () => {
    expect(formatReport(report("purged"), ["colo@example.com"])).toMatch(/Siguen en Auth: colo@example\.com/);
    expect(formatReport(report("purged"), [])).toMatch(/no quedan/i);
    expect(formatReport(report("purged"), null)).toMatch(/no pude consultar|verificalo/i);
  });

  it("remainingAuthUsers consulta solo los tres correos de prueba, y si no puede leer Auth devuelve null en vez de fallar", async () => {
    expect(await remainingAuthUsers(fake({ authEmails: ["cliente1@example.com"] }))).toEqual(["cliente1@example.com"]);
    expect(await remainingAuthUsers(fake({ authEmails: new Error("permission denied for schema auth") }))).toBeNull();
  });
});

describe("main (lo que corre `npm run demo:purge`)", () => {
  const URL = "postgresql://postgres:secreta@db.example.test:5432/postgres";
  async function run(argv: string[], env: Record<string, string | undefined>, client = fake({ counts: { customers: 4 } })) {
    const out: string[] = [];
    const err: string[] = [];
    const urls: string[] = [];
    const code = await main(argv, env, {
      connect: async (url) => (urls.push(url), client),
      log: (s) => out.push(s),
      error: (s) => err.push(s),
    });
    return { code, out: out.join("\n"), err: err.join("\n"), urls, client };
  }

  it("sin opciones hace el simulacro: no escribe, lo dice y termina bien", async () => {
    const r = await run([], { PURGE_DATABASE_URL: URL });
    expect(r.code).toBe(0);
    expect(r.client.log[0]).toBe("begin read only");
    expect(r.client.log).not.toContain("commit");
    expect(statements(r.client.log).filter((s) => !/^select\b/i.test(s))).toEqual([]);
    expect(r.out).toMatch(/SIMULACRO/);
    expect(r.out).toMatch(/PASO MANUAL/);
    expect(r.client.ended).toBe(true);
  });

  it("con --confirmar borra de verdad y confirma la transacción", async () => {
    const r = await run(["--confirmar"], { PURGE_DATABASE_URL: URL });
    expect(r.code).toBe(0);
    expect(r.client.log[0]).toBe("begin");
    expect(r.client.log).toContain("commit");
    expect(r.out).toMatch(/LISTO/);
    expect(r.client.ended).toBe(true);
  });

  it("sin la URL de la base, o con una opción desconocida, no se conecta a nada", async () => {
    for (const [argv, env] of [[[], {}], [["--confirmar"], {}], [["--yes"], { PURGE_DATABASE_URL: URL }]] as const) {
      const r = await run([...argv], env);
      expect(r.code).toBe(1);
      expect(r.urls).toEqual([]);
      expect(r.err).toMatch(/Uso/);
    }
  });

  it("si no se puede conectar, termina con error y no imprime la conexión", async () => {
    const err: string[] = [];
    const connect = async () => {
      throw new Error("getaddrinfo ENOTFOUND db.example.test");
    };
    const code = await main([], { PURGE_DATABASE_URL: URL }, { connect, log: () => {}, error: (s) => err.push(s) });
    expect(code).toBe(1);
    expect(err.join("\n")).toMatch(/no se borró nada/i);
    expect(err.join("\n")).not.toContain("secreta");
  });

  it("si algo falla, termina con error, deshace y nunca imprime la conexión", async () => {
    const r = await run(["--confirmar"], { PURGE_DATABASE_URL: URL }, fake({ failOn: "customers" }));
    expect(r.code).toBe(1);
    expect(r.client.log.at(-1)).toBe("rollback");
    expect(r.err).toMatch(/no se (borró|modificó) nada/i);
    expect(r.err + r.out).not.toContain("secreta");
    expect(r.client.ended).toBe(true);
  });
});
