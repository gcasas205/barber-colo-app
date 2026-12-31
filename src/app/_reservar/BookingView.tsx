import { ChevronLeft, ChevronRight, Megaphone } from "lucide-react";
import type { Service } from "@/modules/pricing";
import { weekNotices, type Availability, type BlockNotice, type DayNotice, type Start } from "@/modules/schedule";
import { daysBetween, formatDayLong, formatDayShort, formatDuration, formatMinute, formatPesos, type LocalDate } from "@/shared/kernel";
import { Plate } from "@/ui/Plate";
import { cx } from "@/ui/cx";
import { SELECTED } from "@/ui/selected";
import { FOCUS, IDLE } from "./choice-styles";
import { ContactLink } from "./ContactLink";
import { DayStrip } from "./DayStrip";

/** Lo que puede hacer el visitante. El estado vive en BookingClient (RF-15: la dirección no cambia). */
export type BookingActions = {
  onService: (serviceId: string) => void;
  onDay: (day: LocalDate) => void;
  onWeek: (weekOf: LocalDate) => void;
  /** Spec 004, RF-6: elegir un horario para reservar o reprogramar. Sin esto, los horarios solo se muestran. */
  onStart?: (start: Date) => void;
};

export type BookingViewProps = {
  services: Service[];
  service: Service;
  availability: Availability;
  today: LocalDate;
  actions: BookingActions;
  /** Bloqueos con aviso para los clientes (spec 003, RF-14). */
  notices?: BlockNotice[];
  /** Spec 004: el horario elegido (milisegundos), resaltado. */
  selectedStart?: number | null;
  /** Spec 004, RF-16: al reprogramar, el servicio no se cambia. */
  serviceLocked?: boolean;
};

/** Horarios libres (spec 001; desde la 004, en /turnos y con horarios para elegir). Presentación pura. */
export function BookingView({
  services,
  service,
  availability,
  today,
  actions,
  notices = [],
  selectedStart = null,
  serviceLocked = false,
}: BookingViewProps) {
  const a = availability;
  return (
    <>
      <section aria-labelledby="titulo-servicio" className="flex flex-col gap-3">
        <h2 id="titulo-servicio" className="text-[20px] font-bold">
          Servicio
        </h2>
        <ul className="grid gap-2 sm:grid-cols-3">
          {(serviceLocked ? [service] : services).map((s) => {
            const selected = s.id === service.id;
            return (
              <li key={s.id} className="flex">
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => actions.onService(s.id)}
                  className={cx(
                    "flex min-h-[64px] w-full items-center justify-between gap-3 rounded-[var(--radius-control)] px-4 py-3 text-left sm:flex-col sm:items-start",
                    selected ? SELECTED : IDLE,
                    FOCUS,
                  )}
                >
                  <span className="flex flex-col">
                    <span className="text-[18px] font-bold">{s.name}</span>
                    <span className={cx("text-[15px]", selected ? "text-sobre-esmalte-suave" : "text-tinta-suave")}>
                      {[s.description, formatDuration(s.durationMinutes)].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="cifra shrink-0 text-[19px]">{formatPesos(s.priceCents)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {a.noRoomInWindow ? (
        <Plate className="flex flex-col items-start gap-3 p-5" aria-live="polite">
          <h2 className="text-[20px] font-bold">
            No hay lugar para {service.name.toLowerCase()} en los próximos {daysBetween(a.window.first, a.window.last)} días
          </h2>
          <p className="text-tinta-suave">Escribile a Colo y vemos si se puede hacer un hueco.</p>
          {[...new Set(notices.map((n) => n.text))].map((text) => (
            <p key={text} className="inline-flex items-center gap-2 font-bold">
              <Megaphone aria-hidden size={20} strokeWidth={2.5} /> Aviso de Colo: {text}
            </p>
          ))}
          <ContactLink number={a.contactWhatsapp} />
        </Plate>
      ) : (
        <>
          <WeekPicker availability={a} today={today} actions={actions} />
          <WeekNotices items={weekNotices(a.week.map((d) => d.date), notices)} />
          <DaySlots availability={a} service={service} today={today} actions={actions} selectedStart={selectedStart} />
        </>
      )}
    </>
  );
}

function WeekPicker({ availability: a, today, actions }: { availability: Availability; today: LocalDate; actions: BookingActions }) {
  const arrow = cx("grid h-[52px] w-[52px] place-items-center rounded-[var(--radius-control)]", IDLE, FOCUS);
  const disabledArrow = "grid h-[52px] w-[52px] place-items-center rounded-[var(--radius-control)] text-tinta-suave opacity-40";
  return (
    <section aria-labelledby="titulo-dia" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="titulo-dia" className="text-[20px] font-bold">
          Día
        </h2>
        <div className="flex gap-2">
          {a.previousWeek ? (
            <button type="button" onClick={() => actions.onWeek(a.previousWeek!)} aria-label="Semana anterior" className={arrow}>
              <ChevronLeft aria-hidden size={24} strokeWidth={2.5} />
            </button>
          ) : (
            <span aria-hidden className={disabledArrow}>
              <ChevronLeft size={24} strokeWidth={2.5} />
            </span>
          )}
          {a.nextWeek ? (
            <button type="button" onClick={() => actions.onWeek(a.nextWeek!)} aria-label="Semana siguiente" className={arrow}>
              <ChevronRight aria-hidden size={24} strokeWidth={2.5} />
            </button>
          ) : (
            <span aria-hidden className={disabledArrow}>
              <ChevronRight size={24} strokeWidth={2.5} />
            </span>
          )}
        </div>
      </div>
      <DayStrip week={a.week} day={a.day} today={today} onDay={actions.onDay} />
    </section>
  );
}

/** RF-14: los avisos de Colo para los días de la semana que se está viendo. */
function WeekNotices({ items }: { items: DayNotice[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-label="Avisos de Colo" className="flex flex-col gap-2 rounded-[var(--radius-chapa)] bg-chapa px-4 py-3 shadow-[inset_0_0_0_2px_var(--linea)]">
      <h3 className="inline-flex items-center gap-2 text-[15px] font-bold">
        <Megaphone aria-hidden size={18} strokeWidth={2.5} /> Avisos de Colo
      </h3>
      <ul className="flex flex-col gap-1">
        {items.map((n) => (
          <li key={`${n.date}-${n.kind === "hours" ? n.from : "dia"}-${n.text}`} className="text-[15px]">
            <span className="font-bold">{capitalize(formatDayShort(n.date))}</span> ·{" "}
            {n.kind === "closed" ? `Cerrado: ${n.text}` : `${formatMinute(n.from)} a ${formatMinute(n.to)}: ${n.text}`}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Agrupa los inicios por franja, en orden (RF-7). */
function byRange(starts: Start[]) {
  const groups: { opensAt: number; closesAt: number; starts: Start[] }[] = [];
  for (const s of starts) {
    const last = groups.at(-1);
    if (last && last.opensAt === s.range.opensAt) last.starts.push(s);
    else groups.push({ ...s.range, starts: [s] });
  }
  return groups;
}

function DaySlots({
  availability: a,
  service,
  today,
  actions,
  selectedStart,
}: {
  availability: Availability;
  service: Service;
  today: LocalDate;
  actions: BookingActions;
  selectedStart: number | null;
}) {
  const dayName = a.day === today ? `Hoy, ${formatDayLong(a.day)}` : capitalize(formatDayLong(a.day));
  return (
    <section aria-labelledby="titulo-horarios" className="flex flex-col gap-4" aria-live="polite">
      <h2 id="titulo-horarios" className="text-[20px] font-bold">
        {dayName} · {service.name.toLowerCase()} de {formatDuration(service.durationMinutes)}
      </h2>
      {a.starts.length === 0 ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-tinta-suave">Ese día no hay lugar para {service.name.toLowerCase()}.</p>
          {a.nextDayWithRoom && (
            <button
              type="button"
              onClick={() => actions.onDay(a.nextDayWithRoom!)}
              className={cx("inline-flex min-h-[52px] items-center rounded-[var(--radius-control)] px-5 font-bold", SELECTED, FOCUS)}
            >
              Ver el {formatDayLong(a.nextDayWithRoom)}
            </button>
          )}
        </div>
      ) : (
        byRange(a.starts).map((g) => (
          <div key={g.opensAt} className="flex flex-col gap-2">
            <h3 className="cifra text-[15px] text-tinta-suave">
              De {formatMinute(g.opensAt)} a {formatMinute(g.closesAt)}
            </h3>
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-5">
              {g.starts.map((s) =>
                actions.onStart ? (
                  <li key={s.label} className="flex">
                    <button
                      type="button"
                      aria-pressed={selectedStart === s.start.getTime()}
                      aria-label={`${s.label}, elegir este horario`}
                      onClick={() => actions.onStart?.(s.start)}
                      className={cx(
                        "cifra grid min-h-[56px] w-full place-items-center rounded-[var(--radius-control)] text-[21px]",
                        selectedStart === s.start.getTime() ? SELECTED : IDLE,
                        FOCUS,
                      )}
                    >
                      {s.label}
                    </button>
                  </li>
                ) : (
                  <li
                    key={s.label}
                    className="cifra grid min-h-[56px] place-items-center rounded-[var(--radius-control)] bg-chapa text-[21px] text-tinta shadow-[var(--shadow-chapa-clara)]"
                  >
                    {s.label}
                  </li>
                ),
              )}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
