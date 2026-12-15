-- Spec 007 (plan §2): valores nuevos de los enums. Van solos porque Postgres no deja usar un valor de enum en la
-- misma transacción que lo agrega (D7-22); los usa 20261216100100_confirmation.sql.

-- RF-16, RF-18: SinConfirmar (activo, ocupa el horario) y Liberado (final).
alter type app.appointment_status add value if not exists 'unconfirmed';
alter type app.appointment_status add value if not exists 'released';

-- RF-1 (RNF-13): cada paso del proceso de confirmación queda en el historial del turno.
alter type app.appointment_event_kind add value if not exists 'reminder_sent';
alter type app.appointment_event_kind add value if not exists 'confirmation_requested';
alter type app.appointment_event_kind add value if not exists 'confirmed';
alter type app.appointment_event_kind add value if not exists 'expired';
alter type app.appointment_event_kind add value if not exists 'late_confirmation';
alter type app.appointment_event_kind add value if not exists 'kept';
alter type app.appointment_event_kind add value if not exists 'released';

-- RF-1: el reloj (y en la 008 el rechazo automático) actúa como "sistema", sin usuario.
alter type app.actor_kind add value if not exists 'system';
