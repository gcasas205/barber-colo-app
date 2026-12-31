-- Spec 009 (plan §2): fidelización. Reglas de beneficio, liquidación en el turno y detalle por beneficio.
-- RF-1, RF-2, RF-10, RF-11, RF-14, RF-18, RF-20, RF-38, RF-39, RNF-1, RNF-3, RNF-8, RNF-9.
-- Sin valores de enum nuevos (los tipos de beneficio son `text` con `check`): no hace falta un archivo aparte.
-- Todos los checks piden `is not null` explícito: en un `check`, una comparación con null da desconocido y PASA.

-- RF-1, RF-2 (I-14, I-14b, I-15): las reglas que edita Colo. No se borran: se apagan (RF-3).
create table app.benefit_rules (
  id smallint generated always as identity primary key,
  kind text not null,
  n smallint,
  percent smallint not null,
  window_days smallint,
  deactivated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint benefit_rules_kind check (kind in ('nth_in_month', 'every_nth', 'birthday')),
  constraint benefit_rules_n check (n is null or n between 1 and 20),
  constraint benefit_rules_percent check (percent between 1 and 100),
  constraint benefit_rules_window_days check (window_days is null or window_days between 0 and 7),
  -- Cumpleaños: sin N y con ventana. "N.º corte del mes" y "cada N cortes": con N y sin ventana.
  constraint benefit_rules_shape check (
    (kind = 'birthday' and n is null and window_days is not null)
    or (kind in ('nth_in_month', 'every_nth') and n is not null and window_days is null)
  )
);
comment on table app.benefit_rules is 'Reglas de beneficio de Colo (spec 009). Se apagan, no se borran. La suma de activos <= 100 % la valida el caso de uso.';
-- Un solo beneficio activo por tipo y N (uno solo de cumpleaños): coalesce(n, 0) porque null no choca consigo mismo.
create unique index benefit_rules_active_idx on app.benefit_rules (kind, coalesce(n, 0)) where deactivated_at is null;

alter table app.benefit_rules enable row level security;
create policy app_server_all on app.benefit_rules for all to app_server using (true) with check (true);
-- Mínimo, sin delete.
grant select, insert, update on app.benefit_rules to app_server;

-- S-12: los tres beneficios iniciales, activos.
insert into app.benefit_rules (kind, n, percent, window_days)
values ('nth_in_month', 4, 10, null), ('every_nth', 10, 15, null), ('birthday', null, 15, 3);

-- RF-11, RF-14, RF-20: la liquidación se guarda en el turno.
alter table app.appointments
  add column discount_cents integer,
  add column counts_for_benefits boolean,
  add column birthday_year smallint;
comment on column app.appointments.discount_cents is 'Descuento total de la liquidación; solo en Asistió (spec 009).';
comment on column app.appointments.counts_for_benefits is 'Si la visita cuenta para los beneficios (servicio que suma y persona que acumula), congelado al marcar; solo en Asistió.';
comment on column app.appointments.birthday_year is 'Año del cumpleaños que recibió el descuento en este turno; uno por persona y año.';

-- RF-39 (S-17), riesgo R-12: relleno de los Asistió anteriores, ANTES de crear los checks.
-- La 008 siempre guardó final = base, así que el descuento queda en 0. La visita cuenta según el servicio y el rol ACTUAL
-- del cliente: un invitado ya vinculado cuyos turnos pasaron al titular contaría (T2 deja la consulta que lo cuenta antes del merge).
-- backfill:start
update app.appointments a
set discount_cents = a.price_cents - a.final_price_cents,
    counts_for_benefits = s.counts_for_benefits and not (c.role = 'guest' and c.registered_by = 'self')
from app.services s, app.customers c
where a.status = 'attended' and a.discount_cents is null and s.id = a.service_id and c.id = a.customer_id;
-- backfill:end

alter table app.appointments
  -- Descuento y "cuenta" van si y solo si es Asistió.
  add constraint appointments_settlement_detail check (
    ((status = 'attended') = (discount_cents is not null)) and ((status = 'attended') = (counts_for_benefits is not null))
  ),
  -- RF-18, RF-7: un descuento solo en una visita que cuenta.
  add constraint appointments_discount_counts check (
    discount_cents is null or discount_cents = 0 or counts_for_benefits is true
  ),
  -- RNF-3, RNF-08: final = base − descuento. Pide `final_price_cents is not null` explícito para no depender del check de la 008.
  add constraint appointments_discount_amount check (
    discount_cents is null
    or (discount_cents >= 0 and final_price_cents is not null and final_price_cents = price_cents - discount_cents)
  ),
  add constraint appointments_birthday_year check (
    birthday_year is null
    or (status = 'attended' and counts_for_benefits is true and birthday_year between 2020 and 2100)
  );

-- RNF-1: la base impide dar el cumpleaños dos veces en el mismo año. Pasar el turno a Faltó (birthday_year = null) lo libera (RF-20).
create unique index appointments_birthday_year_idx on app.appointments (customer_id, birthday_year) where birthday_year is not null;

-- RNF-8, RNF-9: detalle por beneficio, con una copia de los valores del momento (editar la regla no cambia lo guardado).
-- Que la suma de los montos sea discount_cents NO se puede expresar como check (una fila no suma otras filas): la prueba
-- la hace la integración de la liquidación y el invariante de `settle` (plan §2).
create table app.settlement_discounts (
  appointment_id uuid not null references app.appointments (id) on delete cascade,
  benefit_rule_id smallint not null references app.benefit_rules (id) on delete restrict,
  kind text not null,
  n smallint,
  percent smallint not null,
  amount_cents integer not null,
  primary key (appointment_id, benefit_rule_id),
  constraint settlement_discounts_kind check (kind in ('nth_in_month', 'every_nth', 'birthday')),
  constraint settlement_discounts_percent check (percent between 1 and 100),
  constraint settlement_discounts_amount check (amount_cents > 0),
  constraint settlement_discounts_n_by_kind check (
    (kind = 'birthday' and n is null) or (kind in ('nth_in_month', 'every_nth') and n is not null and n between 1 and 20)
  )
);
comment on table app.settlement_discounts is 'Descuentos de cada turno Asistió, con los valores del momento (spec 009). Sin datos personales.';
-- La clave foránea hacia la regla (db advisors) y la estadística por regla.
create index settlement_discounts_rule_idx on app.settlement_discounts (benefit_rule_id);

alter table app.settlement_discounts enable row level security;
create policy app_server_all on app.settlement_discounts for all to app_server using (true) with check (true);
-- Mínimo: el delete es para rehacer la liquidación al corregir una marca.
grant select, insert, delete on app.settlement_discounts to app_server;

-- RF-5: auditoría de la sección Beneficios de Ajustes.
alter table app.settings_changes drop constraint settings_changes_area_check;
alter table app.settings_changes add constraint settings_changes_area_check
  check (area in ('franjas', 'paso', 'bloqueos', 'servicios', 'reserva', 'contacto', 'avisos', 'beneficios'));

-- RF-35: el aviso de cumpleaños sale una sola vez por día.
alter table app.scheduled_runs drop constraint scheduled_runs_job_check;
alter table app.scheduled_runs add constraint scheduled_runs_job_check
  check (job in ('daily_summary', 'unreachable_tomorrow', 'birthday_week'));
