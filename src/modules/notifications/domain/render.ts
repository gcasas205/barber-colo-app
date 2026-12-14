import { daysBetween, formatMinute, formatPesos, formatWeekdayDay, localDateOf, minuteOfDayOf } from "@/shared/kernel";
import type { NoticeAudience, NoticeData, NoticeKind } from "./notice";

/** Largos máximos (los `check` de `app.notifications`). */
export const NOTICE_LIMITS = { title: 80, body: 240 } as const;

type Text = { title: string; body: string };

/** "hoy", "mañana" o "el jueves 17", según el día de Buenos Aires de cada instante (RNF-6, casos 16 y 17). */
export function relativeDay(start: Date, now: Date): string {
  const day = localDateOf(start);
  const days = daysBetween(localDateOf(now), day);
  if (days === 0) return "hoy";
  if (days === 1) return "mañana";
  return `el ${formatWeekdayDay(day)}`;
}

function need<K extends keyof NoticeData>(kind: NoticeKind, d: NoticeData, field: K): Exclude<NoticeData[K], undefined> {
  const value = d[field];
  if (value === undefined) throw new Error(`Aviso ${kind} sin ${field}`);
  return value as Exclude<NoticeData[K], undefined>;
}

/** Solo el nombre de pila, sin la marca "(demo)" de los clientes de prueba (RNF-3). */
const first = (name: string) => name.replace(/\(demo\)\s*$/, "").trim().replace(/\s.*$/, "");
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Termina en un solo signo: "me surgió algo" → "me surgió algo."; "¡Listo!" queda igual. */
const sentence = (s: string) => (/[.!?…]$/.test(s) ? s : `${s}.`);
/** "el jueves 17" → "del jueves 17"; "mañana" → "de mañana". */
const from = (day: string) => (day.startsWith("el ") ? `del ${day.slice(3)}` : `de ${day}`);
/** "el viernes 18" → "al viernes 18"; "mañana" → "a mañana". */
const to = (day: string) => (day.startsWith("el ") ? `al ${day.slice(3)}` : `a ${day}`);

/** Recorta por caracteres (no parte un emoji) y marca el corte con "…". */
function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

type Ctx = { kind: NoticeKind; d: NoticeData; now: Date };

const when = (c: Ctx, field: "start" | "fromStart" | "toStart") => {
  const start = need(c.kind, c.d, field);
  return `${relativeDay(start, c.now)} a las ${formatMinute(minuteOfDayOf(start))}`;
};
const person = (c: Ctx) => first(need(c.kind, c.d, "personName"));
const reasonOf = (d: NoticeData) => d.reason?.trim() || null;

/** Avisos a Colo: quién hizo el cambio y de quién es el turno ("Juan … su turno" / "Juan … el turno de Tomi"). */
function actorAndTurn(c: Ctx): { actor: string; turn: string } {
  const holder = c.d.holderName;
  return holder ? { actor: first(holder), turn: `el turno de ${person(c)}` } : { actor: person(c), turn: "su turno" };
}

/** Avisos al cliente: "tu turno" o, si es de una persona a cargo, "el turno de Tomi" (RF-32). */
const yourTurn = (d: NoticeData) => (d.forName ? `el turno de ${first(d.forName)}` : "tu turno");
const late = (d: NoticeData, label: string) => (d.late ? ` (${label})` : "");

const RENDER: Record<NoticeKind, (c: Ctx, audience: NoticeAudience) => Text> = {
  appointment_booked: (c) => {
    const service = need(c.kind, c.d, "serviceName");
    const holder = c.d.holderName;
    const body = holder
      ? `${first(holder)} reservó ${service} para ${person(c)}, ${when(c, "start")}.`
      : `${person(c)} reservó ${service} para ${when(c, "start")}.`;
    return { title: "Nuevo turno", body };
  },
  appointment_cancelled: (c, audience) => {
    if (audience === "barber") {
      const { actor, turn } = actorAndTurn(c);
      return { title: "Turno cancelado", body: `${actor} canceló ${turn} ${from(when(c, "start"))}${late(c.d, "cancelación tarde")}.` };
    }
    const reason = reasonOf(c.d);
    const head = `${capitalize(yourTurn(c.d))} ${from(when(c, "start"))}`;
    return {
      title: `Colo canceló ${yourTurn(c.d)}`,
      body: `${reason ? `${head}: ${sentence(reason)}` : `${head} se canceló.`} Tocá para elegir otro horario.`,
    };
  },
  appointment_rescheduled: (c, audience) => {
    if (audience === "barber") {
      const { actor, turn } = actorAndTurn(c);
      const change = `${from(when(c, "fromStart"))} ${to(when(c, "toStart"))}`;
      return { title: "Turno cambiado", body: `${actor} pasó ${turn} ${change}${late(c.d, "cambio tarde")}.` };
    }
    const reason = reasonOf(c.d);
    const head = `Ahora es ${when(c, "toStart")}`;
    return { title: `Colo cambió ${yourTurn(c.d)}`, body: reason ? `${head}: ${sentence(reason)}` : `${head}.` };
  },
  appointment_booked_by_barber: (c) => ({
    title: c.d.forName ? `Colo le anotó un turno a ${first(c.d.forName)}` : "Colo te anotó un turno",
    body: `${need(c.kind, c.d, "serviceName")}, ${when(c, "start")}. Precio: ${formatPesos(need(c.kind, c.d, "priceCents"))}.`,
  }),
  customer_linked: (c) => ({ title: "Cliente vinculado", body: `${person(c)} creó su cuenta y quedó vinculado.` }),
  action_result: (c) => ({ title: "Listo", body: sentence(need(c.kind, c.d, "resultText")) }),
  test: () => ({ title: "Avisos activados", body: "Así te vamos a avisar de tus turnos." }),
};

/**
 * Título y texto de un aviso, en español rioplatense y con mayúscula solo al inicio (RF-32, RNF-6). Los textos de
 * avisos viven solo acá: las specs pasan datos. Falla si falta un dato que el texto necesita.
 */
export function renderNotice(kind: NoticeKind, audience: NoticeAudience, data: NoticeData, now: Date): Text {
  const { title, body } = RENDER[kind]({ kind, d: data, now }, audience);
  return { title: clip(capitalize(title), NOTICE_LIMITS.title), body: clip(capitalize(body), NOTICE_LIMITS.body) };
}
