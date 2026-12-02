-- Spec 005: turnos que carga Colo, enlace secreto del turno y vinculación de clientes (plan §1).
-- Los clientes manuales no tienen rol propio: son `guest` con `registered_by = 'barber'`.

-- RF-5: de dónde salió el turno (la 011 lo usa en las estadísticas).
create type app.appointment_origin as enum ('customer', 'barber');

-- RF-5, RF-9, RF-14, RNF-1 (plan §2): el token del enlace es HMAC(secreto, turno + nonce). La base guarda el
-- nonce (sin el secreto no sirve) y el hash del token con pepper; nunca el token. Sin enlace: los dos null
-- (cliente con cuenta, turno cancelado o cliente vinculado).
alter table app.appointments
  add column origin app.appointment_origin not null default 'customer',
  add column link_nonce bytea,
  add column link_token_hash bytea,
  add constraint appointments_link_pair check ((link_nonce is null) = (link_token_hash is null)),
  add constraint appointments_link_sizes check (
    link_nonce is null or (octet_length(link_nonce) = 16 and octet_length(link_token_hash) = 32)
  );
create unique index appointments_link_token_hash_key on app.appointments (link_token_hash) where link_token_hash is not null;

-- RF-18 a RF-22b: cada vinculación, con los turnos que movió (para devolverlos al desvincular) y el aviso a
-- Colo cuando la hizo el sistema (RF-18).
create type app.link_actor as enum ('system', 'barber');
create table app.customer_links (
  id bigint generated always as identity primary key,
  manual_customer_id uuid not null references app.customers (id),
  target_customer_id uuid not null references app.customers (id),
  linked_at timestamptz not null,
  linked_by app.link_actor not null,
  linked_by_user_id uuid references auth.users (id) on delete set null,
  moved_appointment_ids uuid[] not null default '{}',
  unlinked_at timestamptz,
  unlinked_by_user_id uuid references auth.users (id) on delete set null,
  seen_by_barber_at timestamptz,
  constraint customer_links_not_self check (manual_customer_id <> target_customer_id),
  -- En un check, `null` pasa: se exige explícito.
  constraint customer_links_barber_user check (linked_by <> 'barber' or linked_by_user_id is not null)
);
-- I-11: un cliente manual tiene a lo sumo una vinculación abierta.
create unique index customer_links_one_open on app.customer_links (manual_customer_id) where unlinked_at is null;
create index customer_links_target_idx on app.customer_links (target_customer_id);
create index customer_links_linked_by_user_idx on app.customer_links (linked_by_user_id);
create index customer_links_unlinked_by_user_idx on app.customer_links (unlinked_by_user_id);
-- Avisos sin ver para Colo (RF-18).
create index customer_links_unseen_idx on app.customer_links (linked_at desc)
  where linked_by = 'system' and unlinked_at is null and seen_by_barber_at is null;
comment on table app.customer_links is 'Vinculaciones de clientes sin cuenta con clientes de una cuenta (spec 005).';

-- RF-15: enlaces que no sirvieron, por conexión. Se guarda un hash de la IP, nunca la IP (como guest_attempts).
create table app.link_attempts (
  id bigint generated always as identity primary key,
  ip_hash text not null check (char_length(ip_hash) between 1 and 128),
  attempted_at timestamptz not null default now()
);
create index link_attempts_ip_time_idx on app.link_attempts (ip_hash, attempted_at);

alter table app.customer_links enable row level security;
alter table app.link_attempts enable row level security;
create policy app_server_all on app.customer_links for all to app_server using (true) with check (true);
create policy app_server_all on app.link_attempts for all to app_server using (true) with check (true);
-- Mínimo: las vinculaciones se cierran (unlinked_at), no se borran; los intentos solo se agregan.
grant select, insert, update on app.customer_links to app_server;
grant select, insert on app.link_attempts to app_server;

-- Los intentos solo sirven 10 minutos: se borran a diario los de más de un día.
select cron.schedule(
  'enlaces-intentos-viejos',
  '41 6 * * *', -- 03:41 de Buenos Aires
  $$ delete from app.link_attempts where attempted_at < now() - interval '1 day'; $$
);
