/**
 * Spec 009 (RF-8, S-7): quién acumula visitas para los beneficios. Acumula todo menos el invitado que se registró solo
 * (el que sacó un turno sin cuenta): sus visitas no cuentan nunca. El cliente que cargó Colo, el titular y las personas
 * a cargo sí acumulan.
 */
export function accumulatesVisits(c: { role: "holder" | "dependent" | "guest"; registeredBy: "self" | "barber" }): boolean {
  return !(c.role === "guest" && c.registeredBy === "self");
}
