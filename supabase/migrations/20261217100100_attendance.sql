-- Spec 008 (plan §2): asistencia, liquidación, reservas por aprobar y bloqueo de clientes.
-- RF-2, RF-3, RF-5, RF-6, RF-8, RF-10, RF-11, RF-15, RF-18, RF-19, RF-26, RNF-1.

-- RF-11 (RNF-1): un Por aprobar ocupa el horario.
alter table app.appointments drop constraint appointments_no_overlap;
alter table app.appointments add constraint appointments_no_overlap
  exclude using gist (period with &&) where (status in ('pending_approval', 'reserved', 'confirmed', 'unconfirmed'));
comment on table app.appointments is
  'Turnos (specs 004, 007 y 008). Activos: pending_approval, reserved, confirmed y unconfirmed.';

-- RF-2, RF-8 (I-6, RNF-08): liquidación si y solo si Asistió; hora de la primera marca si y solo si está marcado.
alter table app.appointments
  add column final_price_cents integer,
  add column marked_at timestamptz,
  add constraint appointments_settlement
    check ((status = 'attended') = (final_price_cents is not null)),
  add constraint appointments_final_price
    check (final_price_cents is null or (final_price_cents >= 0 and final_price_cents <= price_cents)),
  add constraint appointments_marked_at
    check ((status in ('attended', 'no_show')) = (marked_at is not null));

-- RF-3 (P-17): cambio de servicio al marcar Asistió; van los cuatro o ninguno.
alter table app.appointment_events
  add column from_service_id smallint references app.services (id) on delete restrict,
  add column to_service_id smallint references app.services (id) on delete restrict,
  add column from_price_cents integer,
  add column to_price_cents integer,
  add constraint appointment_events_service_change check (
    (from_service_id is null and to_service_id is null and from_price_cents is null and to_price_cents is null)
    or (from_service_id is not null and to_service_id is not null and from_price_cents is not null and to_price_cents is not null)
  );
create index appointment_events_from_service_idx on app.appointment_events (from_service_id) where from_service_id is not null;
create index appointment_events_to_service_idx on app.appointment_events (to_service_id) where to_service_id is not null;

-- RF-6: marcas de un cliente (faltas seguidas). RF-26: turnos sin marcar. RF-15: reservas por aprobar del reloj.
create index appointments_customer_marks_idx on app.appointments (customer_id, lower(period))
  where status in ('attended', 'no_show');
create index appointments_unmarked_idx on app.appointments (upper(period))
  where status in ('reserved', 'confirmed', 'unconfirmed');
create index appointments_pending_idx on app.appointments (lower(period)) where status = 'pending_approval';

-- RF-18, RF-19 (RN-17): bloqueo manual con su historia. Uno abierto por cliente.
create table app.customer_blocks (
  id bigint generated always as identity primary key,
  customer_id uuid not null references app.customers (id) on delete restrict,
  blocked_at timestamptz not null default now(),
  blocked_by_user_id uuid references auth.users (id) on delete set null,
  note text check (note is null or char_length(note) between 3 and 200),
  unblocked_at timestamptz,
  unblocked_by_user_id uuid references auth.users (id) on delete set null,
  constraint customer_blocks_order check (unblocked_at is null or unblocked_at >= blocked_at)
);
comment on table app.customer_blocks is 'Bloqueos de clientes por Colo (spec 008). La nota solo la ve Colo.';
create unique index customer_blocks_open_idx on app.customer_blocks (customer_id) where unblocked_at is null;
create index customer_blocks_customer_idx on app.customer_blocks (customer_id);
create index customer_blocks_blocked_by_idx on app.customer_blocks (blocked_by_user_id);
create index customer_blocks_unblocked_by_idx on app.customer_blocks (unblocked_by_user_id);

alter table app.customer_blocks enable row level security;
create policy app_server_all on app.customer_blocks for all to app_server using (true) with check (true);
-- Mínimo, sin delete (RF-31).
grant select, insert, update on app.customer_blocks to app_server;
