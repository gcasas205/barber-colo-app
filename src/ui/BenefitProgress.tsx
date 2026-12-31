import Link from "next/link";
import { Check, CheckCheck, CircleDashed, Clock3, Gift } from "lucide-react";
import { buttonClass } from "./Button";
import { Chip } from "./Chip";
import { cx } from "./cx";
import { normalizeCount, Tally } from "./Tally";

/** Cómo se llama lo que se cuenta («corte» / «cortes»). */
export type BenefitUnit = { one: string; many: string };

/** A quién le habla: `cliente` en segunda persona («Te faltan 3 cortes»), `colo` en tercera, para la ficha del cliente. */
export type BenefitAudience = "cliente" | "colo";

type Base = {
  /** Qué beneficio es y cuánto da: «4.º corte del mes · 10 % off». */
  title: string;
  /** Reemplaza la frase de apoyo de siempre (por ejemplo, «Vuelve a empezar el 1 de febrero.»). */
  note?: string;
  /** Menos relleno, para la ficha de Colo. */
  compact?: boolean;
  audience?: BenefitAudience;
  className?: string;
};

/**
 * Beneficio por cantidad (RN-18, RN-19). El estado lo decide quien arma la pantalla (con la regla de negocio): este
 * componente solo lo muestra.
 * - `empty`: sin cortes todavía. `progress`: faltan 2 o más. `next`: falta 1, aplica en el próximo. `used`: ya se usó.
 */
export type CountBenefit = Base & { status: "empty" | "progress" | "next" | "used"; done: number; total: number; unit?: BenefitUnit };

/**
 * Cumpleaños (P-15). `active`: está en su ventana. `scheduled`: todavía falta. `spent`: ya lo usó. `missing`: sin fecha
 * cargada; con `href` (adonde se carga, solo para el cliente) ofrece el enlace.
 * - `stateLabel`: la palabra del estado, si la pantalla la quiere distinta de «Activo esta semana» / «Más adelante»
 *   (la ventana puede durar hasta 15 días: la spec 009 dice «Disponible» y «Pronto»). Con `missing` agrega el chip.
 * - `linkLabel`: el texto del enlace de `missing` («Cargá tu cumpleaños en tu Perfil»).
 */
export type BirthdayBenefit = Base & { status: "active" | "scheduled" | "spent" | "missing"; href?: string; stateLabel?: string; linkLabel?: string };

export type BenefitProgressProps = CountBenefit | BirthdayBenefit;

const DEFAULT_UNIT: BenefitUnit = { one: "corte", many: "cortes" };

const COPY = {
  cliente: {
    empty: (u: BenefitUnit) => `Con tu primer ${u.one} empezás a sumar.`,
    remaining: (n: number, u: BenefitUnit) => (n === 1 ? `Te falta 1 ${u.one}.` : `Te faltan ${n} ${u.many}.`),
    next: (u: BenefitUnit) => `Aplica en tu próximo ${u.one}`,
    used: "Ya lo usaste",
    noBirthday: "Cargá tu cumpleaños",
  },
  colo: {
    empty: (u: BenefitUnit) => `Con su primer ${u.one} empieza a sumar.`,
    remaining: (n: number, u: BenefitUnit) => (n === 1 ? `Le falta 1 ${u.one}.` : `Le faltan ${n} ${u.many}.`),
    next: (u: BenefitUnit) => `Aplica en su próximo ${u.one}`,
    used: "Ya lo usó",
    noBirthday: "Todavía no cargó su cumpleaños.",
  },
} as const;

const NOTE = "text-[15px] text-tinta-suave";

const isBirthday = (p: BenefitProgressProps): p is BirthdayBenefit =>
  p.status === "active" || p.status === "scheduled" || p.status === "spent" || p.status === "missing";

/**
 * Progreso de un beneficio de fidelización: título, cifra («3 de 4»), casilleros con el premio al final y una
 * frase de estado. Todo estado lleva ícono y palabra; el color nunca va solo. Sin color de marca en los datos: lo
 * hecho es `--progreso` (esmalte en claro, azul claro en oscuro). La barra tiene su texto alternativo
 * («Progreso: 3 de 4 cortes») y la cifra visible se oculta a los lectores para no repetirlo.
 */
export function BenefitProgress(props: BenefitProgressProps) {
  const { title, note, compact = false, audience = "cliente", className } = props;
  const copy = COPY[audience];
  const frame = cx("flex flex-col gap-2", compact ? "px-4 py-3" : "px-5 py-4", className);
  const titleClass = "min-w-0 break-words font-bold";

  if (isBirthday(props)) {
    const link = props.status === "missing" && audience === "cliente" ? props.href : undefined;
    return (
      <div className={frame}>
        <div className="flex items-start gap-3">
          <Gift aria-hidden size={22} strokeWidth={2.25} className="mt-0.5 shrink-0 text-progreso" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <p className={titleClass}>{title}</p>
            {props.status === "active" ? (
              <Chip tone="ok" icon={Check} className="self-start">
                {props.stateLabel ?? "Activo esta semana"}
              </Chip>
            ) : null}
            {props.status === "scheduled" ? (
              <Chip tone="neutro" icon={Clock3} className="self-start">
                {props.stateLabel ?? "Más adelante"}
              </Chip>
            ) : null}
            {props.status === "spent" ? (
              <Chip tone="neutro" icon={CheckCheck} className="self-start">
                {props.stateLabel ?? "Usado"}
              </Chip>
            ) : null}
            {props.status === "missing" && props.stateLabel ? (
              <Chip tone="neutro" icon={CircleDashed} className="self-start">
                {props.stateLabel}
              </Chip>
            ) : null}
            {props.status === "missing" ? (
              link ? (
                <Link href={link} className={buttonClass("texto", "self-start")}>
                  {props.linkLabel ?? copy.noBirthday}
                </Link>
              ) : (
                <p className={NOTE}>{copy.noBirthday}</p>
              )
            ) : null}
            {note ? <p className={NOTE}>{note}</p> : null}
          </div>
        </div>
      </div>
    );
  }

  const unit = props.unit ?? DEFAULT_UNIT;
  const { done, total } = normalizeCount(props.done, props.total);
  const remaining = total - done;
  const defaultNote = props.status === "empty" ? copy.empty(unit) : props.status === "progress" && remaining >= 1 ? copy.remaining(remaining, unit) : undefined;
  const shownNote = note ?? defaultNote;

  return (
    <div className={frame}>
      <div className="flex items-baseline justify-between gap-3">
        <p className={titleClass}>{title}</p>
        <p aria-hidden className="cifra shrink-0 text-[17px]">{`${done} de ${total}`}</p>
      </div>
      <Tally done={done} total={total} prize label={`Progreso: ${done} de ${total} ${total === 1 ? unit.one : unit.many}`} />
      {props.status === "next" ? (
        <Chip tone="ok" icon={Check} className="self-start">
          {copy.next(unit)}
        </Chip>
      ) : null}
      {props.status === "used" ? (
        <Chip tone="neutro" icon={CheckCheck} className="self-start">
          {copy.used}
        </Chip>
      ) : null}
      {shownNote ? <p className={NOTE}>{shownNote}</p> : null}
    </div>
  );
}
