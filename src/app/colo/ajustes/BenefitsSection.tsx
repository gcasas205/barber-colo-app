"use client";

import { Check, Minus, Pencil, Plus, Power } from "lucide-react";
import { useId, useState } from "react";
import { benefitLabel, settle, type AdminService, type BenefitKind, type BenefitRule } from "@/modules/pricing";
import { formatPesos } from "@/shared/kernel";
import { Button } from "@/ui/Button";
import { Chip } from "@/ui/Chip";
import { Field, TextInput } from "@/ui/Field";
import { Plate } from "@/ui/Plate";
import { Segmented } from "@/ui/Segmented";
import { FieldError, FormAlert } from "../../_sesion/FormBits";
import { GuardedAlert } from "../../_sesion/GuardedAlert";
import { useGuardedAction, type GuardedError } from "../../_sesion/useGuardedAction";
import { saveBenefitAction, setBenefitActiveAction, type SaveResult } from "./actions";
import type { BenefitField } from "./messages";
import { SaveBar } from "./SaveBar";
import { useUnsavedGuard } from "./unsaved";

// ── Lo que se calcula y se escribe a partir de los datos (puro, sin estado) ───────────────────────────────────────────

const KIND_ORDER: Record<BenefitKind, number> = { nth_in_month: 0, every_nth: 1, birthday: 2 };

/** Activos primero; dentro de cada grupo, del mes, de cada N cortes y cumpleaños, y luego N (la base no los ordena). */
export function sortBenefits(rules: readonly BenefitRule[]): BenefitRule[] {
  return [...rules].sort(
    (a, b) => Number(!a.active) - Number(!b.active) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.n ?? 0) - (b.n ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** El renglón de la tarjeta: "10 % de descuento"; cumpleaños: "15 % · 3 días antes y 3 después". */
export function benefitDetail(rule: BenefitRule): string {
  if (rule.kind !== "birthday") return `${rule.percent} % de descuento`;
  const days = rule.windowDays ?? 0;
  if (days === 0) return `${rule.percent} % · solo el día del cumpleaños`;
  return `${rule.percent} % · ${days} ${days === 1 ? "día" : "días"} antes y ${days} después`;
}

/** La suma de los porcentajes de los beneficios activos (RF-2 la limita a 100). */
export const activeTotal = (rules: readonly BenefitRule[]): number => rules.filter((r) => r.active).reduce((sum, r) => sum + r.percent, 0);

/**
 * El peor caso (RF-1, RNF-3): todos los beneficios activos a la vez sobre el primer servicio activo que suma, liquidado con
 * `settle` (cada descuento se redondea hacia abajo, como al cobrar), no con una cuenta a mano. Null sin activos o sin servicio.
 */
export function worstCase(rules: readonly BenefitRule[], services: readonly AdminService[]) {
  const active = rules.filter((r) => r.active);
  const service = services.find((s) => s.active && s.countsForBenefits);
  if (active.length === 0 || !service) return null;
  const settled = settle(
    service.priceCents,
    active.map((r) => ({ ruleId: r.id, kind: r.kind, n: r.n, percent: r.percent })),
  );
  return {
    totalPercent: activeTotal(rules),
    serviceName: service.name,
    baseCents: settled.baseCents,
    finalCents: settled.finalCents,
  };
}

// ── Formulario ────────────────────────────────────────────────────────────────────────────────────────────────────────

type Draft = { kind: BenefitKind; n: string; percent: string; windowDays: string };
type Errors = Partial<Record<BenefitField, string>>;

const KIND_NAME: Record<BenefitKind, string> = { nth_in_month: "Corte n.º N del mes", every_nth: "Corte n.º N", birthday: "Cumpleaños" };
const KIND_OPTIONS = (Object.keys(KIND_NAME) as BenefitKind[]).map((value) => ({ value, label: KIND_NAME[value] }));

const toDraft = (r: BenefitRule | null): Draft =>
  r ? { kind: r.kind, n: r.n === null ? "" : String(r.n), percent: String(r.percent), windowDays: r.windowDays === null ? "" : String(r.windowDays) } : { kind: "nth_in_month", n: "", percent: "", windowDays: "" };

/** Lo que se manda: solo el número de los de visitas y solo el margen del cumpleaños; vacío = 0 (el servidor lo rechaza con su mensaje). */
const toInput = (id: string | null, d: Draft) => ({
  id,
  kind: d.kind,
  n: d.kind === "birthday" || d.n === "" ? null : Number(d.n),
  percent: d.percent === "" ? 0 : Number(d.percent),
  windowDays: d.kind !== "birthday" || d.windowDays === "" ? null : Number(d.windowDays),
});

const digits = (value: string) => value.replace(/\D/g, "").slice(0, 3);

/** El formulario, sin estado propio: así se dibuja cada estado (nuevo, edición, errores, guardando) en las pruebas. */
export function BenefitFormView({
  title,
  isNew,
  draft,
  errors,
  pending,
  netError,
  dirty,
  onChange,
  onSave,
  onCancel,
}: {
  title: string;
  isNew: boolean;
  draft: Draft;
  errors: Errors;
  pending: boolean;
  netError: GuardedError | null;
  dirty: boolean;
  onChange: (patch: Partial<Draft>) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const ids = { n: useId(), percent: useId(), window: useId() };
  const birthday = draft.kind === "birthday";
  return (
    <Plate className="flex flex-col gap-4 p-5" aria-label={title}>
      <h3 className="text-[18px] font-bold">{title}</h3>
      {isNew ? (
        <Segmented label="Tipo de beneficio" options={KIND_OPTIONS} value={draft.kind} onChange={(kind) => onChange({ kind: kind as BenefitKind })} />
      ) : (
        <div className="flex flex-col gap-1">
          <span className="text-[15px] font-bold">Tipo</span>
          <p className="text-[17px]">{KIND_NAME[draft.kind]}</p>
          <p className="text-[14px] text-tinta-suave">El tipo no se puede cambiar. Para otro tipo, agregá otro beneficio.</p>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {birthday ? (
          <div className="flex flex-col gap-1">
            <Field label="Días de margen" hint="De 0 a 7, antes y después del cumpleaños.">
              <TextInput inputMode="numeric" maxLength={3} aria-describedby={ids.window} aria-invalid={errors.window ? true : undefined} value={draft.windowDays} onChange={(e) => onChange({ windowDays: digits(e.target.value) })} />
            </Field>
            <FieldError id={ids.window}>{errors.window}</FieldError>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <Field label="Número de corte" hint="De 1 a 20.">
              <TextInput inputMode="numeric" maxLength={3} aria-describedby={ids.n} aria-invalid={errors.n ? true : undefined} value={draft.n} onChange={(e) => onChange({ n: digits(e.target.value) })} />
            </Field>
            <FieldError id={ids.n}>{errors.n}</FieldError>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <Field label="Descuento (%)" hint="De 1 a 100.">
            <TextInput inputMode="numeric" maxLength={3} aria-describedby={ids.percent} aria-invalid={errors.percent ? true : undefined} value={draft.percent} onChange={(e) => onChange({ percent: digits(e.target.value) })} />
          </Field>
          <FieldError id={ids.percent}>{errors.percent}</FieldError>
        </div>
      </div>
      <SaveBar label={isNew ? "Agregar" : "Guardar cambios"} pending={pending} saved={false} dirty={dirty} error={errors.form} netError={netError} onSave={onSave} />
      <Button variant="texto" className="self-start text-tinta" onClick={onCancel} disabled={pending}>
        Cancelar
      </Button>
    </Plate>
  );
}

function BenefitEditor({ rule, onDone }: { rule: BenefitRule | null; onDone: (savedText: string | null) => void }) {
  const initial = toDraft(rule);
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<Errors>({});
  const { pending, error: netError, run } = useGuardedAction();
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useUnsavedGuard(`beneficio-${rule?.id ?? "nuevo"}`, dirty);
  const title = rule ? `Editar ${benefitLabel(rule.kind, rule.n)}` : "Beneficio nuevo";

  return (
    <BenefitFormView
      title={title}
      isNew={!rule}
      draft={draft}
      errors={errors}
      pending={pending}
      netError={netError}
      dirty={dirty}
      onChange={(patch) => {
        setDraft({ ...draft, ...patch });
        setErrors({});
      }}
      onCancel={() => onDone(null)}
      onSave={() =>
        run(async (call) => {
          const input = toInput(rule?.id ?? null, draft);
          const r: SaveResult = await call(() => saveBenefitAction(input));
          if (r.ok) onDone(`${rule ? "Guardaste" : "Agregaste"} ${benefitLabel(draft.kind, input.n)}.`);
          else setErrors(r.errors);
        })
      }
    />
  );
}

// ── Tarjetas y sección ────────────────────────────────────────────────────────────────────────────────────────────────

/** Una tarjeta: nombre, descuento, chip Activo/Apagado (ícono y palabra), Editar y Apagar/Encender (RF-1, RF-3). */
export function BenefitCard({
  rule,
  pending,
  error,
  onEdit,
  onToggle,
}: {
  rule: BenefitRule;
  pending: boolean;
  error?: string;
  onEdit: () => void;
  onToggle: () => void;
}) {
  const label = benefitLabel(rule.kind, rule.n);
  return (
    <Plate className="flex flex-col gap-3 px-5 py-4">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="text-[18px] font-bold">{label}</p>
          <p className="text-[15px] text-tinta-suave">{benefitDetail(rule)}</p>
        </div>
        {rule.active ? (
          <Chip tone="ok" icon={Check}>
            Activo
          </Chip>
        ) : (
          <Chip tone="neutro" icon={Minus}>
            Apagado
          </Chip>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secundario" className="px-3" disabled={pending} onClick={onEdit} aria-label={`Editar ${label}`}>
          <Pencil aria-hidden size={18} strokeWidth={2.5} /> Editar
        </Button>
        <Button variant="secundario" className="px-3" disabled={pending} onClick={onToggle} aria-label={`${rule.active ? "Apagar" : "Encender"} ${label}`}>
          <Power aria-hidden size={18} strokeWidth={2.5} />
          {rule.active ? "Apagar" : "Encender"}
        </Button>
      </div>
      {error ? <FormAlert title="No se guardó">{error}</FormAlert> : null}
    </Plate>
  );
}

/** RF-1 a RF-6: los beneficios de fidelidad que Colo enciende, apaga y edita. Un beneficio no se borra. */
export function BenefitsSection({ rules, services }: { rules: BenefitRule[]; services: AdminService[] }) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [toggleError, setToggleError] = useState<{ id: string; text: string } | null>(null);
  const { pending, error: netError, run } = useGuardedAction();
  const sorted = sortBenefits(rules);
  const worst = worstCase(rules, services);
  const total = activeTotal(rules); // un activo siempre tiene de 1 a 100 %: 0 es que no hay ninguno
  const done = (text: string | null) => {
    setEditing(null);
    if (text) setMessage(text);
  };

  const toggle = (rule: BenefitRule) =>
    run(async (call) => {
      setMessage(null);
      setToggleError(null);
      const r = await call(() => setBenefitActiveAction(rule.id, !rule.active));
      const label = benefitLabel(rule.kind, rule.n);
      if (r.ok) setMessage(`${rule.active ? "Apagaste" : "Encendiste"} ${label}.`);
      else setToggleError({ id: rule.id, text: Object.values(r.errors).join(" ") });
    });

  return (
    <div className="flex flex-col gap-4">
      {message ? (
        <p role="status" className="rounded-[var(--radius-control)] bg-ok-fondo px-4 py-3 font-bold text-ok">
          {message}
        </p>
      ) : null}
      <GuardedAlert error={netError} />

      {sorted.length === 0 ? (
        <Plate className="px-5 py-4">
          <p className="font-bold">Todavía no hay beneficios. Agregá el primero.</p>
        </Plate>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Beneficios">
          {sorted.map((rule) => (
            <li key={rule.id}>
              {editing === rule.id ? (
                <BenefitEditor rule={rule} onDone={done} />
              ) : (
                <BenefitCard
                  rule={rule}
                  pending={pending}
                  error={toggleError?.id === rule.id ? toggleError.text : undefined}
                  onEdit={() => (setEditing(rule.id), setMessage(null), setToggleError(null))}
                  onToggle={() => toggle(rule)}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      {total > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="font-bold">{`Los beneficios activos suman ${total} %.`}</p>
          {worst ? (
            <p>{`Si un mismo corte cumple todos a la vez, el descuento llega a ${total} %: un ${worst.serviceName} de ${formatPesos(worst.baseCents)} sale ${formatPesos(worst.finalCents)}.`}</p>
          ) : null}
          <p className="text-tinta-suave">Si un turno cumple varios, los descuentos se suman.</p>
        </div>
      ) : null}

      {editing === "new" ? (
        <BenefitEditor rule={null} onDone={done} />
      ) : (
        <Button variant="secundario" className="self-start" onClick={() => (setEditing("new"), setMessage(null), setToggleError(null))}>
          <Plus aria-hidden size={20} strokeWidth={2.5} /> Agregar beneficio
        </Button>
      )}
    </div>
  );
}
