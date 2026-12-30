/**
 * Borra los datos de prueba (spec 002, RF-25; hallazgos S-01 y S-02 de la auditoría). Lo corre una persona antes de
 * publicar la app real, contra producción:
 *
 *   PURGE_DATABASE_URL="<conexión de postgres>" npm run demo:purge                  → SIMULACRO: cuenta y muestra, no borra nada
 *   PURGE_DATABASE_URL="<conexión de postgres>" npm run demo:purge -- --confirmar   → borra de verdad
 *
 * Orden recomendado: 1) DEMO_ENABLED=false en Vercel (Production) y redeploy; 2) simulacro; 3) --confirmar;
 * 4) borrar los 3 usuarios de prueba en Supabase → Authentication → Users (eso no lo puede hacer este script: pide la
 * API de administración, no la base).
 *
 * Solo toca filas de las cuentas y los clientes de prueba (is_demo = true) y lo que cuelga de ellos. Corre con Node
 * (`--experimental-strip-types`): nada de alias `@/`, enumeraciones ni sintaxis que no sea solo de tipos.
 */
import { pathToFileURL } from "node:url";
import pg from "pg";

/** Lo mínimo que se le pide al cliente de Postgres (`pg.Client` lo cumple; los tests usan uno de mentira). */
export interface Queryable {
  query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

/** Los correos de las tres cuentas de prueba de Supabase Auth (los mismos de `DEMO_ACCOUNTS` y de supabase/seed.sql). */
export const DEMO_AUTH_EMAILS = ["colo@example.com", "cliente1@example.com", "cliente2@example.com"] as const;

export type PurgeStep = {
  /** Clave estable, para los tests y para el resultado. */
  id: string;
  table: string;
  action: "update" | "delete";
  /** Qué hace, en una frase para la persona que lo corre. */
  why: string;
  /** Lo que corre con --confirmar. */
  sql: string;
  /** Lo que corre el simulacro: cuenta las mismas filas, sin escribir. */
  countSql: string;
};

const DEMO_CUSTOMERS = "select id from app.customers where is_demo";
// Las sesiones de prueba: las cuentas (Colo demo incluido) y los invitados unidos a un cliente de prueba. Salen de
// `demo_accounts` y `guest_devices`, así que lo que las usa va ANTES de borrar esas dos tablas.
const DEMO_SESSIONS = `select auth_user_id from app.demo_accounts
      union select auth_user_id from app.guest_devices where customer_id in (${DEMO_CUSTOMERS})`;

const where = (condition: string | null) => (condition ? ` where ${condition}` : "");
const count = (table: string, condition: string | null) => `select count(*)::int as n from app.${table}${where(condition)}`;

const update = (id: string, table: string, set: string, condition: string, why: string): PurgeStep => ({
  id, table: `app.${table}`, action: "update", why, sql: `update app.${table} set ${set}${where(condition)}`, countSql: count(table, condition),
});
const remove = (id: string, table: string, condition: string | null, why: string): PurgeStep => ({
  id, table: `app.${table}`, action: "delete", why, sql: `delete from app.${table}${where(condition)}`, countSql: count(table, condition),
});

/**
 * Lo que se hace, en orden. El orden es el de las claves foráneas: primero se suelta lo que une a los clientes reales con
 * los de prueba, después lo que apunta a un cliente o a una cuenta de prueba, y al final las cuentas y los clientes.
 * `tests/purge-demo.test.ts` comprueba el orden y que ninguna tabla que dependa de clientes o usuarios quede afuera.
 */
export const PURGE_STEPS: readonly PurgeStep[] = [
  // 1. Un invitado real que se había unido a un cliente de prueba recupera su teléfono y su lugar, sin chocar con el índice único.
  update("customers_release_phone", "customers", "phone_e164 = null", "is_demo and role <> 'guest'", "Los clientes de prueba sueltan su teléfono (un invitado real unido a uno recupera el suyo)"),
  update("customers_unlink_real", "customers", "linked_to = null", `linked_to in (${DEMO_CUSTOMERS})`, "Los clientes unidos a uno de prueba se desvinculan"),
  // Spec 005: un cliente real vinculado a uno de prueba recupera los turnos que se movieron (los que siguen ahí; sin enlace:
  // Colo lo reenvía si hace falta). Después, las vinculaciones de prueba se borran.
  {
    id: "appointments_restore",
    table: "app.appointments",
    action: "update",
    why: "Los turnos movidos a un cliente de prueba vuelven al cliente real vinculado",
    sql: `update app.appointments a set customer_id = l.manual_customer_id
      from app.customer_links l
      where l.unlinked_at is null and a.id = any (l.moved_appointment_ids) and a.customer_id = l.target_customer_id
        and l.target_customer_id in (${DEMO_CUSTOMERS})
        and l.manual_customer_id in (select id from app.customers where not is_demo)`,
    countSql: `select count(distinct a.id)::int as n
      from app.appointments a join app.customer_links l on a.id = any (l.moved_appointment_ids) and a.customer_id = l.target_customer_id
      where l.unlinked_at is null
        and l.target_customer_id in (${DEMO_CUSTOMERS})
        and l.manual_customer_id in (select id from app.customers where not is_demo)`,
  },
  remove("customer_links", "customer_links", `manual_customer_id in (${DEMO_CUSTOMERS}) or target_customer_id in (${DEMO_CUSTOMERS})`, "Las vinculaciones con clientes de prueba"),
  // 2. Lo que cuelga de los clientes y las cuentas de prueba.
  // Spec 006 (caso 21) y S-02: avisos sobre clientes de prueba o para sus sesiones, y las suscripciones push de esas
  // sesiones, la de Colo demo incluida: si quedaran, ese celular seguiría recibiendo los avisos reales de la barbería.
  remove("notifications", "notifications", `customer_id in (${DEMO_CUSTOMERS}) or recipient_user_id in (${DEMO_SESSIONS})`, "Los avisos sobre clientes de prueba o para sus sesiones"),
  remove("push_subscriptions", "push_subscriptions", `auth_user_id in (${DEMO_SESSIONS})`, "Las suscripciones push de las sesiones de prueba (Colo demo incluido): sin esto siguen llegando avisos reales a esos celulares"),
  // Spec 008: los bloqueos de los clientes de prueba.
  remove("customer_blocks", "customer_blocks", `customer_id in (${DEMO_CUSTOMERS})`, "Los bloqueos de los clientes de prueba"),
  // Spec 004: los turnos de los clientes de prueba (y su historial, en cascada) se van con ellos.
  {
    ...remove("appointments", "appointments", `customer_id in (${DEMO_CUSTOMERS})`, "Los turnos de los clientes de prueba, con su historial"),
    // Los turnos que `appointments_restore` devuelve a un cliente real ya no son de uno de prueba cuando llega este paso.
    countSql: `select count(*)::int as n from app.appointments a
      where a.customer_id in (${DEMO_CUSTOMERS})
        and not exists (select 1 from app.customer_links l
          where l.unlinked_at is null and a.id = any (l.moved_appointment_ids) and a.customer_id = l.target_customer_id
            and l.manual_customer_id in (select id from app.customers where not is_demo))`,
  },
  remove("agenda_views", "agenda_views", "auth_user_id in (select auth_user_id from app.demo_accounts)", "Lo último que vio cada cuenta de prueba en la agenda"),
  remove("phone_changes", "phone_changes", `customer_id in (${DEMO_CUSTOMERS})`, "El registro de cambios de teléfono de los clientes de prueba"),
  remove("guest_devices", "guest_devices", `customer_id in (${DEMO_CUSTOMERS})`, "Los dispositivos invitados unidos a clientes de prueba"),
  remove("user_activity", "user_activity", "auth_user_id in (select auth_user_id from app.demo_accounts)", "La última actividad de las cuentas de prueba"),
  // 3. Al final, las cuentas y los clientes de prueba.
  remove("demo_accounts", "demo_accounts", null, "Las cuentas de prueba (Colo, Cliente 1 y Cliente 2)"),
  remove("customers", "customers", "is_demo", "Los clientes de prueba"),
];

export type PurgeLine = { id: string; table: string; action: "update" | "delete"; why: string; rows: number };
export type PurgeReport = { mode: "preview" | "purged"; lines: PurgeLine[] };

/**
 * Simulacro (`confirm: false`): una transacción de SOLO LECTURA que cuenta las filas de cada paso y se deshace. Los conteos
 * son los de hoy, antes de tocar nada; la corrida real puede dar algo distinto (por ejemplo, lo que se borra en cascada).
 * Con `confirm: true`: una sola transacción con todos los pasos, que se confirma al final o se deshace entera si uno falla.
 */
export async function runPurge(client: Queryable, opts: { confirm: boolean }): Promise<PurgeReport> {
  await client.query(opts.confirm ? "begin" : "begin read only");
  try {
    const lines: PurgeLine[] = [];
    for (const step of PURGE_STEPS) {
      const { id, table, action, why } = step;
      const rows = opts.confirm
        ? ((await client.query(step.sql)).rowCount ?? 0)
        : Number((await client.query(step.countSql)).rows[0]?.n ?? 0);
      lines.push({ id, table, action, why, rows });
    }
    await client.query(opts.confirm ? "commit" : "rollback");
    return { mode: opts.confirm ? "purged" : "preview", lines };
  } catch (e) {
    await client.query("rollback").catch(() => undefined);
    throw e;
  }
}

export type PurgeCounts = { customers: number; demoAccounts: number };

/** Borra de verdad (lo usan los tests de integración): devuelve cuántos clientes y cuentas de prueba se borraron. */
export async function purgeDemo(client: Queryable): Promise<PurgeCounts> {
  const { lines } = await runPurge(client, { confirm: true });
  const rows = (id: string) => lines.find((l) => l.id === id)?.rows ?? 0;
  return { customers: rows("customers"), demoAccounts: rows("demo_accounts") };
}

/**
 * Los usuarios de prueba que todavía existen en Supabase Auth, o `null` si no se pudieron consultar (por permisos o por
 * la conexión): en ese caso el paso manual se verifica a mano. Va fuera de la transacción: un error no la debe arruinar.
 */
export async function remainingAuthUsers(client: Queryable): Promise<string[] | null> {
  try {
    const { rows } = await client.query("select email from auth.users where email = any($1) order by email", [[...DEMO_AUTH_EMAILS]]);
    return rows.map((r) => String(r.email));
  } catch {
    return null;
  }
}

export function parseArgs(argv: string[]): { confirm: boolean } | { error: string } {
  const unknown = argv.find((a) => a !== "--confirmar");
  if (unknown !== undefined) return { error: `Opción desconocida: ${unknown}` };
  return { confirm: argv.includes("--confirmar") };
}

const USAGE = `Uso:
  PURGE_DATABASE_URL="<conexión de postgres>" npm run demo:purge                   simulacro: muestra qué borraría, no borra nada
  PURGE_DATABASE_URL="<conexión de postgres>" npm run demo:purge -- --confirmar    borra de verdad`;

const COMMAND = "npm run demo:purge -- --confirmar";

export function formatReport(report: PurgeReport, authUsers: string[] | null): string {
  const preview = report.mode === "preview";
  const total = report.lines.reduce((sum, l) => sum + l.rows, 0);
  const table = report.lines
    .map((l) => `  ${l.action.padEnd(6)} ${l.table.padEnd(28)} ${String(l.rows).padStart(5)}  ${l.why}`)
    .join("\n");
  const head = preview
    ? "SIMULACRO: no se borró nada ni se modificó nada.\nEsto es lo que haría con --confirmar (conteos de hoy, antes de tocar nada: la corrida real puede dar algo distinto):"
    : "LISTO: esto es lo que se borró o se actualizó (todo en una sola transacción):";
  const auth =
    authUsers === null
      ? "  No pude consultar Auth desde esta conexión: verificalo a mano en el panel."
      : authUsers.length === 0
        ? "  Ya no quedan usuarios de prueba en Auth."
        : `  Siguen en Auth: ${authUsers.join(", ")}.`;
  const next = preview ? `\nPara borrar de verdad:\n  ${COMMAND}\n` : "";
  return `${head}\n\n${table}\n\n  Total: ${total} filas.\n${next}
PASO MANUAL QUE FALTA (este script no puede hacerlo: borrar usuarios de Supabase Auth necesita la API de administración, no la base)
  1. Antes de todo: DEMO_ENABLED=false en Vercel (Production) y redeploy.
  2. Después de --confirmar: Supabase → Authentication → Users: borrar ${DEMO_AUTH_EMAILS.join(", ")}.
${auth}`;
}

export type MainDeps = {
  connect: (url: string) => Promise<Queryable & { end(): Promise<void> }>;
  log: (line: string) => void;
  error: (line: string) => void;
};

const reason = (e: unknown) => (e instanceof Error ? e.message : "error desconocido");

/** La línea de comandos. Devuelve el código de salida. Sin `--confirmar` nunca escribe. */
export async function main(argv: string[], env: Record<string, string | undefined>, deps: MainDeps): Promise<number> {
  const args = parseArgs(argv);
  if ("error" in args) {
    deps.error(`${args.error}\n${USAGE}`);
    return 1;
  }
  const url = env.PURGE_DATABASE_URL;
  if (!url) {
    deps.error(`Falta PURGE_DATABASE_URL.\n${USAGE}`);
    return 1;
  }
  let client: Awaited<ReturnType<MainDeps["connect"]>>;
  try {
    client = await deps.connect(url);
  } catch (e) {
    // Solo el mensaje: nada de la conexión ni de la pila.
    deps.error(`No me pude conectar a la base: ${reason(e)}. No se borró nada.`);
    return 1;
  }
  try {
    const report = await runPurge(client, args);
    deps.log(formatReport(report, await remainingAuthUsers(client)));
    return 0;
  } catch (e) {
    deps.error(`No se pudo terminar: ${reason(e)}. Se deshizo todo: no se borró nada.`);
    return 1;
  } finally {
    await client.end();
  }
}

async function connect(url: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2), process.env, { connect, log: console.log, error: console.error });
}
