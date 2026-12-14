# Tareas — Spec 008: Asistencia, faltas seguidas, aprobación, bloqueo e historial

Estado: borrador (2026-12-14, pendiente de aprobación) · Plan: [`plan.md`](plan.md) · Rama: `spec/008-asistencia-faltas`

**Puerta antes de T2:** las specs 006 y 007 están en `main` y cumplen el contrato de `plan.md` §1 (estados
`unconfirmed` y `released`, reloj con pasos, `Notifier` dentro de la transacción). Si algo no coincide, se ajusta el
plan antes de seguir. T1 se puede hacer antes (es lógica pura).

- [ ] **T1. [agente] Lógica pura: conducta, asistencia, aprobación, pestañas y textos.** RF-1, RF-6, RF-8, RF-11, RF-15, RF-22, RF-25, RF-26, RNF-2
  - Hecho cuando: existen `src/modules/conduct/domain/conduct.ts` (+ `notices.ts`, `index.ts`) y
    `src/modules/appointments/domain/attendance.ts` con las firmas de `plan.md` §3; sus tests cubren los casos 1 a 7,
    15 y 18 con los bordes exactos (inicio, 48 h, 2 h, 1 h) y pasan en Buenos Aires, UTC y Tokio (`npm test`);
    mutator sin sobrevivientes en los dos archivos; `npm run check` en verde.
- [ ] **T2. [agente] Migraciones, tipos y lista única de estados activos.** RF-2, RF-5, RF-10, RF-11, RF-18, RNF-1
  - Hecho cuando: las dos migraciones de `plan.md` §2 corren con `npx supabase db reset`; `npm run db:types`
    actualizado; `npx supabase db advisors` sin avisos nuevos; tests de integración en verde para: exclusión con un Por
    aprobar, `check` de liquidación y `marked_at`, índice único del bloqueo abierto y grants sin `delete`;
    `ACTIVE_STATUSES` es la única lista de activos (búsqueda de `"reserved", "confirmed"` fuera de tests y del dominio
    sin resultados); `demo:purge` y `anonymize` contemplan `customer_blocks`.
- [ ] **T3. [agente] Marcar Asistió / No vino y corregir (casos de uso).** RF-1 a RF-10, RF-31
  - Hecho cuando: `appointments/application/attendance.ts` con `markAttended`, `markNoShow` y `correctAttendance`;
    puertos `settle` (devuelve el precio base) y `notify` cableados en `src/server/appointments.ts`; tests en memoria de
    los casos 9, 10, 16, 17, 19 y 20, avisos mandados (cuenta, invitado, persona a cargo → titular) y no mandados (sin
    cuenta); integración: dos marcas a la vez dejan una sola; `npm run check` en verde.
- [ ] **T4. [agente] Reservas con habilitación, aprobar, rechazar y vencimiento automático.** RF-11 a RF-17, RF-19, RF-21, RF-31
  - Hecho cuando: `book`, `rescheduleCore`, `cancelCore` y `bookByBarber` usan `eligibilityOf`; `approval.ts` con
    `approveBooking`, `rejectBooking` y `expirePendingApprovals` registrado como paso del reloj de la 007; tests en
    memoria de los casos 6, 7, 8, 11, 12 y 21; integración: dos corridas superpuestas del paso no rechazan ni avisan dos
    veces; `npm run check` en verde.
- [ ] **T5. [agente] Conducta: bloquear y desbloquear, y ficha del cliente (casos de uso).** RF-18 a RF-20, RF-27, RF-31
  - Hecho cuando: `conduct/application/blocks.ts`, `conduct/infrastructure/conduct-store.ts` y
    `src/server/customer-file.ts` (`getCustomerFile`); tests en memoria de los casos 12, 13 y 14 y de los conteos de la
    ficha (asistencias, faltas, cancelaciones y reprogramaciones tarde, faltas seguidas); integración del bloqueo con
    titular y persona a cargo; `tests/architecture.test.ts` en verde con el módulo nuevo.
- [ ] **T6. [agente] Agenda: pestañas con número, tarjetas, chips y aviso de días sin marcar (solo lectura).** RF-22, RF-23, RF-26, RF-28
  - Hecho cuando: `getDayAgenda` devuelve todos los turnos del día con su pestaña y números; `/colo` muestra las tres
    pestañas accesibles (`tablist`, flechas del teclado), tarjetas con chip (ícono + color + palabra) y enlace a la
    ficha, y el aviso "Turnos sin marcar"; tests de componentes (pestaña vacía, caso 22, caso 15); capturas a 360 px y
    1440 px, claro y oscuro.
- [ ] **T7. [agente] Agenda: "Ahora" y acciones (Asistió, No vino, otro servicio, corregir, aprobar, rechazar).** RF-1 a RF-5, RF-8, RF-12 a RF-14, RF-24, RF-25
  - Hecho cuando: acciones del servidor conectadas a T3 y T4; chapa "Ahora" con un solo botón rojo (Asistió); hoja de
    cambio de servicio con el aviso de choque y "Marcar igual"; "Corregir" solo dentro de las 48 h; sin "Eliminar";
    tests de componentes; marcar tarda menos de 1 s con 4G lento en local (RNF-4); capturas a 360 px.
- [ ] **T8. [agente] Ficha del cliente y pantallas del cliente (Por aprobar y bloqueado).** RF-11, RF-18 a RF-21, RF-27 a RF-30
  - Hecho cuando: `/colo/clientes/[id]` con cifras, habilitación, bloquear (nota opcional y turno futuro a la vista) y
    desbloquear, e historial; `/colo/clientes` enlaza a la ficha; aviso en "Cargar turno" (005); Inicio con el chip "Por
    aprobar" y sin "Reservar turno" para una persona bloqueada; Reservar con el aviso de aprobación y horarios desde
    ahora + 2 h, o el mensaje de bloqueo con WhatsApp; tests de componentes y capturas a 360 px.
- [ ] **T9. [agente] e2e local y validación RF por RF.** Criterios de finalización, RNF-4
  - Hecho cuando: `tests/e2e/asistencia.py` (turnos pasados cargados con SQL en el `setup`) y los e2e anteriores
    (`turnos.py`, `a_cargo.py`, `manuales.py`, `ajustes.py`) en verde en local; `specs/008-asistencia-faltas/validacion.md`
    con cada RF y su test o verificación; `MEMORY.md` actualizado.
- [ ] **T10. [persona] Despliegue y prueba en producción.** Criterios de finalización
  - Hecho cuando: Gonzalo aprueba el job de deploy en el entorno `production` de GitHub (corre las migraciones) y, como
    Colo (demo), carga un turno para el cliente de prueba 1 en el próximo horario libre, espera a que empiece, lo marca
    "No vino" (el cliente ve el aviso en su bandeja) y lo corrige a "Asistió"; bloquea y desbloquea al cliente de prueba
    2 y comprueba el mensaje al querer reservar. Evidencia: capturas de la agenda con pestañas, del aviso del cliente y
    de la ficha, y el cliente de prueba 1 termina con 0 faltas seguidas.
