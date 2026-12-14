-- Spec 006: bandeja de avisos y suscripciones de push (plan §1). El reloj de cada minuto va aparte
-- (20261215100100_tick_cron.sql, T5).

-- DA-10: Colo recibe como rol (cualquier sesión de barbero), no como usuario.
create type app.notice_audience as enum ('customer', 'barber');

-- RF-6, RF-10 a RF-12, RF-20: una fila por navegador. `endpoint` único: si otra sesión se suscribe con el mismo
-- navegador, la suscripción pasa a la sesión nueva (on conflict (endpoint) do update).
create table app.push_subscriptions (
  id bigint generated always as identity primary key,
  auth_user_id uuid not null references auth.users (id) on delete cascade,
  audience app.notice_audience not null,
  endpoint text not null unique check (endpoint like 'https://%' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) between 1 and 200),
  auth_secret text not null check (char_length(auth_secret) between 1 and 100),
  created_at timestamptz not null default now(),
  last_success_at timestamptz,
  failure_count smallint not null default 0 check (failure_count >= 0)
);
create index push_subscriptions_user_idx on app.push_subscriptions (auth_user_id);
create index push_subscriptions_barber_idx on app.push_subscriptions (audience) where audience = 'barber';
comment on table app.push_subscriptions is 'Suscripciones de push, una por navegador (spec 006).';

-- RF-17, RF-19, RF-21: `skipped` = sin suscripciones al crearse; `failed` = agotó los reintentos.
create type app.push_status as enum ('pending', 'sent', 'failed', 'skipped', 'expired');

-- RF-13 a RF-24, RF-40: la bandeja es también la cola del push (outbox) y guarda el uso de la acción directa.
create table app.notifications (
  id bigint generated always as identity primary key,
  audience app.notice_audience not null,
  -- null si es para Colo (DA-10).
  recipient_user_id uuid references auth.users (id) on delete cascade,
  -- De quién habla el aviso (RF-44: se borra al anonimizar o quitar a esa persona).
  customer_id uuid references app.customers (id) on delete cascade,
  appointment_id uuid references app.appointments (id) on delete cascade,
  kind text not null check (kind ~ '^[a-z_]{3,40}$'),
  title text not null check (char_length(title) between 1 and 80),
  body text not null check (char_length(body) between 1 and 240),
  url text not null check (url like '/%' and url not like '//%' and char_length(url) <= 300),
  actions text[] not null default '{}' check (cardinality(actions) <= 2),
  dedupe_key text not null unique check (char_length(dedupe_key) between 1 and 200),
  urgent boolean not null default false,
  created_at timestamptz not null,
  expires_at timestamptz,
  push_status app.push_status not null,
  attempts smallint not null default 0 check (attempts between 0 and 5),
  next_attempt_at timestamptz,
  sent_at timestamptz,
  -- Solo un código (HTTP_429, NETWORK…): nunca el texto del servicio de push (RNF-3).
  last_error text check (char_length(last_error) <= 40),
  read_at timestamptz,
  action_used_at timestamptz,
  -- Un aviso de cliente siempre tiene destinatario; uno de Colo, nunca. En un check, null pasa: explícito.
  constraint notifications_audience_recipient check (
    (audience = 'barber' and recipient_user_id is null)
    or (audience = 'customer' and recipient_user_id is not null)
  ),
  -- Un pendiente siempre sabe cuándo intentar.
  constraint notifications_pending_has_time check (push_status <> 'pending' or next_attempt_at is not null)
);
-- Cola de envío (RF-24), bandeja (RF-14) y claves foráneas (advisors).
create index notifications_due_idx on app.notifications (next_attempt_at) where push_status = 'pending';
create index notifications_recipient_idx on app.notifications (recipient_user_id, created_at desc);
create index notifications_barber_idx on app.notifications (created_at desc) where audience = 'barber';
create index notifications_customer_idx on app.notifications (customer_id);
create index notifications_appointment_idx on app.notifications (appointment_id);
comment on table app.notifications is 'Bandeja de avisos y cola del push (spec 006).';

alter table app.push_subscriptions enable row level security;
alter table app.notifications enable row level security;
create policy app_server_all on app.push_subscriptions for all to app_server using (true) with check (true);
create policy app_server_all on app.notifications for all to app_server using (true) with check (true);
-- delete: suscripciones vencidas o al cerrar sesión (RF-11, RF-20) y avisos al anonimizar (RF-44).
grant select, insert, update, delete on app.push_subscriptions, app.notifications to app_server;

-- RF-45: los avisos se guardan 90 días.
select cron.schedule(
  'avisos-retencion',
  '41 7 * * *', -- 04:41 de Buenos Aires
  $$ delete from app.notifications where created_at < now() - interval '90 days'; $$
);
