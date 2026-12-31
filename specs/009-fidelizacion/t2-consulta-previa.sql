-- Spec 009, T2 (riesgo R-12): verificación previa al despliegue. SOLO LECTURA.
--
-- La migración 20261230100000_loyalty.sql rellena los turnos Asistió anteriores con descuento 0 y los cuenta como visitas
-- según el rol ACTUAL del cliente. Esta consulta dice cuántos hay y cuántos podrían contar de más. La corre una persona con
-- acceso de lectura a producción (por ejemplo, en el editor SQL de Supabase); nada acá escribe.
--
--   total                        turnos Asistió hoy.
--   de_invitados                 los que hoy son de un invitado (role = 'guest').
--   de_invitados_que_no_sumaran  los de un invitado que se registró solo: la migración los deja con "no cuenta" (RF-8, S-7).
--   de_prueba                    los de clientes de prueba (is_demo): no son datos reales.
--   con_turno_movido             los que una vinculación (005) pasó de un invitado a su titular: la migración los cuenta con
--                                el rol del titular, aunque el invitado no acumulaba. ESTE es el riesgo R-12.
--   con_precio_final_distinto    final <> base: la 008 siempre guardó final = base, así que debería dar 0; si da más, avisar
--                                antes de mergear (el relleno daría un descuento distinto de 0).
--
-- Qué hacer con la respuesta: total = 0 o todo de prueba -> nada, se mergea. con_turno_movido > 0 o
-- con_precio_final_distinto > 0 -> NO mergear; avisar con los números, hay que decidir cómo contarlos.
select
  count(*) as total,
  count(*) filter (where c.role = 'guest') as de_invitados,
  count(*) filter (where c.role = 'guest' and c.registered_by = 'self') as de_invitados_que_no_sumaran,
  count(*) filter (where c.is_demo) as de_prueba,
  count(*) filter (
    where exists (
      select 1 from app.customer_links l
      where a.id = any (l.moved_appointment_ids) and l.target_customer_id = a.customer_id
    )
  ) as con_turno_movido,
  count(*) filter (where a.final_price_cents <> a.price_cents) as con_precio_final_distinto
from app.appointments a
join app.customers c on c.id = a.customer_id
where a.status = 'attended';
