-- Spec 008 (plan §2): valores nuevos de los enums. Van solos porque Postgres no deja usar un valor de enum en la
-- misma transacción que lo agrega; los usa 20261217100100_attendance.sql. Los de la 007 no se repiten.

-- RN-16, P-04: reserva Por aprobar (activa, ocupa el horario) y Rechazado (final).
alter type app.appointment_status add value if not exists 'pending_approval';
alter type app.appointment_status add value if not exists 'rejected';
-- RN-12: Asistió y Faltó (finales; se corrigen dentro de las 48 h, P-06).
alter type app.appointment_status add value if not exists 'attended';
alter type app.appointment_status add value if not exists 'no_show';

-- RF-10 (RNF-13): cada marca, corrección, aprobación y rechazo queda en el historial del turno.
alter type app.appointment_event_kind add value if not exists 'approved';
alter type app.appointment_event_kind add value if not exists 'rejected';
alter type app.appointment_event_kind add value if not exists 'attended';
alter type app.appointment_event_kind add value if not exists 'no_show';
alter type app.appointment_event_kind add value if not exists 'attendance_corrected';
