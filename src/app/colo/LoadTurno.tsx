"use client";

import { CalendarPlus, CircleCheck, TriangleAlert, UserRound, UserRoundCheck, UsersRound } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { formatArPhone } from "@/modules/customers";
import { compareLocalDate, formatDayLong, formatDuration, formatMinute, formatPesos, localDateOf, minuteOfDayOf, parseLocalDate, type LocalDate } from "@/shared/kernel";
import { Button } from "@/ui/Button";
import { Field, TextInput } from "@/ui/Field";
import { PHONE_EXAMPLE } from "@/ui/phone-example";
import { Plate } from "@/ui/Plate";
import { cx } from "@/ui/cx";
import { attempt, NO_CONNECTION } from "../_sesion/attempt";
import { FieldError, FormAlert } from "../_sesion/FormBits";
import { TurnoItem, type AgendaTurno } from "./AgendaDay";
import { createCustomerAction, customerWarningAction, loadStartsAction, loadTurnoAction, searchCustomersAction } from "./manual-actions";
import type { CustomerOption, ShareView } from "./manual-types";
import { SharePanel } from "./SharePanel";

/** Lo que Colo puede cargar (los servicios activos, en orden). */
export type LoadService = { id: string; name: string; durationMinutes: number; priceCents: number };
type Start = { start: number; label: string };
type NewCustomer = { name: string; phone: string; errors: { name?: string; phone?: string }; existing: CustomerOption | null };

/** Todo lo que se ve de "Cargar turno"; la pantalla se dibuja solo con esto (y así se prueba). */
export type LoadState = {
  query: string;
  /** null: todavía no se buscó. */
  results: CustomerOption[] | null;
  /** Se cortó la red al buscar: no es lo mismo que "no encontramos a nadie". */
  searchFailed?: boolean;
  newCustomer: NewCustomer | null;
  customer: CustomerOption | null;
  serviceId: string | null;
  day: LocalDate;
  starts: Start[] | null;
  loadingStarts: boolean;
  /** Se cortó la red al pedir los horarios: se ofrece "Reintentar" (no es "no hay horarios"). */
  startsFailed?: boolean;
  start: number | null;
  pending: boolean;
  error: string | null;
  /** RF-7: el turno que ya tiene el cliente. */
  upcoming: AgendaTurno | null;
  done: { start: number; share: ShareView } | null;
  /** Spec 008, RF-21: el cliente está bloqueado o tiene 3 faltas seguidas (se advierte y se deja seguir). */
  warning?: "blocked" | "requires_approval" | null;
};

export const emptyLoad = (day: LocalDate): LoadState => ({
  query: "",
  results: null,
  newCustomer: null,
  customer: null,
  serviceId: null,
  day,
  starts: null,
  loadingStarts: false,
  start: null,
  pending: false,
  error: null,
  upcoming: null,
  done: null,
});

export type LoadHandlers = {
  query: (q: string) => void;
  pick: (c: CustomerOption) => void;
  newCustomer: () => void;
  newField: (field: "name" | "phone", value: string) => void;
  create: () => void;
  changeCustomer: () => void;
  service: (id: string) => void;
  day: (d: LocalDate) => void;
  start: (ms: number) => void;
  confirm: () => void;
  close: () => void;
  upcomingChanged: (otherDay?: LocalDate) => void;
};

const hour = (ms: number) => formatMinute(minuteOfDayOf(new Date(ms)));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const shown = (c: CustomerOption) => c.nickname ?? c.name;

/** RF-2: con cuenta (titular), a cargo de un titular (004b) o sin cuenta (invitado o cargado por Colo). */
export function kindLabel(c: CustomerOption): string {
  if (c.kind === "holder") return "Cuenta";
  if (c.kind === "dependent") return `A cargo de ${c.holderName ?? "un titular"}`;
  return "Sin cuenta";
}

function KindIcon({ c }: { c: CustomerOption }) {
  const Icon = c.kind === "holder" ? UserRoundCheck : c.kind === "dependent" ? UsersRound : UserRound;
  return <Icon aria-hidden size={16} strokeWidth={2.5} />;
}

/** Quién es: sobrenombre primero (como en Clientes), tipo con ícono y palabra, y celular. */
export function CustomerLine({ c }: { c: CustomerOption }) {
  return (
    <span className="flex min-w-0 flex-col text-left">
      <span className="text-[17px] font-bold">
        {c.nickname ? (
          <>
            {c.nickname} <span className="font-normal text-tinta-suave">· {c.name}</span>
          </>
        ) : (
          c.name
        )}
      </span>
      <span className="flex flex-wrap items-center gap-x-3 text-[15px] text-tinta-suave">
        <span className="inline-flex items-center gap-1.5">
          <KindIcon c={c} /> {kindLabel(c)}
        </span>
        {c.phone ? <span className="cifra whitespace-nowrap">{formatArPhone(c.phone)}</span> : null}
      </span>
    </span>
  );
}

function StepTitle({ n, children }: { n: number; children: string }) {
  return (
    <h3 className="text-[20px] font-bold">
      <span className="cifra text-tinta-suave">{n}.</span> {children}
    </h3>
  );
}

/** Paso 1 (RF-2 a RF-4): buscar o cargar el cliente. */
function CustomerStep({ state: s, on }: { state: LoadState; on: LoadHandlers }) {
  if (s.customer) {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <CustomerLine c={s.customer} />
          {s.done ? null : (
            <Button variant="texto" onClick={on.changeCustomer}>
              Cambiar
            </Button>
          )}
        </div>
        {s.warning && !s.done ? (
          <p role="note" className="inline-flex items-start gap-2 rounded-[var(--radius-control)] bg-espera-fondo px-4 py-3 font-bold shadow-[inset_0_0_0_2px_var(--espera)]">
            <TriangleAlert aria-hidden size={20} strokeWidth={2.5} className="mt-0.5 shrink-0" />
            {s.warning === "blocked" ? "Bloqueado. Igual podés cargarle el turno." : "3 faltas seguidas. Igual podés cargarle el turno (no queda por aprobar)."}
          </p>
        ) : null}
      </div>
    );
  }
  if (s.newCustomer) return <NewCustomerForm form={s.newCustomer} pending={s.pending} error={s.error} on={on} />;
  return (
    <div className="flex flex-col gap-3">
      <Field label="Buscar cliente" hint="Nombre o celular">
        <TextInput type="search" autoComplete="off" enterKeyHint="search" value={s.query} onChange={(e) => on.query(e.target.value)} />
      </Field>
      {s.results && s.results.length > 0 ? (
        <ul aria-label="Clientes encontrados" className="flex flex-col divide-y-2 divide-linea rounded-[var(--radius-control)] shadow-[inset_0_0_0_2px_var(--linea)]">
          {s.results.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => on.pick(c)}
                className="flex min-h-[64px] w-full items-center px-4 py-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste active:bg-porcelana"
              >
                <CustomerLine c={c} />
              </button>
            </li>
          ))}
        </ul>
      ) : s.searchFailed ? (
        <FormAlert title="No se pudo buscar">{NO_CONNECTION}</FormAlert>
      ) : s.results ? (
        <p className="text-tinta-suave">No encontramos a nadie con eso.</p>
      ) : null}
      <Button variant="secundario" className="self-start" onClick={on.newCustomer}>
        <UserRound aria-hidden size={20} strokeWidth={2.5} /> Cliente nuevo
      </Button>
    </div>
  );
}

/** RF-3: nombre y celular. RF-4 (caso 1): si el celular ya es de alguien, se elige ese. */
function NewCustomerForm({ form, pending, error, on }: { form: NewCustomer; pending: boolean; error: string | null; on: LoadHandlers }) {
  const nameError = useId();
  const phoneError = useId();
  return (
    <div className="flex flex-col gap-3">
      <Field label="Nombre y apellido">
        <TextInput autoComplete="off" maxLength={60} value={form.name} onChange={(e) => on.newField("name", e.target.value)} aria-invalid={!!form.errors.name} aria-describedby={nameError} />
      </Field>
      <FieldError id={nameError}>{form.errors.name}</FieldError>
      <Field label="Celular" hint="Con código de área, sin 0 ni 15.">
        <TextInput
          type="tel"
          inputMode="tel"
          autoComplete="off"
          placeholder={`Ej.: ${PHONE_EXAMPLE}`}
          maxLength={30}
          value={form.phone}
          onChange={(e) => on.newField("phone", e.target.value)}
          aria-invalid={!!form.errors.phone}
          aria-describedby={phoneError}
        />
      </Field>
      <FieldError id={phoneError}>{form.errors.phone}</FieldError>
      {form.existing ? (
        <div className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-espera-fondo px-4 py-3 shadow-[inset_0_0_0_2px_var(--espera)]">
          <p className="font-bold">Ese celular ya es de:</p>
          <CustomerLine c={form.existing} />
          <Button variant="esmalte" className="self-start" onClick={() => on.pick(form.existing!)}>
            Elegir a {shown(form.existing)}
          </Button>
        </div>
      ) : null}
      {error ? <FormAlert title="No se guardó">{error}</FormAlert> : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="esmalte" disabled={pending} onClick={on.create}>
          {pending ? "Guardando…" : "Guardar cliente"}
        </Button>
        <Button variant="texto" disabled={pending} onClick={on.changeCustomer}>
          Volver
        </Button>
      </div>
    </div>
  );
}

const CHOICE =
  "min-h-[52px] w-full rounded-[var(--radius-control)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste active:scale-[0.98]";
const chosen = (yes: boolean) => (yes ? "bg-esmalte text-sobre-esmalte shadow-[var(--shadow-chapa-control)]" : "bg-chapa shadow-[inset_0_0_0_2px_var(--linea)]");

/** Paso 2 (RF-1): servicio, día y solo los horarios libres. */
function SlotStep({ state: s, services, today, on }: { state: LoadState; services: LoadService[]; today: LocalDate; on: LoadHandlers }) {
  const service = services.find((x) => x.id === s.serviceId);
  return (
    <div className="flex flex-col gap-3">
      <ul aria-label="Servicios" className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
        {services.map((x) => (
          <li key={x.id} className="flex">
            <button type="button" aria-pressed={x.id === s.serviceId} onClick={() => on.service(x.id)} className={cx(CHOICE, "flex flex-col items-start px-4 py-2 text-left", chosen(x.id === s.serviceId))}>
              <span className="font-bold">{x.name}</span>
              <span className="cifra text-[15px]">
                {formatDuration(x.durationMinutes)} · {formatPesos(x.priceCents)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {service ? (
        <>
          <Field label="Día">
            <TextInput type="date" min={today} value={s.day} onChange={(e) => {
                const d = parseLocalDate(e.target.value);
                if (d) on.day(d);
              }} />
          </Field>
          {s.loadingStarts ? (
            <p className="text-tinta-suave" aria-live="polite">
              Buscando horarios…
            </p>
          ) : s.startsFailed ? (
            <div className="flex flex-col items-start gap-2">
              <FormAlert title="No se pudieron traer los horarios">{NO_CONNECTION}</FormAlert>
              <Button variant="secundario" onClick={() => on.service(service.id)}>
                Reintentar
              </Button>
            </div>
          ) : s.starts && s.starts.length === 0 ? (
            <p className="text-tinta-suave">Ese día no hay horarios libres para {service.name.toLowerCase()}.</p>
          ) : s.starts ? (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4" aria-label="Horarios libres">
              {s.starts.map((x) => (
                <li key={x.start} className="flex">
                  <button type="button" aria-pressed={s.start === x.start} onClick={() => on.start(x.start)} className={cx(CHOICE, "cifra text-[21px]", chosen(s.start === x.start))}>
                    {x.label}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** Paso 3 (RF-5): el resumen y la única acción principal. */
function Summary({ state: s, service, on }: { state: LoadState; service: LoadService; on: LoadHandlers }) {
  const start = s.start!;
  const ref = useRef<HTMLDivElement>(null);
  // Con muchos horarios, el resumen queda debajo de la grilla (y de la barra de abajo en el celular): al elegir
  // uno se baja lo justo para verlo. Si ya se ve entero, no se mueve nada.
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
  }, [start]);
  return (
    <div ref={ref} className="flex scroll-mb-32 flex-col gap-3">
      <p className="text-[17px]">
        <span className="font-bold">{cap(formatDayLong(localDateOf(new Date(start))))}</span>, <span className="cifra font-bold">{hour(start)}</span>
        <br />
        {service.name} · <span className="cifra">{formatPesos(service.priceCents)}</span>
      </p>
      {s.error ? <FormAlert title="No se cargó">{s.error}</FormAlert> : null}
      <Button variant="principal" className="min-h-[56px]" disabled={s.pending} onClick={on.confirm}>
        <CalendarPlus aria-hidden size={20} strokeWidth={2.5} /> {s.pending ? "Cargando…" : "Cargar el turno"}
      </Button>
    </div>
  );
}

/** RF-8: listo; el mensaje de WhatsApp es lo que sigue. */
function Done({ state: s, on }: { state: LoadState; on: LoadHandlers }) {
  const { start, share } = s.done!;
  return (
    <div className="flex flex-col gap-3">
      <p className="inline-flex items-center gap-2 text-[20px] font-bold text-ok">
        <CircleCheck aria-hidden size={22} strokeWidth={2.5} /> Turno cargado
      </p>
      {s.customer ? <CustomerLine c={s.customer} /> : null}
      <p>
        <span className="font-bold">{cap(formatDayLong(localDateOf(new Date(start))))}</span>, <span className="cifra font-bold">{hour(start)}</span>
      </p>
      <SharePanel share={share} primary />
      <Button variant="texto" className="self-start" onClick={on.close}>
        Listo
      </Button>
    </div>
  );
}

/** Spec 005, T7: "Cargar turno" de la agenda (RF-1 a RF-8), dibujado desde el estado. */
export function LoadTurnoView({ state: s, services, today, on }: { state: LoadState; services: LoadService[]; today: LocalDate; on: LoadHandlers }) {
  const service = services.find((x) => x.id === s.serviceId);
  return (
    <Plate as="section" aria-labelledby="titulo-cargar" className="flex flex-col gap-4 px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <h2 id="titulo-cargar" className="text-[20px] font-bold">
          Cargar turno
        </h2>
        <Button variant="texto" onClick={on.close}>
          Cerrar
        </Button>
      </div>
      {s.done ? (
        <Done state={s} on={on} />
      ) : (
        <>
          <StepTitle n={1}>Cliente</StepTitle>
          <CustomerStep state={s} on={on} />
          {s.customer && s.upcoming ? (
            <div className="flex flex-col gap-3">
              <p role="status" className="font-bold">
                {s.customer.name} ya tiene un turno. Para cargarle otro, mové o cancelá este.
              </p>
              <TurnoItem t={s.upcoming} day={localDateOf(new Date(s.upcoming.start))} onChanged={on.upcomingChanged} />
            </div>
          ) : s.customer ? (
            <>
              <StepTitle n={2}>Servicio y horario</StepTitle>
              <SlotStep state={s} services={services} today={today} on={on} />
              {service && s.start !== null ? (
                <>
                  <StepTitle n={3}>Resumen</StepTitle>
                  <Summary state={s} service={service} on={on} />
                </>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </Plate>
  );
}

export const SEARCH_DELAY_MS = 250;
const hasLetters = (q: string) => /\p{L}/u.test(q);

/** "Cargar turno" con su estado y las acciones del servidor. */
export function LoadTurno({
  services,
  day,
  today,
  onClose,
  onLoaded,
  onAgendaChanged,
}: {
  services: LoadService[];
  day: LocalDate;
  today: LocalDate;
  onClose: () => void;
  /** Cargó el turno: la agenda va a ese día. */
  onLoaded: (day: LocalDate) => void;
  /** Movió o canceló el turno que el cliente ya tenía (RF-7): la agenda se vuelve a pedir. */
  onAgendaChanged: () => void;
}) {
  const [s, set] = useState(() => emptyLoad(compareLocalDate(day, today) < 0 ? today : day));
  const patch = (p: Partial<LoadState>) => set((cur) => ({ ...cur, ...p }));

  // RF-2: busca mientras Colo escribe, con una pausa corta para no pedir letra por letra.
  const query = s.customer || s.newCustomer ? "" : s.query.trim();
  useEffect(() => {
    if (query.length < 2) return;
    let live = true;
    const id = window.setTimeout(async () => {
      const results = await attempt(() => searchCustomersAction(query));
      if (live) set((cur) => (cur.query.trim() === query ? { ...cur, results, searchFailed: results === null } : cur));
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      window.clearTimeout(id);
    };
  }, [query]);

  async function loadStarts(serviceId: string, d: LocalDate) {
    patch({ serviceId, day: d, starts: null, start: null, loadingStarts: true, startsFailed: false, error: null });
    const starts = await attempt(() => loadStartsAction(serviceId, d));
    set((cur) => (cur.serviceId === serviceId && cur.day === d ? { ...cur, starts, loadingStarts: false, startsFailed: starts === null } : cur));
  }

  function pick(c: CustomerOption) {
    patch({ customer: c, newCustomer: null, upcoming: null, error: null, pending: false, warning: null });
    const first = s.serviceId ?? services[0]?.id;
    if (first) void loadStarts(first, s.day);
    // Spec 008, RF-21: la advertencia llega aparte (no frena el paso siguiente).
    // Si falla, no hay advertencia: no frena nada.
    void attempt(() => customerWarningAction(c.id)).then((warning) => set((cur) => (cur.customer?.id === c.id ? { ...cur, warning: warning ?? null } : cur)));
  }

  const on: LoadHandlers = {
    query: (q) => patch({ query: q, ...(q.trim().length < 2 ? { results: null } : {}) }),
    pick,
    newCustomer: () => {
      // Lo que ya escribió en el buscador sirve de punto de partida.
      const q = s.query.trim();
      patch({ newCustomer: { name: hasLetters(q) ? q : "", phone: hasLetters(q) ? "" : q, errors: {}, existing: null }, error: null });
    },
    newField: (field, value) => set((cur) => (cur.newCustomer ? { ...cur, newCustomer: { ...cur.newCustomer, [field]: value, existing: null } } : cur)),
    create: async () => {
      const form = s.newCustomer;
      if (!form) return;
      patch({ pending: true, error: null });
      const r = await attempt(() => createCustomerAction(form.name, form.phone));
      if (!r) return patch({ pending: false, error: NO_CONNECTION });
      if (r.ok) return pick(r.customer);
      if ("existing" in r) return patch({ pending: false, newCustomer: { ...form, errors: {}, existing: r.existing } });
      if ("fields" in r) return patch({ pending: false, newCustomer: { ...form, errors: r.fields, existing: null } });
      patch({ pending: false, error: r.error });
    },
    changeCustomer: () => patch({ customer: null, newCustomer: null, upcoming: null, start: null, error: null }),
    service: (id) => void loadStarts(id, s.day),
    day: (d) => (s.serviceId ? void loadStarts(s.serviceId, d) : patch({ day: d })),
    start: (ms) => patch({ start: ms, error: null }),
    confirm: async () => {
      const { customer, serviceId, start, day: chosenDay } = s;
      if (!customer || !serviceId || start === null) return;
      patch({ pending: true, error: null });
      const r = await attempt(() => loadTurnoAction(customer.id, serviceId, start));
      // Si se cortó la red no se sabe si el turno se guardó: se le dice que lo mire en la agenda antes de repetir.
      if (!r) return patch({ pending: false, error: `${NO_CONNECTION} No sabemos si el turno se cargó: mirá la agenda antes de volver a cargarlo.` });
      if (r.ok) {
        patch({ pending: false, done: { start: r.start, share: r.share } });
        return onLoaded(localDateOf(new Date(r.start)));
      }
      if ("upcoming" in r) return patch({ pending: false, upcoming: r.upcoming });
      patch({ pending: false, error: r.error });
      // El horario pudo haberse ocupado: se vuelven a pedir los libres (sin borrar el aviso).
      const starts = await attempt(() => loadStartsAction(serviceId, chosenDay));
      if (starts) set((cur) => ({ ...cur, starts, start: starts.some((x) => x.start === cur.start) ? cur.start : null }));
    },
    close: onClose,
    upcomingChanged: () => {
      // Movió o canceló el turno que tenía: se puede seguir cargando (si lo movió, avisará de nuevo).
      patch({ upcoming: null });
      if (s.serviceId) void loadStarts(s.serviceId, s.day);
      onAgendaChanged();
    },
  };

  return <LoadTurnoView state={s} services={services} today={today} on={on} />;
}
