"use client";

import { useEffect, useRef } from "react";
import type { DayCount } from "@/modules/schedule";
import { dayOfMonth, formatDayLong, weekdayShort, type LocalDate } from "@/shared/kernel";
import { cx } from "@/ui/cx";
import { SELECTED } from "@/ui/selected";
import { FOCUS, IDLE } from "./choice-styles";

/** Aire a cada lado del día elegido cuando la tira se corre hasta él. */
const EDGE = 8;

/**
 * La tira de días (RF-4, RF-5): empieza hoy (los días que ya pasaron y los de más allá de la ventana no se
 * muestran), cada día es un objetivo táctil de 72×76 px o más y se desplaza con la yema. No cuenta horarios
 * ("34 libres" eran pasos de 15 min, igual todos los días): solo avisa «Sin turnos» cuando de verdad no hay.
 */
export function DayStrip({ week, day, today, onDay }: { week: DayCount[]; day: LocalDate; today: LocalDate; onDay: (day: LocalDate) => void }) {
  const strip = useRef<HTMLUListElement>(null);
  const days = week.filter((d) => d.inWindow);
  const firstShown = days[0]?.date;

  // Si el día elegido queda fuera de lo que se ve (por ejemplo "Ver el lunes 30"), la tira se corre hasta él.
  // Se mueve la tira, no la página: al abrir, la pantalla no salta.
  useEffect(() => {
    const list = strip.current;
    const cell = list?.querySelector<HTMLElement>("[aria-pressed='true']");
    if (!list || !cell) return;
    const left = cell.offsetLeft;
    const right = left + cell.offsetWidth;
    if (left < list.scrollLeft + EDGE) list.scrollLeft = Math.max(0, left - EDGE);
    else if (right > list.scrollLeft + list.clientWidth - EDGE) list.scrollLeft = right - list.clientWidth + EDGE;
  }, [day, firstShown]);

  return (
    // Con `-m-2 p-2` el foco (anillo de 6 px) y la sombra de lo elegido no los recorta el desplazamiento.
    <ul ref={strip} className="relative -mx-2 flex gap-2 overflow-x-auto snap-x snap-proximity scroll-px-2 p-2 [scrollbar-width:thin]">
      {days.map((d) => {
        const selected = d.date === day;
        const none = d.count === 0;
        const status = `${d.date === today ? "hoy, " : ""}${none ? "sin turnos" : "hay horarios libres"}`;
        const body = (
          <>
            <span className="letras-chapa text-[13px]">{d.date === today ? "Hoy" : weekdayShort(d.date)}</span>
            <span className="cifra text-[22px] leading-none sm:text-[26px]">{dayOfMonth(d.date)}</span>
            {none ? <span className={cx("text-[13px] font-bold leading-tight", selected ? "text-sobre-esmalte-suave" : "text-tinta-suave")}>Sin turnos</span> : null}
          </>
        );
        const box = "flex min-h-[76px] w-full flex-col items-center justify-center gap-1.5 rounded-[var(--radius-chapa)] px-1 py-3 text-center";
        return (
          <li key={d.date} className="flex min-w-[72px] flex-1 snap-start">
            {!none || selected ? (
              <button
                type="button"
                onClick={() => onDay(d.date)}
                aria-pressed={selected}
                aria-label={`${formatDayLong(d.date)}, ${status}`}
                className={cx(box, selected ? SELECTED : IDLE, FOCUS)}
              >
                {body}
              </button>
            ) : (
              // RF-5: sin horarios no se puede elegir.
              <span role="img" aria-label={`${formatDayLong(d.date)}, ${status}`} className={cx(box, "text-tinta-suave shadow-[inset_0_0_0_2px_var(--linea)]")}>
                {body}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
