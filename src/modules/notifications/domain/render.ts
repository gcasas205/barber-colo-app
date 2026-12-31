import { daysBetween, formatMinute, formatPesos, formatWeekdayDay, localDateOf, minuteOfDayOf, monthName } from "@/shared/kernel";
import type { NoticeAudience, NoticeBenefit, NoticeData, NoticeKind } from "./notice";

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

// Spec 007.
const hourOf = (instant: Date) => `las ${formatMinute(minuteOfDayOf(instant))}`;
const started = (c: Ctx) => c.now.getTime() >= need(c.kind, c.d, "start").getTime();
const turns = (n: number) => `${n} ${n === 1 ? "turno" : "turnos"}`;

/** Avisos a Colo: "las 16:00" si es hoy; si no, "las 00:15 de mañana" o "las 10:00 del sábado 5". */
function barberHour(c: Ctx): string {
  const start = need(c.kind, c.d, "start");
  const day = relativeDay(start, c.now);
  return day === "hoy" ? hourOf(start) : `${hourOf(start)} ${from(day)}`;
}

/** Avisos a Colo de la 007: "Juan" + "las 16:00", o con persona a cargo "Juan" + "el turno de Tomi de las 16:00". */
function whoAndWhen(c: Ctx): { who: string; what: string } {
  const holder = c.d.holderName;
  return holder ? { who: first(holder), what: `el turno de ${person(c)} de ${barberHour(c)}` } : { who: person(c), what: barberHour(c) };
}

/** Pregunta a Colo si todavía puede decidir; si el turno ya empezó, solo avisa (RF-19). */
const askOrStarted = (c: Ctx, question: string) => (started(c) ? "El turno ya empezó." : question);

function unreachableOf(count: number, unreachable: number): string {
  if (unreachable === 0) return "";
  if (unreachable === 1) return count === 1 ? " Es de un cliente sin avisos." : " 1 es de un cliente sin avisos.";
  return ` ${unreachable} son de clientes sin avisos.`;
}

// Spec 008.
/** "Tu turno del …" / "El turno de Tomi del …" (avisos al cliente). */
const yourTurnAt = (c: Ctx) => `${capitalize(yourTurn(c.d))} ${from(when(c, "start"))}`;

function noShowRecorded(c: Ctx): Text {
  const count = need(c.kind, c.d, "count");
  const forName = c.d.forName ? first(c.d.forName) : null;
  const head = `Registramos la falta en ${yourTurn(c.d)} ${from(when(c, "start"))}${count > 1 ? ` (van ${count} seguidas)` : ""}.`;
  if (count < 3) {
    return {
      title: forName ? `${forName} faltó a su turno` : "Faltaste a tu turno",
      body: `${head} ${forName ? "Si llega a 3 faltas seguidas, sus" : "Si llegás a 3 faltas seguidas, tus"} próximas reservas las tiene que aprobar Colo.`,
    };
  }
  return {
    title: forName ? `Las reservas de ${forName} las aprueba Colo` : "Tus reservas las aprueba Colo",
    body: `${head} Desde ahora, ${forName ? "sus" : "tus"} reservas las tiene que aprobar Colo. Cuando ${forName ? "venga" : "vengas"} a un turno, vuelve todo a la normalidad.`,
  };
}

// Spec 009.
/** "a", "a y b", "a, b y c". */
const listOf = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`);

/** "4.º corte de enero (10 %)", "corte n.º 10 (15 %)": el mes sale del día local del turno marcado. */
function benefitReason(c: Ctx, b: NoticeBenefit): string {
  if (b.kind === "birthday") return `cumpleaños (${b.percent} %)`;
  if (b.n === null) throw new Error(`Aviso ${c.kind} con un beneficio sin n`);
  const what = b.kind === "nth_in_month" ? `${b.n}.º corte de ${monthName(localDateOf(need(c.kind, c.d, "start")))}` : `corte n.º ${b.n}`;
  return `${what} (${b.percent} %)`;
}

/** RF-33: al titular nombrando a la persona si es a cargo ("su"); si no, "tu". */
function benefitNextCut(c: Ctx): Text {
  const percent = need(c.kind, c.d, "percent");
  const benefits = need(c.kind, c.d, "benefits");
  if (benefits.length === 0) throw new Error(`Aviso ${c.kind} sin benefits`);
  const forName = c.d.forName ? first(c.d.forName) : null;
  const reasons = benefits.map((b) => `${forName ? "su" : "tu"} ${benefitReason(c, b)}`);
  return {
    title: forName ? `El próximo corte de ${forName} tiene ${percent} % de descuento` : `Tu próximo corte tiene ${percent} % de descuento`,
    body: `Por ${listOf(reasons)}. Tocá para reservar.`,
  };
}

/** RF-35: el día sale de `windowEnd` (un LocalDate: el último día de la ventana), nunca de un instante. */
function birthdayWeek(c: Ctx): Text {
  const percent = need(c.kind, c.d, "percent");
  const until = formatWeekdayDay(need(c.kind, c.d, "windowEnd"));
  const forName = c.d.forName ? first(c.d.forName) : null;
  return {
    title: forName ? `El cumpleaños de ${forName} tiene descuento` : "Tu cumpleaños tiene descuento",
    body: `${forName ? `El corte de ${forName}` : "Tu corte"} tiene ${percent} % de descuento hasta el ${until}. Tocá para reservar.`,
  };
}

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
  // 005, RF-18 (2026-12-25): el celular no se verifica, así que Colo decide si es la misma persona.
  customer_linked: (c) => ({
    title: "Una cuenta nueva necesita tu OK",
    body: `${first(need(c.kind, c.d, "accountName"))} creó su cuenta con el celular de ${person(c)}. ¿Es la misma persona? Decilo en Clientes.`,
  }),
  action_result: (c) => ({ title: "Listo", body: sentence(need(c.kind, c.d, "resultText")) }),
  test: () => ({ title: "Avisos activados", body: "Así te vamos a avisar de tus turnos." }),
  appointment_reminder: (c) => {
    const day = relativeDay(need(c.kind, c.d, "start"), c.now);
    return {
      title: c.d.forName ? `${day} ${first(c.d.forName)} tiene turno` : `${day} tenés turno`,
      body: `${need(c.kind, c.d, "serviceName")}, ${when(c, "start")}. Precio: ${formatPesos(need(c.kind, c.d, "priceCents"))}. Si no podés venir, cancelalo desde acá.`,
    };
  },
  confirmation_request: (c) => ({
    title: `¿Confirmás ${yourTurn(c.d)} ${from(when(c, "start"))}?`,
    body: `${need(c.kind, c.d, "serviceName")} con Colo. Tenés hasta ${hourOf(need(c.kind, c.d, "until"))} para confirmar.`,
  }),
  appointment_released: (c) => ({
    title: `Colo liberó ${yourTurn(c.d)} ${from(when(c, "start"))}`,
    body: "No lo confirmaste a tiempo. Si querés, elegí otro horario.",
  }),
  appointment_confirmed: (c) => {
    const { who, what } = whoAndWhen(c);
    return { title: `${who} confirmó ${what}`, body: sentence(need(c.kind, c.d, "serviceName")) };
  },
  appointment_unconfirmed: (c) => {
    const { who, what } = whoAndWhen(c);
    const service = sentence(need(c.kind, c.d, "serviceName"));
    return { title: `${who} no confirmó ${what}`, body: `${service} ${askOrStarted(c, "¿Lo mantenés o liberás el horario?")}` };
  },
  late_confirmation: (c) => {
    const { who, what } = whoAndWhen(c);
    return { title: `${who} confirmó tarde ${what}`, body: `Dice que va igual. ${askOrStarted(c, "¿Lo mantenés?")}` };
  },
  daily_summary: (c) => {
    const count = need(c.kind, c.d, "count");
    const firstAt = hourOf(need(c.kind, c.d, "start"));
    const head = count === 1 ? `Es a ${firstAt}.` : `El primero a ${firstAt}.`;
    return { title: `Hoy tenés ${turns(count)}`, body: `${head}${unreachableOf(count, need(c.kind, c.d, "unreachableCount"))}` };
  },
  unreachable_tomorrow: (c) => {
    const n = need(c.kind, c.d, "unreachableCount");
    return {
      title: `Mañana tenés ${turns(n)} ${n === 1 ? "de un cliente" : "de clientes"} sin avisos`,
      body: `${n === 1 ? "Mandale" : "Mandales"} el recordatorio por WhatsApp.`,
    };
  },
  no_show_recorded: noShowRecorded,
  approval_requested: (c) => {
    const service = need(c.kind, c.d, "serviceName");
    const faltas = `${need(c.kind, c.d, "count")} faltas seguidas`;
    const holder = c.d.holderName;
    const body = holder
      ? `${first(holder)} pidió ${service} para ${person(c)} (${faltas}), ${when(c, "start")}.`
      : `${person(c)} (${faltas}) pidió ${service} para ${when(c, "start")}.`;
    return { title: "Turno por aprobar", body };
  },
  booking_approved: (c) => ({ title: `Colo aprobó ${yourTurn(c.d)}`, body: `${yourTurnAt(c)} quedó reservado.` }),
  booking_rejected: (c) => {
    const reason = reasonOf(c.d);
    const head = `${yourTurnAt(c)} no quedó reservado`;
    return {
      title: `Colo no pudo aceptar ${yourTurn(c.d)}`,
      body: `${reason ? `${head}: ${sentence(reason)}` : `${head}.`} Tocá para elegir otro horario.`,
    };
  },
  booking_expired: (c) => ({ title: `Colo no llegó a aprobar ${yourTurn(c.d)}`, body: `${yourTurnAt(c)} se canceló. Elegí otro horario.` }),
  benefit_next_cut: benefitNextCut,
  birthday_week: birthdayWeek,
};

/**
 * Título y texto de un aviso, en español rioplatense y con mayúscula solo al inicio (RF-32, RNF-6). Los textos de
 * avisos viven solo acá: las specs pasan datos. Falla si falta un dato que el texto necesita.
 */
export function renderNotice(kind: NoticeKind, audience: NoticeAudience, data: NoticeData, now: Date): Text {
  const { title, body } = RENDER[kind]({ kind, d: data, now }, audience);
  return { title: clip(capitalize(title), NOTICE_LIMITS.title), body: clip(capitalize(body), NOTICE_LIMITS.body) };
}
