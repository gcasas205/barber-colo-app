-- Spec 005 (decisión de Gonzalo, 2026-12-25): una vinculación automática (la cuenta que se registra con el celular
-- de un cliente que cargó Colo) queda PENDIENTE hasta que Colo la apruebe. Mientras tanto, sus turnos no se mueven
-- y el enlace del cliente sigue sirviendo. Las que hace Colo a mano nacen aprobadas.

alter table app.customer_links add column approved_at timestamptz;
-- Lo que ya existía quedó vinculado y en uso: pasa a aprobado.
update app.customer_links set approved_at = linked_at;
-- En un check, `null` pasa: se exige explícito (aprobada en el acto si la hizo Colo).
alter table app.customer_links
  add constraint customer_links_barber_is_approved check (linked_by <> 'barber' or approved_at is not null);

-- Pendientes de aprobar, para el aviso de Colo.
create index customer_links_pending_idx on app.customer_links (linked_at desc)
  where unlinked_at is null and approved_at is null;

-- "Visto" ya no se usa: el aviso se queda hasta que Colo decide, no hasta que lo mira.
drop index app.customer_links_unseen_idx;
alter table app.customer_links drop column seen_by_barber_at;
