-- Spec 007 (plan §2): recordatorio, pedido de confirmación, vencimiento, decisión de Colo y avisos de día fijo.
-- RF-1 a RF-5, RF-7, RF-13, RF-16 a RF-18, RF-21, RF-24 a RF-27, RF-29.

-- Momento de referencia (RN-29, D7-11) y marcas de idempotencia (RF-27: cada acción se aplica con
-- `update … where <marca> is null`).
alter table app.appointments
  add column slot_set_at timestamptz,
  add column reminder_sent_at timestamptz,
  add column confirmation_requested_at timestamptz,
  add column late_confirmed_at timestamptz;

-- Relleno: la última reprogramación o, si nunca se movió, la reserva.
update app.appointments a
set slot_set_at = coalesce(
  (select max(e.at) from app.appointment_events e where e.appointment_id = a.id and e.kind = 'rescheduled'),
  a.booked_at
);
alter table app.appointments alter column slot_set_at set not null, alter column slot_set_at set default now();

-- RF-1 (RNF-05): SinConfirmar ocupa el horario. La 008 la vuelve a crear sumando pending_approval.
alter table app.appointments drop constraint appointments_no_overlap;
alter table app.appointments add constraint appointments_no_overlap
  exclude using gist (period with &&) where (status in ('reserved', 'confirmed', 'unconfirmed'));
comment on table app.appointments is 'Turnos (specs 004 y 007). Activos: reserved, confirmed y unconfirmed.';

-- RF-27: candidatos del reloj sin recorrer la tabla.
create index appointments_due_idx on app.appointments (lower(period)) where status in ('reserved', 'confirmed');

-- Mantener y Liberar (y en la 008 marcar, aprobar y rechazar) no llevan motivo; el sistema no tiene usuario.
alter table app.appointment_events drop constraint appointment_events_barber_reason;
alter table app.appointment_events
  add constraint appointment_events_barber_reason
    check (actor <> 'barber' or kind not in ('cancelled', 'rescheduled') or reason is not null),
  add constraint appointment_events_system_no_user check (actor <> 'system' or actor_user_id is null);

-- RF-26 (D7-14, D7-20): horas del recordatorio del día anterior y del resumen diario, en minutos del día local.
alter table app.schedule_settings
  add column reminder_minute smallint not null default 1200
    constraint schedule_settings_reminder_minute check (reminder_minute between 0 and 1425 and reminder_minute % 15 = 0),
  add column daily_summary_minute smallint not null default 480
    constraint schedule_settings_daily_summary_minute
      check (daily_summary_minute between 0 and 1425 and daily_summary_minute % 15 = 0);

-- RF-26: auditoría de la sección Avisos de Ajustes.
alter table app.settings_changes drop constraint settings_changes_area_check;
alter table app.settings_changes add constraint settings_changes_area_check
  check (area in ('franjas', 'paso', 'bloqueos', 'servicios', 'reserva', 'contacto', 'avisos'));

-- RF-5, RF-24, RF-25, RF-27: los avisos de día fijo salen una sola vez por día aunque el reloj corra dos veces.
create table app.scheduled_runs (
  job text not null check (job in ('daily_summary', 'unreachable_tomorrow')),
  day date not null,
  ran_at timestamptz not null default now(),
  primary key (job, day)
);
comment on table app.scheduled_runs is 'Avisos de día fijo ya hechos (spec 007).';

-- RF-29: salud del reloj (una sola fila).
create table app.system_status (
  id smallint primary key default 1 check (id = 1),
  last_tick_at timestamptz
);
insert into app.system_status (id) values (1);
comment on table app.system_status is 'Última corrida del reloj de cada minuto (spec 007, RF-29).';

alter table app.scheduled_runs enable row level security;
alter table app.system_status enable row level security;
create policy app_server_all on app.scheduled_runs for all to app_server using (true) with check (true);
create policy app_server_all on app.system_status for all to app_server using (true) with check (true);
-- Mínimo, sin delete.
grant select, insert on app.scheduled_runs to app_server;
grant select, update on app.system_status to app_server;

-- Lo de más de 30 días ya no sirve (corre como dueño de la base).
select cron.schedule(
  'avisos-dia-fijo-viejos',
  '53 6 * * *', -- 03:53 de Buenos Aires
  $$ delete from app.scheduled_runs where day < current_date - 30; $$
);
