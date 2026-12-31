import { Info } from "lucide-react";
import {
  benefitLabel,
  progressFromSnapshot,
  type BenefitProgress as Progress,
  type BenefitsSnapshot,
} from "@/modules/pricing";
import { dayOfMonth, formatWeekdayDay, localDate, localDateOf, monthName, type LocalDate } from "@/shared/kernel";
import { BenefitProgress, type BenefitProgressProps } from "@/ui/BenefitProgress";
import { Plate } from "@/ui/Plate";

/** Una persona de la cuenta, tal como la nombra la pantalla (Inicio ya la tiene: `Person`). */
export type BenefitsPerson = { customerId: string; name: string; isSelf: boolean };

/** Quien mira: el cliente (segunda persona para sí mismo) o Colo en la ficha (tercera persona, sin enlaces). */
type Audience = "cliente" | "colo";

const PROFILE = "/perfil";
const GUEST_NOTE = "Como invitado no sumás cortes. Creá tu cuenta para empezar.";

/** El 1.º del mes siguiente a `today`, sin `Date` ni zona (skill fechas-locales). */
function nextMonthStart(today: LocalDate): LocalDate {
  const [y, m] = today.split("-").map(Number) as [number, number];
  return localDate(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`);
}

const dayMonth = (d: LocalDate) => `${dayOfMonth(d)} de ${monthName(d)}`;

/** «del 9 al 15 de marzo», «del 30 de diciembre al 5 de enero» o, con margen 0, «el 12 de marzo». */
function windowText(from: LocalDate, to: LocalDate): string {
  if (from === to) return `el ${dayMonth(to)}`;
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  return `del ${sameMonth ? dayOfMonth(from) : dayMonth(from)} al ${dayMonth(to)}`;
}

type Ctx = { name: string; third: boolean; audience: Audience; today: LocalDate; lifetimeTotal: number };

/**
 * Cada beneficio del dominio como fila de `BenefitProgress`. Los números y el estado los decide el dominio
 * (`progressFromSnapshot`); acá solo se eligen las palabras (RF-27 a RF-29). El cumpleaños no lleva barra (S-10).
 */
function rowOf(p: Progress, c: Ctx): BenefitProgressProps {
  const audience = c.third ? "colo" : "cliente";
  if (p.kind === "birthday") return birthdayRow(p, c, audience);

  const title = `${benefitLabel(p.kind, p.n)} · ${p.percent} % de descuento`;
  // «del mes» se cuenta en el mes en curso: el texto lo dice. El otro cuenta desde siempre.
  const unit = p.kind === "nth_in_month" ? { unit: { one: "corte este mes", many: "cortes este mes" } } : {};
  const common = { title, audience, total: p.n, done: p.done, ...unit } as const;
  // Con 10 cortes hechos de «n.º 10» la cuenta vuelve a 0 de 10, pero ya empezó: «Te faltan 10 cortes», no «con tu primer corte».
  const empty = p.kind === "nth_in_month" ? p.done === 0 : c.lifetimeTotal === 0;
  if (p.state === "next_has_discount") {
    const note = c.third ? `El próximo corte de ${c.name} tiene ${p.percent} % de descuento.` : `Tu próximo corte tiene ${p.percent} % de descuento.`;
    return { ...common, status: "next", note };
  }
  if (p.kind === "nth_in_month" && p.state === "completed") {
    const again = `Vuelve a empezar el ${dayMonth(nextMonthStart(c.today))}.`;
    const done = c.third ? `${c.name} completó los ${p.n} cortes de este mes.` : `Completaste los ${p.n} cortes de este mes.`;
    return { ...common, status: "progress", note: `${done} ${again}` };
  }
  return { ...common, status: empty ? "empty" : "progress" };
}

function birthdayRow(p: Extract<Progress, { kind: "birthday" }>, c: Ctx, audience: Audience): BenefitProgressProps {
  const common = { title: `${benefitLabel("birthday", null)} · ${p.percent} % de descuento`, audience } as const;
  const who = c.third ? `El corte de ${c.name}` : "Tu corte";
  if (p.state === "no_birthday") {
    // El enlace es para quien lo carga: el cliente, para sí. Una persona a cargo se carga también en el Perfil del titular.
    return c.third
      ? { ...common, status: "missing", stateLabel: "Sin cargar", ...(c.audience === "cliente" ? { note: "Podés cargarlo en tu Perfil." } : {}) }
      : { ...common, status: "missing", stateLabel: "Sin cargar", href: PROFILE, linkLabel: "Cargá tu cumpleaños en tu Perfil" };
  }
  if (p.state === "used") {
    return { ...common, status: "spent", stateLabel: "Usado", note: c.third ? `${c.name} ya usó el descuento de este cumpleaños.` : "Ya usaste el descuento de este cumpleaños." };
  }
  if (p.state === "in_window") {
    return { ...common, status: "active", stateLabel: "Disponible", note: `${who} tiene ${p.percent} % de descuento hasta el ${formatWeekdayDay(p.to!)}.` };
  }
  const own = c.third ? `El corte de cumpleaños de ${c.name}` : "Tu corte de cumpleaños";
  return { ...common, status: "scheduled", stateLabel: "Pronto", note: `${own} tiene ${p.percent} % de descuento ${windowText(p.from!, p.to!)}.` };
}

/**
 * ¿La tarjeta va a dibujar algo? Inicio la usa para repartir el ancho: con tarjeta, el turno queda a la izquierda y los beneficios
 * a la derecha (DESIGN.md: «inicio del cliente: turno | beneficios»); sin ella, las chapas ocupan todo el ancho como siempre.
 */
export function benefitsVisible(snapshot: BenefitsSnapshot | null, people: BenefitsPerson[], guest = false): boolean {
  if (!snapshot || snapshot.rules.length === 0) return false;
  return guest || people.some((p) => snapshot.people.some((x) => x.customerId === p.customerId));
}

/**
 * Spec 009, T6 (RF-27 a RF-31): «Tus beneficios». Por persona de la cuenta (con su nombre si hay más de una), una fila por
 * beneficio activo con `BenefitProgress`; la fila de cumpleaños es un estado con ícono y palabra. La tarjeta cuenta con la
 * foto que ya trajo la pantalla y el `now` que la pantalla renueva: el 1.º del mes a las 00:00 la barra del mes da «0 de N»
 * sin pedir nada al servidor (RF-30).
 *
 * - Sin foto (la lectura falló) o sin beneficios activos: nada, tampoco al invitado (RF-31, caso 28).
 * - Un invitado (`guest`) con beneficios activos ve solo la nota, sin barras (caso 32).
 * - No lleva botones: Inicio ya tiene su único botón rojo.
 * - `audience="colo"` es para la ficha del cliente (T7): tercera persona y sin enlaces.
 */
export function BenefitsCard({
  snapshot,
  people,
  now,
  guest = false,
  audience = "cliente",
  title = "Tus beneficios",
}: {
  snapshot: BenefitsSnapshot | null;
  people: BenefitsPerson[];
  now: Date;
  guest?: boolean;
  audience?: Audience;
  title?: string;
}) {
  if (!benefitsVisible(snapshot, people, guest) || !snapshot) return null;
  const today = localDateOf(now);

  const groups = guest
    ? []
    : people.flatMap((person) => {
        const lifetimeTotal = snapshot.people.find((x) => x.customerId === person.customerId)?.summary.lifetimeTotal ?? 0;
        const rows = progressFromSnapshot(snapshot, person.customerId, now).map((p) =>
          rowOf(p, { name: person.name, third: !person.isSelf || audience === "colo", audience, today, lifetimeTotal }),
        );
        return rows.length > 0 ? [{ person, rows }] : [];
      });
  if (!guest && groups.length === 0) return null;

  return (
    <section aria-labelledby="titulo-beneficios" className="flex flex-col gap-3">
      <h2 id="titulo-beneficios" className="text-[20px] font-bold">
        {title}
      </h2>
      {guest ? (
        <Plate className="flex items-start gap-3 p-5">
          <Info aria-hidden size={22} strokeWidth={2.25} className="mt-0.5 shrink-0 text-progreso" />
          <p>{GUEST_NOTE}</p>
        </Plate>
      ) : (
        groups.map(({ person, rows }) => (
          <div key={person.customerId} className="flex flex-col gap-2">
            {groups.length > 1 ? <h3 className="text-[17px] font-bold">{person.isSelf ? "Vos" : person.name}</h3> : null}
            <Plate className="flex flex-col divide-y divide-linea">
              {rows.map((row, i) => (
                <BenefitProgress key={i} {...row} />
              ))}
            </Plate>
          </div>
        ))
      )}
    </section>
  );
}
