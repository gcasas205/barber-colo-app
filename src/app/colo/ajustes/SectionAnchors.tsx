/** Las secciones de Ajustes, en el orden de la pantalla: cada una lleva el `id` de su `<section>`. */
export const SECTIONS = [
  ["horarios", "Horarios"],
  ["bloqueos", "Bloqueos"],
  ["servicios", "Servicios"],
  ["beneficios", "Beneficios"],
  ["reservas", "Reservas y contacto"],
  ["avisos", "Avisos"],
] as const;

/** Anclas a cada sección: enlaces de 52 px con borde de control (son controles, no divisores). */
export function SectionAnchors() {
  return (
    <nav aria-label="Secciones de Ajustes">
      <ul className="flex flex-wrap gap-2">
        {SECTIONS.map(([id, label]) => (
          <li key={id}>
            <a
              href={`#${id}`}
              className="inline-flex min-h-[52px] items-center rounded-full bg-chapa px-4 text-[15px] font-bold shadow-[inset_0_0_0_2px_var(--borde-control)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste"
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
