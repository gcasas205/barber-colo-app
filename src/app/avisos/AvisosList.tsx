"use client";

import { BellOff, CircleDot, Clock3, RotateCw } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { formatDayShort, formatMinute, localDateOf, minuteOfDayOf } from "@/shared/kernel";
import { Plate } from "@/ui/Plate";
import { markReadAction } from "./actions";
import type { AvisoView } from "./aviso-view";
import { NOTICES_CHANGED } from "./push-client";

const MIN = 60_000;

/** "recién", "hace 5 min", "hace 3 h" y, desde un día, el día y la hora en Buenos Aires ("dom 13 · 23:30"). */
export function timeAgo(createdAt: number, now: number): string {
  const ago = now - createdAt;
  if (ago < MIN) return "recién";
  if (ago < 60 * MIN) return `hace ${Math.floor(ago / MIN)} min`;
  if (ago < 24 * 60 * MIN) return `hace ${Math.floor(ago / (60 * MIN))} h`;
  const d = new Date(createdAt);
  return `${formatDayShort(localDateOf(d))} · ${formatMinute(minuteOfDayOf(d))}`;
}

/** "Sin leer", "No llegó al celular" (RF-17) o "Vencido": las marcas de un aviso, en palabras y con ícono. */
export function AvisoMarks({ aviso }: { aviso: AvisoView }) {
  if (!aviso.unread && aviso.state === null) return null;
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-[14px] font-bold">
      {aviso.unread ? (
        <span className="inline-flex items-center gap-1">
          <CircleDot aria-hidden size={14} strokeWidth={2.5} /> Sin leer
        </span>
      ) : null}
      {aviso.state === "undelivered" ? (
        <span className="inline-flex items-center gap-1 text-alerta">
          <BellOff aria-hidden size={14} strokeWidth={2.5} /> No llegó al celular
        </span>
      ) : null}
      {aviso.state === "expired" ? (
        <span className="inline-flex items-center gap-1 text-tinta-suave">
          <Clock3 aria-hidden size={14} strokeWidth={2.5} /> Vencido
        </span>
      ) : null}
    </p>
  );
}

/** RF-14, RF-15, RF-17: la bandeja. Al mostrarse marca como leídos los que se ven y avisa a la campana. */
export function AvisosList({ items, now }: { items: AvisoView[]; now: number }) {
  useEffect(() => {
    const unread = items.filter((i) => i.unread).map((i) => i.id);
    if (unread.length === 0) return;
    markReadAction(unread)
      .then(() => window.dispatchEvent(new Event(NOTICES_CHANGED)))
      .catch(() => undefined);
  }, [items]);

  if (items.length === 0) {
    return (
      <Plate className="p-5">
        <p className="text-[17px]">No tenés avisos.</p>
        <p className="text-tinta-suave">Acá vas a ver los cambios de tus turnos.</p>
      </Plate>
    );
  }
  return (
    <ul className="flex flex-col gap-3" aria-label="Avisos">
      {items.map((i) => (
        <li key={i.id}>
          <Link
            href={i.url}
            className="block rounded-[var(--radius-plate,16px)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste"
          >
            <Plate className="flex flex-col gap-1 p-4">
              <p className="flex flex-wrap items-center justify-between gap-x-3">
                <span className="inline-flex items-center gap-2 text-[17px] font-bold">
                  {/* Lo no leído: un punto (y la palabra «Sin leer» abajo). `bg-progreso` se lee también en oscuro. */}
                  {i.unread ? <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-progreso" /> : null}
                  {i.title}
                </span>
                <span className="text-[14px] text-tinta-suave">{timeAgo(i.createdAt, now)}</span>
              </p>
              <p>{i.body}</p>
              <AvisoMarks aviso={i} />
            </Plate>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Si la bandeja no se pudo leer. "Reintentar" vuelve a pedir la pantalla entera. */
export function AvisosError() {
  return (
    <Plate className="flex flex-col items-start gap-3 p-5" role="alert">
      <p className="font-bold">No pudimos cargar tus avisos.</p>
      <p className="text-tinta-suave">Puede ser la conexión. Probá de nuevo.</p>
      <a href="/avisos" className="inline-flex min-h-[52px] items-center gap-2 font-bold underline decoration-2 underline-offset-4">
        <RotateCw aria-hidden size={18} strokeWidth={2.5} /> Reintentar
      </a>
    </Plate>
  );
}
