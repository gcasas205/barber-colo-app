"use client";

import { CalendarPlus, ChevronLeft, ChevronRight, ClipboardCheck, Sparkles, TriangleAlert } from "lucide-react";
import type { AgendaTab } from "@/modules/appointments";
import { useCallback, useEffect, useRef, useState } from "react";
import { addDays, formatDayLong, formatDayShort, type LocalDate } from "@/shared/kernel";
import { BrandLoader } from "@/ui/brand/BrandLoader";
import { Button } from "@/ui/Button";
import { cx } from "@/ui/cx";
import { attempt } from "../_sesion/attempt";
import { GuardedAlert } from "../_sesion/GuardedAlert";
import { readFailure, type GuardedError } from "../_sesion/useGuardedAction";
import { AgendaDay, type AgendaBlock, type AgendaTurno } from "./AgendaDay";
import { loadAgendaDayAction, markAgendaSeenAction } from "./agenda-actions";
import { AgendaServices } from "./AttendanceActions";
import { LoadTurno, type LoadService } from "./LoadTurno";

export type AgendaData = {
  day: LocalDate;
  turnos: AgendaTurno[];
  blocks: AgendaBlock[];
  /** Spec 008: números de cada pestaña (RF-22), el turno de "Ahora" (RF-25) y días anteriores sin marcar (RF-26). */
  counts: Record<AgendaTab, number>;
  current: string | null;
  unmarkedDays: { date: LocalDate; count: number }[];
  newElsewhere: { date: LocalDate; count: number }[];
  /** Spec 007, RF-29. */
  tickStale: boolean;
};

const ARROW =
  "grid min-h-[52px] min-w-[52px] place-items-center rounded-[var(--radius-control)] bg-chapa shadow-[inset_0_0_0_2px_var(--borde-control)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste active:scale-[0.97]";
/** Una agenda armada hace menos que esto no se vuelve a pedir al mostrarse. */
const FRESH_MS = 5_000;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Aviso informativo de la agenda (turnos nuevos o sin marcar en otros días): esmalte, no ámbar (el ámbar es de los estados). */
const NOTICE = "flex flex-col gap-1 rounded-[var(--radius-chapa)] bg-esmalte-100 px-4 py-3 text-tinta shadow-[inset_0_0_0_2px_var(--esmalte-200)]";
const NOTICE_LINK = "inline-flex min-h-[52px] items-center font-bold underline decoration-2 underline-offset-4";

/**
 * Agenda de Colo (spec 004, RF-21 a RF-26). Cambiar de día no recarga la pantalla: el día anterior y el
 * siguiente se precargan de fondo, así las flechas responden al instante. El día en pantalla se marca
 * como visto (RF-23); precargar no lo marca.
 */
export function AgendaScreen({
  initial,
  today,
  renderedAt,
  services,
  releaseId = null,
  rejectId = null,
}: {
  initial: AgendaData;
  today: LocalDate;
  renderedAt: number;
  /** Spec 005: lo que Colo puede cargar a mano. */
  services: LoadService[];
  /** Spec 007, RF-33: "Liberar" desde la notificación abre la confirmación de ese turno (nunca libera sola). */
  releaseId?: string | null;
  /** Spec 008, RF-32: "Rechazar" desde la notificación abre el rechazo de esa reserva (nunca rechaza sola). */
  rejectId?: string | null;
}) {
  const cache = useRef(new Map<LocalDate, AgendaData>([[initial.day, initial]]));
  const loading = useRef(new Map<LocalDate, Promise<AgendaData | null>>());
  const [data, setData] = useState(initial);
  const [pendingDay, setPendingDay] = useState<LocalDate | null>(null);
  const [loadingTurno, setLoadingTurno] = useState(false);
  // Se cortó la red al traer un día: se avisa (con "Probar de nuevo") y se queda en el día que estaba, nunca el loader eterno.
  const [loadFailure, setLoadFailure] = useState<{ error: GuardedError; retry: () => void } | null>(null);

  const load = useCallback((day: LocalDate, fresh = false) => {
    if (!fresh) {
      const cached = cache.current.get(day);
      if (cached) return Promise.resolve(cached);
      const inFlight = loading.current.get(day);
      if (inFlight) return inFlight;
    }
    const p = attempt(() => loadAgendaDayAction(day)).then((d) => {
      loading.current.delete(day);
      if (d) cache.current.set(day, d);
      return d;
    });
    loading.current.set(day, p);
    return p;
  }, []);

  const day = data.day;
  // Las pestañas vuelven a mostrar la agenda guardada al instante (Next conserva la pantalla y el router la
  // guarda `staleTimes.dynamic`): al volver a verla, el día se pide de nuevo de fondo y los demás se olvidan,
  // así un turno que entró mientras Colo estaba en otra pestaña aparece enseguida.
  const shownOnce = useRef(false);
  useEffect(() => {
    const again = shownOnce.current || Date.now() - renderedAt > FRESH_MS;
    shownOnce.current = true;
    if (!again) return;
    cache.current = new Map(cache.current.has(day) ? [[day, cache.current.get(day)!]] : []);
    void load(day, true).then((d) => d && setData((cur) => (cur.day === d.day ? d : cur)));
    // Solo al mostrarse: el cambio de día tiene su propio efecto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // El día en pantalla: queda visto, la dirección lo recuerda y se precargan los vecinos.
  useEffect(() => {
    void attempt(() => markAgendaSeenAction(day)); // si no llega, la próxima vez que lo vea se marca
    window.history.replaceState(null, "", day === today ? "/colo" : `/colo?dia=${day}`);
    // Dos días para cada lado: tocando la flecha seguido, el siguiente ya está.
    const id = window.setTimeout(() => {
      for (const n of [1, -1, 2, -2]) void load(addDays(day, n));
    }, 150);
    return () => window.clearTimeout(id);
  }, [day, today, load]);

  async function go(next: LocalDate) {
    setLoadFailure(null);
    const cached = cache.current.get(next);
    if (cached) return setData(cached);
    setPendingDay(next);
    const d = await load(next);
    setPendingDay((p) => (p === next ? null : p));
    if (d) setData(d);
    else setLoadFailure({ error: readFailure("No se pudo traer ese día"), retry: () => void go(next) });
  }

  /** Después de cancelar o mover: se vuelve a pedir el día (y el destino, si se movió a otro). */
  async function refresh(otherDay?: LocalDate) {
    if (otherDay && otherDay !== day) cache.current.delete(otherDay);
    setLoadFailure(null);
    const d = await load(day, true);
    if (d) setData(d);
    else setLoadFailure({ error: readFailure("No se pudo actualizar la agenda"), retry: () => void refresh(otherDay) });
  }

  /** Spec 005: cargó un turno; la agenda muestra ese día, pedido de nuevo. */
  function showLoaded(loaded: LocalDate) {
    cache.current.delete(loaded);
    if (loaded === day) void refresh();
    else void go(loaded);
  }

  /** Spec 005, RF-7: movió o canceló otro turno desde "Cargar turno": se olvida lo guardado. */
  function forgetAll() {
    cache.current = new Map();
    void refresh();
  }

  const shown = pendingDay ?? day;
  return (
    // Un solo grupo con 16 px entre piezas: dentro de `main` (28 px) la agenda perdía una pantalla entera en huecos.
    <div className="flex flex-col gap-4">
      {data.tickStale ? (
        // Pide una acción (el reloj se frenó): sigue en ámbar, el color de lo que espera.
        <p role="status" className="inline-flex items-start gap-2 rounded-[var(--radius-control)] bg-espera-fondo px-4 py-3 font-bold shadow-[inset_0_0_0_2px_var(--espera)]">
          <TriangleAlert aria-hidden size={20} strokeWidth={2.5} className="mt-0.5 shrink-0" /> Los avisos automáticos están detenidos.
        </p>
      ) : null}
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-3">
          <button type="button" className={ARROW} aria-label="Día anterior" onClick={() => go(addDays(shown, -1))}>
            <ChevronLeft aria-hidden size={24} strokeWidth={2.5} />
          </button>
          <div className="flex min-w-0 flex-1 flex-col items-center text-center" aria-live="polite">
            <h1 className="text-[24px] font-bold leading-tight">{shown === today ? "Hoy" : cap(formatDayLong(shown))}</h1>
            {shown === today ? <p className="text-tinta-suave">{cap(formatDayLong(shown))}</p> : null}
          </div>
          <button type="button" className={ARROW} aria-label="Día siguiente" onClick={() => go(addDays(shown, 1))}>
            <ChevronRight aria-hidden size={24} strokeWidth={2.5} />
          </button>
        </div>
        {shown !== today ? (
          <button type="button" onClick={() => go(today)} className={cx(NOTICE_LINK, "self-center")}>
            Volver a hoy
          </button>
        ) : null}
      </div>
      <GuardedAlert error={loadFailure?.error ?? null} onRetry={loadFailure?.retry} />
      {loadingTurno ? (
        <LoadTurno services={services} day={shown} today={today} onClose={() => setLoadingTurno(false)} onLoaded={showLoaded} onAgendaChanged={forgetAll} />
      ) : (
        <Button variant="esmalte" className="w-full" onClick={() => setLoadingTurno(true)}>
          <CalendarPlus aria-hidden size={20} strokeWidth={2.5} /> Cargar turno
        </Button>
      )}
      {data.newElsewhere.filter((n) => n.date !== shown).length > 0 ? (
        <section aria-labelledby="titulo-nuevos" className={NOTICE}>
          <h2 id="titulo-nuevos" className="inline-flex items-center gap-2 font-bold">
            <Sparkles aria-hidden size={18} strokeWidth={2.5} /> Turnos nuevos en otros días
          </h2>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {data.newElsewhere
              .filter((n) => n.date !== shown)
              .map((n) => (
                <li key={n.date}>
                  <button type="button" onClick={() => go(n.date)} className={NOTICE_LINK}>
                    {cap(formatDayShort(n.date))}: {n.count === 1 ? "1 turno" : `${n.count} turnos`}
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ) : null}
      {data.unmarkedDays.filter((n) => n.date !== shown).length > 0 ? (
        <section aria-labelledby="titulo-sin-marcar" className={NOTICE}>
          <h2 id="titulo-sin-marcar" className="inline-flex items-center gap-2 font-bold">
            <ClipboardCheck aria-hidden size={18} strokeWidth={2.5} /> Turnos sin marcar
          </h2>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {data.unmarkedDays
              .filter((n) => n.date !== shown)
              .map((n) => (
                <li key={n.date}>
                  <button type="button" onClick={() => go(n.date)} className={NOTICE_LINK}>
                    {cap(formatDayShort(n.date))}: {n.count === 1 ? "1 turno" : `${n.count} turnos`}
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ) : null}
      {pendingDay ? (
        <div className="grid place-items-center py-10">
          <BrandLoader label="Buscando turnos…" />
        </div>
      ) : (
        <AgendaServices value={services}>
          <AgendaDay
            key={day}
            day={day}
            turnos={data.turnos}
            counts={data.counts}
            current={data.current}
            blocks={data.blocks}
            onChanged={refresh}
            releaseId={releaseId}
            rejectId={rejectId}
          />
        </AgendaServices>
      )}
    </div>
  );
}
