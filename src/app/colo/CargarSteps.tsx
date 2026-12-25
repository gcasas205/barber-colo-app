"use client";

import { ArrowLeft, CircleCheck, MessageCircle, UserPlus } from "lucide-react";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { searchQuery } from "@/modules/customers";
import { formatPesos, localDateOf, type LocalDate } from "@/shared/kernel";
import { Button } from "@/ui/Button";
import { Field, TextInput } from "@/ui/Field";
import { Plate } from "@/ui/Plate";
import { Segmented } from "@/ui/Segmented";
import { cx } from "@/ui/cx";
import { FieldError, FormAlert } from "../_sesion/FormBits";
import { createCustomerAction, loadTurnoAction, searchCustomersAction, slotsAction } from "./cargar-actions";
import { kindText, matchLabel, pickedFrom, serviceDetail, whenText, type Picked } from "./cargar-text";
import type { CustomerMatch, LoadResult } from "./cargar-types";

export type ServiceOption = { id: string; name: string; durationMinutes: number; priceCents: number };
export type Chosen = { service: ServiceOption; start: number };

const ROW =
  "flex min-h-[72px] w-full flex-col justify-center gap-0.5 border-b-2 border-linea px-1 text-left focus-visible:outline-3 focus-visible:outline-offset-[-3px] focus-visible:outline-poste active:bg-esmalte-100";

/** La acción de la hoja que vuelve atrás: texto con flecha, de 52 px. */
export function BackButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <Button variant="texto" onClick={onClick} disabled={disabled} className="min-h-[52px] self-start">
      <ArrowLeft aria-hidden size={18} strokeWidth={2.5} /> Volver
    </Button>
  );
}

/** Un resultado de la búsqueda: nombre, tipo con palabras y celular. */
function MatchRow({ c, onPick }: { c: CustomerMatch; onPick: (c: CustomerMatch) => void }) {
  const p = pickedFrom(c);
  return (
    <button type="button" className={ROW} onClick={() => onPick(c)}>
      <span className="text-[18px] font-bold">{p.label}</span>
      <span className="text-[15px] text-tinta-suave">{p.detail}</span>
    </button>
  );
}

/** Paso 1 (RF-2 y RF-3): buscar al cliente por nombre o celular, o cargar uno nuevo. */
export function CustomerStep({ onPick }: { onPick: (c: Picked) => void }) {
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [found, setFound] = useState<{ query: string; list: CustomerMatch[] } | null>(null);
  const latest = useRef(0);
  const searchable = searchQuery(query) !== null;
  // Los resultados de una búsqueda vieja no se muestran como si fueran de la actual.
  const shown = found?.query === query ? found.list : null;

  useEffect(() => {
    if (!searchable) return;
    const mine = ++latest.current;
    const id = window.setTimeout(async () => {
      const list = await searchCustomersAction(query);
      if (mine === latest.current) setFound({ query, list });
    }, 250);
    return () => window.clearTimeout(id);
  }, [query, searchable]);

  if (creating) return <NewCustomerForm seed={query} onCreated={onPick} onCancel={() => setCreating(false)} />;
  return (
    <div className="flex flex-col gap-4">
      <Field label="Buscar cliente" hint="Por nombre o por celular.">
        <TextInput type="search" value={query} autoComplete="off" autoFocus onChange={(e) => setQuery(e.target.value)} />
      </Field>
      {query.trim() && !searchable ? <p className="text-tinta-suave">Escribí al menos 2 letras o 4 números del celular.</p> : null}
      {searchable && shown === null ? (
        <p role="status" className="text-tinta-suave">
          Buscando…
        </p>
      ) : null}
      {shown ? (
        <>
          <p role="status" className="sr-only">
            {shown.length === 0 ? "No hay resultados." : `${shown.length} ${shown.length === 1 ? "cliente encontrado" : "clientes encontrados"}.`}
          </p>
          {shown.length === 0 ? (
            <p>No encontramos a nadie con ese dato. Cargalo como cliente nuevo.</p>
          ) : (
            <ul aria-label="Clientes encontrados" className="flex flex-col border-t-2 border-linea">
              {shown.map((c) => (
                <li key={c.id}>
                  <MatchRow c={c} onPick={(m) => onPick(pickedFrom(m))} />
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
      <Button variant="secundario" onClick={() => setCreating(true)} className="self-start">
        <UserPlus aria-hidden size={20} strokeWidth={2.5} /> Cliente nuevo
      </Button>
    </div>
  );
}

/** RF-3 y RF-4: nombre y celular; si el celular ya es de alguien, se ofrece ese cliente. */
function NewCustomerForm({ seed, onCreated, onCancel }: { seed: string; onCreated: (c: Picked) => void; onCancel: () => void }) {
  const hasLetters = /\p{L}/u.test(seed);
  const [name, setName] = useState(hasLetters ? seed.trim() : "");
  const [phone, setPhone] = useState(!hasLetters ? seed.trim() : "");
  const [errors, setErrors] = useState<{ name?: string; phone?: string; form?: string }>({});
  const [existing, setExisting] = useState<CustomerMatch | null>(null);
  const [pending, run] = useTransition();
  const nameId = useId();
  const phoneId = useId();

  const submit = () =>
    run(async () => {
      const r = await createCustomerAction(name, phone);
      setExisting(null);
      if (r.ok) return onCreated({ id: r.id, label: name.trim().replace(/\s+/g, " "), detail: "Sin cuenta · cliente nuevo" });
      if ("existing" in r) return (setErrors({}), setExisting(r.existing));
      setErrors("fields" in r ? r.fields : { form: r.error });
    });

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h3 className="text-[20px] font-bold">Cliente nuevo</h3>
      <Field label="Nombre">
        <TextInput value={name} maxLength={60} autoComplete="off" autoFocus={!name} aria-invalid={!!errors.name} aria-describedby={nameId} onChange={(e) => setName(e.target.value)} />
      </Field>
      <FieldError id={nameId}>{errors.name}</FieldError>
      <Field label="Celular" hint="Con código de área, por ejemplo 11 5555-1234.">
        <TextInput type="tel" inputMode="tel" value={phone} autoComplete="off" autoFocus={!!name} aria-invalid={!!errors.phone} aria-describedby={phoneId} onChange={(e) => (setPhone(e.target.value), setExisting(null))} />
      </Field>
      <FieldError id={phoneId}>{errors.phone}</FieldError>
      {errors.form ? <FormAlert title="No se guardó">{errors.form}</FormAlert> : null}
      {existing ? (
        <Plate className="flex flex-col gap-3 px-5 py-4" aria-label="Ese celular ya existe">
          <p>
            Ese celular ya es de <strong>{matchLabel(existing)}</strong> ({kindText(existing)}). ¿Es esta persona?
          </p>
          <Button variant="esmalte" onClick={() => onCreated(pickedFrom(existing))}>
            Elegir a {existing.name}
          </Button>
        </Plate>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {existing ? null : (
          <Button variant="esmalte" disabled={pending || !name.trim() || !phone.trim()} onClick={submit}>
            {pending ? "Guardando…" : "Seguir"}
          </Button>
        )}
        <Button variant="texto" disabled={pending} onClick={onCancel}>
          Buscar de nuevo
        </Button>
      </div>
    </form>
  );
}

const MIN_DAY = (today: LocalDate, day: string) => day >= today;

/** Paso 2 (RF-1): servicio, día y un horario libre (como al mover un turno: sin anticipación mínima). */
export function SlotStep({ services, today, onPick, onBack }: { services: ServiceOption[]; today: LocalDate; onPick: (c: Chosen) => void; onBack: () => void }) {
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "");
  const [day, setDay] = useState<string>(today);
  const [start, setStart] = useState<number | null>(null);
  const [slots, setSlots] = useState<{ key: string; list: { start: number; label: string }[] } | null>(null);
  const key = `${serviceId}|${day}`;
  const valid = MIN_DAY(today, day);
  const service = services.find((s) => s.id === serviceId);
  const list = slots?.key === key ? slots.list : null;

  useEffect(() => {
    if (!valid || !serviceId) return;
    let current = true;
    void slotsAction(serviceId, day).then((r) => current && setSlots({ key: `${serviceId}|${day}`, list: r }));
    return () => {
      current = false;
    };
  }, [serviceId, day, valid]);

  return (
    <div className="flex flex-col gap-5">
      <Segmented
        label="Servicio"
        value={serviceId}
        onChange={(id) => (setServiceId(id), setStart(null))}
        options={services.map((s) => ({ value: s.id, label: s.name, hint: serviceDetail(s) }))}
      />
      <Field label="Día">
        <TextInput type="date" value={day} min={today} onChange={(e) => (setDay(e.target.value), setStart(null))} />
      </Field>
      {!valid ? (
        <p className="font-bold">Elegí un día desde hoy.</p>
      ) : list === null ? (
        <p role="status" className="text-tinta-suave">
          Buscando horarios…
        </p>
      ) : list.length === 0 ? (
        <p role="status">Ese día no hay horarios libres para {service?.name.toLowerCase()}.</p>
      ) : (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4" aria-label="Horarios libres">
          {list.map((s) => (
            <li key={s.start} className="flex">
              <button
                type="button"
                aria-pressed={start === s.start}
                onClick={() => setStart(s.start)}
                className={cx(
                  "cifra min-h-[56px] w-full rounded-[var(--radius-control)] text-[21px] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste",
                  start === s.start ? "bg-esmalte text-sobre-esmalte shadow-[var(--shadow-chapa-control)]" : "bg-chapa shadow-[inset_0_0_0_2px_var(--linea)]",
                )}
              >
                {s.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="esmalte" disabled={!service || start === null} onClick={() => service && start !== null && onPick({ service, start })}>
          Seguir
        </Button>
        <BackButton onClick={onBack} />
      </div>
    </div>
  );
}

/** Paso 3 (RF-5 y RF-7): el resumen, con el botón que carga el turno. */
export function SummaryStep({
  customer,
  chosen,
  onLoaded,
  onGoTo,
  onBack,
}: {
  customer: Picked;
  chosen: Chosen;
  onLoaded: (r: Extract<LoadResult, { ok: true }>) => void;
  onGoTo: (day: LocalDate) => void;
  onBack: () => void;
}) {
  const [failed, setFailed] = useState<Extract<LoadResult, { ok: false }> | null>(null);
  const [pending, run] = useTransition();
  const load = () =>
    run(async () => {
      const r = await loadTurnoAction(customer.id, chosen.service.id, chosen.start);
      if (r.ok) onLoaded(r);
      else setFailed(r);
    });

  return (
    <div className="flex flex-col gap-4">
      <Plate as="dl" className="flex flex-col gap-3 px-5 py-4" aria-label="Resumen del turno">
        <Row term="Cliente" value={customer.label} sub={customer.detail} />
        <Row term="Servicio" value={chosen.service.name} sub={`${chosen.service.durationMinutes} min`} />
        <Row term="Día y hora" value={whenText(chosen.start)} />
        <Row term="Precio" value={formatPesos(chosen.service.priceCents)} />
      </Plate>
      {failed?.upcoming ? (
        <Plate className="flex flex-col gap-3 px-5 py-4" aria-label="Ya tiene un turno">
          <p>
            <strong>{customer.label}</strong> ya tiene un turno: {whenText(failed.upcoming.start)} ({failed.upcoming.serviceName}). Para cargar otro,
            primero hay que cambiar o cancelar ese.
          </p>
          <Button variant="esmalte" onClick={() => onGoTo(localDateOf(new Date(failed.upcoming!.start)))}>
            Ver ese turno
          </Button>
        </Plate>
      ) : failed ? (
        <FormAlert title="No se cargó">{failed.error}</FormAlert>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {failed?.upcoming ? null : (
          <Button variant="principal" disabled={pending} onClick={load}>
            {pending ? "Cargando…" : "Cargar turno"}
          </Button>
        )}
        <BackButton onClick={onBack} disabled={pending} />
      </div>
    </div>
  );
}

function Row({ term, value, sub }: { term: string; value: string; sub?: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-[15px] text-tinta-suave">{term}</dt>
      <dd className="text-[18px] font-bold">{value}</dd>
      {sub ? <dd className="text-[15px] text-tinta-suave">{sub}</dd> : null}
    </div>
  );
}

/** Paso final (RF-8 y RF-10): el turno quedó cargado y el WhatsApp está listo. */
export function DoneStep({ customer, result, onClose }: { customer: Picked; result: Extract<LoadResult, { ok: true }>; onClose: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <p role="status" className="inline-flex items-center gap-2 self-start rounded-full bg-ok-fondo px-3 py-1.5 text-[17px] font-bold text-ok">
        <CircleCheck aria-hidden size={20} strokeWidth={2.75} /> Turno cargado
      </p>
      <p>
        <strong>{customer.label}</strong>: {whenText(result.start)}.
      </p>
      <p className="text-tinta-suave">
        {result.hasLink ? "El mensaje lleva el enlace para que lo vea, lo cambie o lo cancele." : "Lo ve en su app. El mensaje se lo avisa."}
      </p>
      {result.href ? (
        <a
          href={result.href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[56px] items-center justify-center gap-2 rounded-[var(--radius-control)] bg-poste px-5 text-[17px] font-bold text-white shadow-[0_8px_16px_-10px_rgb(184_38_47/0.8)] hover:bg-poste-oscuro focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste active:scale-[0.98]"
        >
          <MessageCircle aria-hidden size={22} strokeWidth={2.5} /> Enviar por WhatsApp
        </a>
      ) : (
        <p role="status" className="font-bold">
          No tiene celular cargado: no se le puede escribir por WhatsApp.
        </p>
      )}
      <Button variant="texto" onClick={onClose} className="self-start">
        Listo
      </Button>
    </div>
  );
}
