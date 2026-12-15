/**
 * Borra los datos de prueba (spec 002, RF-25). Lo corre una persona antes de publicar la app real:
 *
 *   PURGE_DATABASE_URL="<conexión de postgres>" node --experimental-strip-types scripts/purge-demo.mts --yes
 *
 * Solo toca filas con is_demo = true (y lo que cuelga de ellas). Los usuarios de prueba de Supabase Auth
 * se borran después desde el panel (Authentication → Users).
 */
import { pathToFileURL } from "node:url";
import pg from "pg";

export type PurgeCounts = { customers: number; demoAccounts: number };

export async function purgeDemo(client: pg.Client): Promise<PurgeCounts> {
  await client.query("begin");
  try {
    // 1. Los clientes de prueba sueltan su teléfono, así un invitado real que se había unido a uno
    //    de ellos recupera el suyo sin chocar con el índice único.
    await client.query("update app.customers set phone_e164 = null where is_demo and role <> 'guest'");
    await client.query("update app.customers set linked_to = null where linked_to in (select id from app.customers where is_demo)");
    // Spec 005: un cliente real vinculado a uno de prueba recupera los turnos que se movieron (los que siguen
    // ahí; sin enlace: Colo lo reenvía si hace falta). Después, las vinculaciones de prueba se borran.
    await client.query(`update app.appointments a set customer_id = l.manual_customer_id
      from app.customer_links l
      where l.unlinked_at is null and a.id = any (l.moved_appointment_ids) and a.customer_id = l.target_customer_id
        and l.target_customer_id in (select id from app.customers where is_demo)
        and l.manual_customer_id in (select id from app.customers where not is_demo)`);
    await client.query(
      "delete from app.customer_links where manual_customer_id in (select id from app.customers where is_demo) or target_customer_id in (select id from app.customers where is_demo)",
    );
    // 2. Lo que cuelga de los clientes y cuentas de prueba.
    // Spec 006 (caso 21): avisos sobre clientes de prueba o para sus sesiones, y las suscripciones de esas sesiones
    // (Colo demo incluida). Van antes de borrar `demo_accounts` y `guest_devices`, que dicen cuáles son.
    const demoSessions = `select auth_user_id from app.demo_accounts
      union select auth_user_id from app.guest_devices where customer_id in (select id from app.customers where is_demo)`;
    await client.query(`delete from app.notifications
      where customer_id in (select id from app.customers where is_demo) or recipient_user_id in (${demoSessions})`);
    await client.query(`delete from app.push_subscriptions where auth_user_id in (${demoSessions})`);
    // Spec 008: los bloqueos de los clientes de prueba.
    await client.query("delete from app.customer_blocks where customer_id in (select id from app.customers where is_demo)");
    // Spec 004: los turnos de los clientes de prueba (y su historial) se van con ellos.
    await client.query("delete from app.appointments where customer_id in (select id from app.customers where is_demo)");
    await client.query("delete from app.agenda_views where auth_user_id in (select auth_user_id from app.demo_accounts)");
    await client.query("delete from app.phone_changes where customer_id in (select id from app.customers where is_demo)");
    await client.query("delete from app.guest_devices where customer_id in (select id from app.customers where is_demo)");
    await client.query("delete from app.user_activity where auth_user_id in (select auth_user_id from app.demo_accounts)");
    const demo = await client.query("delete from app.demo_accounts");
    const customers = await client.query("delete from app.customers where is_demo");
    await client.query("commit");
    return { customers: customers.rowCount ?? 0, demoAccounts: demo.rowCount ?? 0 };
  } catch (e) {
    await client.query("rollback");
    throw e;
  }
}

async function main() {
  const url = process.env.PURGE_DATABASE_URL;
  if (!url || !process.argv.includes("--yes")) {
    console.error("Uso: PURGE_DATABASE_URL=… node --experimental-strip-types scripts/purge-demo.mts --yes");
    process.exit(1);
  }
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const counts = await purgeDemo(client);
    console.log(`Listo: ${counts.customers} clientes de prueba y ${counts.demoAccounts} cuentas de prueba borrados.`);
    console.log("Falta borrar los 3 usuarios de prueba en Supabase → Authentication → Users.");
  } finally {
    await client.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) void main();
