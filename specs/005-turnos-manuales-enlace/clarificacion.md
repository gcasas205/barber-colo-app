# Clarificación — Spec 005: Turnos manuales, enlace secreto y vinculación

Revisión del borrador (2026-12-01) con las respuestas de Gonzalo. Las resoluciones ya están aplicadas en
`spec.md`.

## Preguntas

1. **Vencimiento del enlace.** RN-27 dice "cuando el turno termina". ¿Es la hora de fin del turno o el fin del día?
2. **Un turno futuro por cliente.** ¿Colo puede cargar a mano un segundo turno futuro para el mismo cliente?
3. **Turno manual para un cliente con cuenta.** ¿Se genera enlace, o el titular lo ve en su app?
4. **Vincular con dos turnos futuros.** El límite es por cliente y, antes de vincular, son dos clientes:
   el manual puede tener un turno (cargado por Colo) y la cuenta otro (reservado desde la app).
5. **Desvincular.** ¿Hace falta deshacer una vinculación equivocada en v1?
6. **Texto del mensaje de WhatsApp.** ¿Hay un texto que Colo ya use?
7. **Invitación a crear cuenta** en la página del enlace: ¿siempre, o solo después de cancelar o reprogramar?

## Resoluciones (2026-12-01)

1. El enlace deja de servir a la **hora de fin del turno** (inicio + duración del servicio), o antes si se
   cancela. Después muestra "Este enlace ya no es válido".
2. **Mismo límite** que la 004: un turno futuro activo por cliente, también cuando lo carga Colo. Si el
   cliente ya tiene uno, Colo lo ve y puede cambiarlo o cancelarlo, pero no cargar otro.
3. Si el cliente tiene cuenta (titular o persona a cargo), **no se genera enlace**: el turno aparece en la
   app del titular. "Enviar por WhatsApp" sigue disponible, con un mensaje sin enlace.
4. **Se permite vincular.** Si después de vincular el cliente queda con dos turnos futuros, ve los dos en
   su app y puede cancelar uno; hasta que quede con uno solo, no puede reservar otro. El enlace del turno
   manual deja de servir al vincular (el turno pasa a verse en la app).
5. **Sí, lo hace Colo.** El sistema guarda qué turnos tenía el cliente manual al vincular, para
   devolvérselos al desvincular.
6. **No hay texto previo.** El plan propone uno y Gonzalo lo revisa en la validación.
7. **Siempre**, abajo y discreta, sin obligar.

Dos reglas que surgieron al resolver 4 y 5, propuestas en la revisión y aprobadas por Gonzalo (2026-12-01):

- Al vincular, el enlace del turno manual deja de servir (el turno pasa a verse en la app).
- Al desvincular, los turnos futuros manuales reciben un enlace **nuevo**; el viejo no se reactiva.

## Cambio durante el plan (2026-12-01)

8. **Vincular al registrarse (RF-18).** El celular es único entre clientes activos no vinculados (I-10): si
   el sistema esperaba a que Colo aprobara, el cliente no podía guardar su número al crear la cuenta.
   **Decisión de Gonzalo:** se vinculan solos, igual que un invitado en la 002 (RF-12), y Colo ve un aviso
   con "Desvincular". Cambian RF-18 y el caso límite 7.

## Cambios durante la implementación (2026-12-02)

9. **Colo carga sin anticipación mínima ni ventana** (T4), como cuando mueve un turno (004, RF-25). Decisión de Gonzalo.
10. **RF-14 contra RF-16.** RF-14 daba "no válido" para cualquier turno cancelado; RF-16 pedía mostrar la
    cancelación de Colo. **Decisión de Gonzalo:** si Colo lo canceló, el enlace muestra el turno cancelado y el
    motivo hasta la hora de fin. Revela que el enlace era válido; el riesgo es bajo porque el token no se adivina.
11. **Dónde se desvincula** (T9). Un cliente vinculado deja de aparecer en la lista de Clientes, así que "Desvincular" va en
    la tarjeta de la cuenta a la que quedó unido (sección "Vinculados") y en el aviso de arriba. Decisión mía al implementar.
12. **RF-22 completo** (T9, hallazgo de la validación). "Ve los dos turnos y puede cancelar uno" exigía que la app mostrara
    más de un turno futuro por persona. Ahora los muestra todos; reservar otro sigue bloqueado mientras tenga alguno.
13. **Desvincular tras una vinculación automática** (RF-18). La cuenta tiene el celular del cliente por definición, así que
    la base (celular único) no deja volver a separarlos hasta que la cuenta cambie su celular. Se le explica a Colo.

## Cambios después de la validación (2026-12-25)

14. **"Crear mi cuenta" oculto** en la página del enlace hasta que esté Google (decisión de Gonzalo). RF-17 queda en pausa;
    el componente sigue y se vuelve a mostrar poniendo `SHOW_ACCOUNT_INVITE = true`.
15. **Franja "Modo de prueba" oculta** en todas las pantallas con sesión (decisión de Gonzalo). Deja sin efecto, por ahora,
    el RF-22b de la 002; se vuelve a mostrar con `SHOW_DEMO_BANNER = true` en `DemoBanner.tsx`. El texto de ayuda de los
    botones de prueba del formulario de ingreso se mantiene.
16. **Campanita de avisos en el encabezado** (pedido de Gonzalo, 2026-12-25; no es parte de la 005 pero se hizo acá). Abre una
    ventana flotante, sin ir a otra pantalla. Cliente: lo último que Colo hizo con sus turnos (cancelar o mover), con
    "Entendido". Colo: las cuentas que se vincularon solas y los turnos nuevos de cada día, con "Ver". No es un modal. Las
    pantallas que ya mostraban esos avisos (Inicio, Clientes, la agenda) los siguen mostrando. Lo demás que pueda llegar a
    avisar (confirmaciones, recordatorios, faltas) llega con las specs 006 a 008.
17. **Vinculación automática pasa a necesitar la aprobación de Colo** (decisión de Gonzalo, 2026-12-25, a raíz de la revisión
    de seguridad: el celular no se verifica y cualquiera con una cuenta podía quedarse con los turnos de otro cliente). La
    cuenta igual guarda su celular (queda unida al cliente), pero la vinculación es **pendiente**: los turnos no se mueven y el
    enlace sigue sirviendo. Colo **aprueba** (se mueve todo, como una vinculación a mano) o **rechaza** (a la cuenta se le saca el
    celular, si todavía es ese, y el cliente queda como estaba). Reemplaza al RF-18 del 2026-12-01 y a su aviso "Desvincular": en
    el aviso de una pendiente ya no hay "Desvincular" (casi nunca funcionaba: la cuenta tenía el mismo celular); se rechaza.
    Vale también para los invitados que reservaron solos y se registran. Migración `20261225100000_link_approval.sql`.
18. **A un cliente ya vinculado no se le cargan turnos nuevos** (hallazgo de la revisión): se rechaza como "cliente no encontrado".
19. **Desvincular una vinculación ya aprobada por el sistema** sigue dando "primero la cuenta tiene que cambiar su celular" mientras
    la cuenta use ese celular (RF-22b): el celular es único.
