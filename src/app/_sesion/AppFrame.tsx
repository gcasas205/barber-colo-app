import Link from "next/link";
import type { ReactNode } from "react";
import { LogOut } from "lucide-react";
import { Badge } from "@/ui/brand/Badge";
import { cx } from "@/ui/cx";
import { BellSlot } from "../avisos/BellSlot";
import { ThemeControl } from "../_tema/ThemeControl";
import { SECTIONS, type Area, type SectionHref } from "./sections";
import { SectionNav } from "./SectionNav";
import { SignOutForm } from "./SignOutForm";

const WIDTH = { angosto: "max-w-xl", medio: "max-w-3xl", ancho: "max-w-6xl" } as const;

/**
 * Spec 004c: marco de las pantallas con sesión, como el prototipo (DESIGN.md, navegación y layout).
 * - Celular: chapa superior con la insignia y la sección, contenido y barra inferior de esmalte (RF-1, RF-4).
 * - Computadora (≥ 1024 px): riel lateral de esmalte con la marca y las secciones; el contenido usa el ancho (RF-2).
 */
export function AppFrame({
  area,
  current,
  banner,
  width = "medio",
  children,
}: {
  area: Area;
  /** Spec 006: "/avisos" no es una sección (se llega por "Ver todos los avisos", en la ventana de la campana). */
  current: SectionHref | "/avisos";
  banner?: ReactNode;
  width?: keyof typeof WIDTH;
  children: ReactNode;
}) {
  const section = current === "/avisos" ? null : current;
  const title = section ? (SECTIONS[area].find((s) => s.href === section)?.label ?? "") : "Avisos";
  const home = SECTIONS[area][0].href;
  return (
    <div className="flex min-h-dvh flex-col lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
      {/* Con riel, chapa y barra, el teclado cruza varios elementos antes de la pantalla: este enlace sale al enfocarlo (flotando sobre la chapa, sin mover nada). */}
      <a
        href="#contenido"
        className="foco-esmalte fixed left-3 top-3 z-50 flex min-h-[52px] -translate-y-[200%] items-center rounded-[var(--radius-control)] bg-chapa px-5 text-[17px] font-bold text-tinta shadow-[var(--shadow-chapa-control)] focus:translate-y-0"
      >
        Saltar al contenido
      </a>
      <aside className="sticky top-0 hidden h-dvh flex-col gap-8 bg-esmalte px-4 py-6 text-sobre-esmalte-suave shadow-[8px_0_24px_-18px_rgb(14_23_41/0.6)] lg:flex">
        <Link href={home} className="foco-esmalte flex items-center gap-3 rounded-[var(--radius-control)] px-2 text-sobre-esmalte">
          <Badge size={52} />
          <span className="flex flex-col leading-tight">
            <span className="letras-chapa text-[18px]">El Colo</span>
            <span className="text-[13px] font-bold text-sobre-esmalte-suave">Barbería y Peluquería</span>
          </span>
        </Link>
        <SectionNav area={area} current={section} variant="rail" />
        {/* Computadora: Salir al pie del riel (en el celular está en Ajustes o en Mi perfil). */}
        <SignOutForm className="mt-auto">
          <button
            type="submit"
            className="flex min-h-[52px] w-full items-center gap-3 rounded-[var(--radius-control)] px-3 text-[16px] font-bold transition-colors hover:bg-[rgb(243_245_244/0.08)] hover:text-sobre-esmalte foco-esmalte focus-visible:outline-offset-[-3px]"
          >
            <LogOut aria-hidden size={22} strokeWidth={2} /> Salir
          </button>
        </SignOutForm>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="sticky top-0 z-20">
          {banner}
          <header className="bg-esmalte text-sobre-esmalte shadow-[0_8px_18px_-12px_rgb(14_23_41/0.6)]">
            <div className={cx("mx-auto flex min-h-[64px] w-full items-center gap-3 px-4 lg:min-h-[72px] lg:px-8", WIDTH.ancho)}>
              {/* Se ve de 40 px y se toca con 52: la zona de toque es el ::before (40 + 2 × 6), sin agrandar la insignia. */}
              <Link href={home} aria-label="El Colo, inicio" className="foco-esmalte relative shrink-0 rounded-full before:absolute before:-inset-1.5 lg:hidden">
                <Badge size={40} />
              </Link>
              <p className="letras-chapa min-w-0 flex-1 truncate text-[17px] lg:text-[20px]">{title}</p>
              <BellSlot />
              <ThemeControl />
            </div>
          </header>
        </div>
        <main id="contenido" tabIndex={-1} className={cx("mx-auto flex w-full flex-1 flex-col gap-7 px-4 pb-12 pt-6 focus:outline-none lg:px-8 lg:pt-10", WIDTH[width])}>
          {children}
        </main>
        {/* Barra: 64 px de secciones más el área segura (`--alto-barra`, globals.css). Está en el flujo (sticky, no fija): el contenido no necesita reservarle lugar. */}
        <div className="sticky bottom-0 z-20 h-[var(--alto-barra)] bg-esmalte text-sobre-esmalte-suave shadow-[0_-8px_18px_-12px_rgb(14_23_41/0.5)] lg:hidden">
          <SectionNav area={area} current={section} variant="bar" />
        </div>
      </div>
    </div>
  );
}
