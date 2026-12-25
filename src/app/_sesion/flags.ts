// Decisiones de Gonzalo sobre lo que se muestra (2026-12-25). Van en un `.ts` común, no en un archivo `"use client"`
// (un componente del servidor no puede leer datos de uno, MEMORY). Para mostrarlos de nuevo, poner `true`.

/**
 * La franja fija "Modo de prueba · Salir" de las sesiones de prueba (spec 002, RF-22b). Oculta: ya no se quiere ver.
 * Ojo: era la única señal en pantalla de que la sesión es de prueba, y la demo de Colo opera sobre la agenda real (D-15).
 */
export const SHOW_DEMO_BANNER: boolean = false;

/**
 * La invitación "Creá tu cuenta" de la página del turno (spec 005, RF-17). Oculta hasta que esté el ingreso con
 * Google: hoy llevaría al ingreso de las cuentas de prueba.
 */
export const SHOW_ACCOUNT_INVITE: boolean = false;
