import { consecutiveNoShows, eligibility } from "@/modules/conduct";
import type { Actor } from "@/modules/identity";
import type { NotifyInput } from "@/modules/notifications";
import type { Interval, WeeklyRange } from "@/modules/schedule";
import { localDateOf } from "@/shared/kernel";
import { isMarkable } from "../domain/attendance";
import { DEADLINE_STATUSES, isActiveStatus } from "../domain/policy";
import { FRESH_MARKS, type AgendaItem, type Appointment, type AppointmentEvent, type AppointmentsDeps, type AppointmentsTx, type BarberNotice, type LinkIssuer, type ServiceInfo, type Settlement } from "./ports";

/** Lo que Colo hizo y el cliente ve en su pantalla (RF-20 de la 004, RF-18 de la 007). */
const NOTICE_KINDS = new Set<AppointmentEvent["kind"]>(["cancelled", "rescheduled", "released"]);

/** Doble de test de Turnos (en memoria), con las mismas garantías que la base. Lo usan los tests de casos de uso. */
export const at = (hhmm: string, day = "2026-11-25") => new Date(`${day}T${hhmm}:00-03:00`);
const ranges: WeeklyRange[] = [1, 2, 3, 4, 5, 6].flatMap((d) => [
  { weekday: d as WeeklyRange["weekday"], opensAt: 600, closesAt: 780 },
  { weekday: d as WeeklyRange["weekday"], opensAt: 840, closesAt: 1200 },
]);
// Spec 009 (D-10): solo Corte y Completo suman para beneficios. "Viejo" está desactivado pero sumaba cuando se reservó (caso 34).
export const services: ServiceInfo[] = [
  { id: "1", name: "Corte", durationMinutes: 30, priceCents: 1_800_000, active: true, countsForBenefits: true },
  { id: "2", name: "Completo", durationMinutes: 30, priceCents: 2_000_000, active: true, countsForBenefits: true },
  { id: "3", name: "Claritos", durationMinutes: 120, priceCents: 7_000_000, active: true, countsForBenefits: false },
  { id: "9", name: "Viejo", durationMinutes: 30, priceCents: 100, active: false, countsForBenefits: true },
];

const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;
const DAY = 86_400_000;

/**
 * Spec 009: sin descuentos, sin avisos de próximo corte y la visita suma si el servicio suma. Los tests de beneficios pasan su
 * propio `settle` (el caso de uso real de Precios sobre su doble en memoria: Turnos no importa Precios).
 */
const noDiscount: AppointmentsTx["settle"] = async (q) => ({
  basePriceCents: q.basePriceCents,
  discountCents: 0,
  finalPriceCents: q.basePriceCents,
  discounts: [],
  countsForBenefits: q.countsForBenefits,
  birthdayYear: null,
  nextCut: [],
});

/** Turnos en memoria, con la misma garantía que la restricción de exclusión de la base. */
export function memory(opts: { settle?: AppointmentsTx["settle"] } = {}) {
  const state = {
    appts: [] as Appointment[],
    events: [] as (AppointmentEvent & { id: string; seen?: Date })[],
    blocks: [] as Interval[],
    seen: new Map<string, Map<string, Date>>(),
    /** Spec 005: origen y enlace (nonce y hash) de cada turno. */
    origin: new Map<string, "customer" | "barber">(),
    links: new Map<string, { nonce: Uint8Array; hash: Uint8Array }>(),
    /** Clientes vinculados (spec 005) y fallos de enlace por conexión (RF-15). */
    linked: new Set<string>(),
    failures: [] as { ipHash: string; at: Date }[],
    customers: new Map([
      ["c1", { name: "Lucas", nickname: "el de la moto", phone: "+5491138163491", isGuest: false, holderName: null as string | null, account: "u1" as string | null }],
      ["c2", { name: "Ana", nickname: null, phone: "+5491100000000", isGuest: true, holderName: null as string | null, account: null as string | null }],
      // Spec 004b: Tomi, a cargo de Lucas (cuenta u1); Juana, de otra cuenta.
      ["c3", { name: "Tomi", nickname: null, phone: null as string | null, isGuest: false, holderName: "Lucas" as string | null, account: "u1" as string | null }],
      ["c4", { name: "Juana", nickname: null, phone: null as string | null, isGuest: false, holderName: "Otro" as string | null, account: "u9" as string | null }],
    ]),
    config: { stepMinutes: 15, minNoticeMinutes: 30, maxAdvanceDays: 30 },
    /** Spec 007: horas de los avisos y doble del `Notifier` de la 006 (deduplica por `dedupeKey`, RF-23). */
    noticeSettings: { reminderMinute: 1200, dailySummaryMinute: 480 },
    notices: [] as (NotifyInput & { at: Date })[],
    /** Spec 007, reloj: trabajos de día fijo hechos, turnos que reciben avisos, última corrida y turnos que fallan. */
    runs: new Set<string>(),
    reachable: new Set<string>(),
    lastTick: null as Date | null,
    failing: new Set<string>(),
    locked: new Set<string>(),
    /** Spec 008: clientes bloqueados y anticipación para reservas Por aprobar. */
    blockedCustomers: new Set<string>(),
    approvalMinNoticeMinutes: 120,
    /** Spec 009: la liquidación de cada turno Asistió (se borra al pasar a Faltó) y lo que se le pidió a `settle`. */
    settlements: new Map<string, Settlement>(),
    settleCalls: [] as Parameters<AppointmentsTx["settle"]>[0][],
    /** Spec 009 (RF-4): el orden de las operaciones de marcar ("lockScheduleShared", "get:<id>", "service:<id>", "settle", "setMark:<id>"). */
    log: [] as string[],
  };
  const active = (a: Appointment) => isActiveStatus(a.status);
  const marksOf = (c: string) =>
    state.appts
      .filter((a) => a.customerId === c && (a.status === "attended" || a.status === "no_show"))
      .map((a) => ({ start: a.start, outcome: a.status as "attended" | "no_show" }));
  const mark = (id: string, field: "reminderSentAt" | "confirmationRequestedAt", when: Date) => {
    const a = state.appts.find((x) => x.id === id)!;
    if (a[field]) return false;
    a[field] = when;
    return true;
  };
  const bookedBy = (id: string) => state.events.find((e) => e.appointmentId === id && e.kind === "booked" && e.actor === "customer")?.actorUserId ?? null;
  const tx: AppointmentsTx = {
        lockScheduleShared: async () => void state.log.push("lockScheduleShared"),
        lockCustomer: async (id) => state.customers.has(id),
        slotContext: async (range, exclude) => ({
          ranges,
          config: state.config,
          occupations: [...state.blocks, ...state.appts.filter((a) => active(a) && a.id !== exclude)].filter((o) => overlaps(o, range)),
        }),
        service: async (id) => {
          state.log.push(`service:${id}`);
          return services.find((s) => s.id === id) ?? null;
        },
        upcomingFor: async (c, now, by) =>
          state.appts.find((a) => a.customerId === c && active(a) && a.end > now && (!by || bookedBy(a.id) === by)) ?? null,
        bookedBy: async (id) => bookedBy(id),
        get: async (id) => {
          state.log.push(`get:${id}`);
          const a = state.appts.find((x) => x.id === id);
          return a ? { ...a } : null;
        },
        insert: async (a) => {
          if (state.appts.some((x) => active(x) && overlaps(x, a.period))) return "OVERLAP";
          const id = `a${state.appts.length + 1}`;
          const s = services.find((x) => x.id === a.serviceId)!;
          state.origin.set(id, a.origin);
          state.appts.push({ id, customerId: a.customerId, customerName: state.customers.get(a.customerId)!.name, serviceId: a.serviceId, serviceName: s.name, ...a.period, status: a.status, priceCents: a.priceCents, customerReschedules: 0, bookedAt: a.bookedAt, ...FRESH_MARKS(a.bookedAt) });
          return id;
        },
        move: async (id, period, status, n, when) => {
          if (state.appts.some((x) => x.id !== id && active(x) && overlaps(x, period))) return "OVERLAP";
          Object.assign(state.appts.find((x) => x.id === id)!, { ...period, status, customerReschedules: n, ...FRESH_MARKS(when) });
          return "ok";
        },
        setLink: async (id, link) => void state.links.set(id, link),
        clearLink: async (id) => void state.links.delete(id),
        findByLinkHash: async (hash) => {
          const key = Buffer.from(hash).toString("hex");
          const id = [...state.links].find(([, l]) => Buffer.from(l.hash).toString("hex") === key)?.[0];
          if (!id) return null;
          return { id, linked: state.linked.has(state.appts.find((a) => a.id === id)!.customerId) };
        },
        countLinkFailures: async (ipHash, after) => state.failures.filter((f) => f.ipHash === ipHash && f.at > after).length,
        recordLinkFailure: async (ipHash, at) => void state.failures.push({ ipHash, at }),
        lastBarberMove: async (id) => {
          const e = [...state.events].reverse().find((x) => x.appointmentId === id && x.actor === "barber" && x.kind === "rescheduled");
          return e ? { fromStart: e.from!.start, toStart: e.to!.start, reason: e.reason! } : null;
        },
        lastBarberCancel: async (id) => {
          const e = [...state.events].reverse().find((x) => x.appointmentId === id);
          return e && e.actor === "barber" && e.kind === "cancelled" ? e.reason : null;
        },
        linkNonce: async (id) => state.links.get(id)?.nonce ?? null,
        contactFor: async (id) => {
          const c = state.customers.get(id);
          if (!c) return null;
          const holder = c.holderName ? [...state.customers.values()].find((h) => h.name === c.holderName && h.account === c.account) : null;
          return { name: c.name, phone: holder ? holder.phone : c.phone, hasAccount: !c.isGuest, holderName: c.holderName, linked: state.linked.has(id) };
        },
        setStatus: async (id, status) => void (state.appts.find((x) => x.id === id)!.status = status),
        addEvent: async (e) => void state.events.push({ ...e, id: String(state.events.length + 1) }),
        unseenBarberNotice: async (ids, by) => {
          const e = [...state.events]
            .reverse()
            .find((x) => x.actor === "barber" && NOTICE_KINDS.has(x.kind) && !x.seen && ids.includes(state.appts.find((a) => a.id === x.appointmentId)!.customerId) && (!by || bookedBy(x.appointmentId) === by));
          if (!e) return null;
          const a = state.appts.find((x) => x.id === e.appointmentId)!;
          return { eventId: e.id, customerId: a.customerId, customerName: a.customerName, kind: e.kind as BarberNotice["kind"], serviceName: a.serviceName, fromStart: e.from!.start, toStart: e.to?.start ?? null, reason: e.reason! };
        },
        accountMembers: async (account) =>
          [...state.customers.entries()].filter(([, c]) => c.account === account).map(([id, c]) => ({ customerId: id, name: c.name, isHolder: !c.holderName })),
        markNoticeSeen: async (id, _c, when) => void (state.events.find((e) => e.id === id)!.seen = when),
        agenda: async (range) =>
          state.appts
            .filter((a) => overlaps(a, range))
            .map((a): AgendaItem => {
              const last = [...state.events].reverse().find((e) => e.appointmentId === a.id && e.actor === "customer" && e.kind !== "cancelled");
              const { name, nickname, phone, isGuest, holderName } = state.customers.get(a.customerId)!;
              const holderPhone = holderName ? [...state.customers.values()].find((c) => c.name === holderName)?.phone ?? null : null;
              return { ...a, customer: { name, nickname, phone: phone ?? holderPhone, isGuest, holderName }, lastCustomerChangeAt: last?.at ?? null, origin: state.origin.get(a.id) ?? "customer" };
            }),
        agendaSeen: async (u) => new Map(state.seen.get(u) ?? []) as never,
        setAgendaSeen: async (u, day, when) => void state.seen.set(u, new Map(state.seen.get(u) ?? []).set(day, when)),
        noticeSettings: async () => state.noticeSettings,
        setStatusIf: async (id, from, to) => {
          const a = state.appts.find((x) => x.id === id);
          if (a?.status !== from) return false;
          a.status = to;
          return true;
        },
        markLateConfirmed: async (id, when) => {
          const a = state.appts.find((x) => x.id === id)!;
          if (a.lateConfirmedAt) return false;
          a.lateConfirmedAt = when;
          return true;
        },
        deadlineCandidates: async (now, limit) =>
          state.appts
            .filter((a) => (DEADLINE_STATUSES as readonly string[]).includes(a.status) && Math.abs(a.start.getTime() - now.getTime()) < 2 * DAY)
            .sort((a, b) => a.start.getTime() - b.start.getTime())
            .slice(0, limit)
            .map((a) => a.id),
        lockForDeadline: async (id) => {
          if (state.failing.has(id)) throw Object.assign(new Error("falla de prueba"), { code: "XX000" });
          const a = state.appts.find((x) => x.id === id);
          return a && !state.locked.has(id) ? { ...a } : null;
        },
        markReminded: async (id, when) => mark(id, "reminderSentAt", when),
        markConfirmationRequested: async (id, when) => mark(id, "confirmationRequestedAt", when),
        claimRun: async (job, day) => !state.runs.has(`${job}:${day}`) && !!state.runs.add(`${job}:${day}`),
        dayAppointments: async (day) =>
          state.appts
            .filter((a) => isActiveStatus(a.status) && localDateOf(a.start) === day)
            .sort((a, b) => a.start.getTime() - b.start.getTime())
            .map((a) => ({ id: a.id, start: a.start })),
        reachable: async (ids) => new Set(ids.filter((id) => state.reachable.has(id))),
        lastTickAt: async () => state.lastTick,
        touchTick: async (when) => void (state.lastTick = when),
        // Spec 008.
        marksOf: async (c) => marksOf(c),
        setMark: async (id, mk) => {
          state.log.push(`setMark:${id}`);
          const a = state.appts.find((x) => x.id === id)!;
          if (mk.status === "attended") {
            const { settlement } = mk;
            Object.assign(a, { status: mk.status, markedAt: mk.markedAt, finalPriceCents: settlement.finalPriceCents, discountCents: settlement.discountCents, discounts: settlement.discounts });
            state.settlements.set(id, settlement);
          } else {
            // RF-19, RF-20: Faltó no tiene liquidación y libera el año del cumpleaños (va dentro de la liquidación).
            Object.assign(a, { status: mk.status, markedAt: mk.markedAt, finalPriceCents: null, discountCents: null, discounts: [] });
            state.settlements.delete(id);
          }
          if (mk.status === "attended" && mk.service) {
            const s = services.find((x) => x.id === mk.service!.id)!;
            Object.assign(a, { serviceId: s.id, serviceName: s.name, ...mk.service.period, priceCents: mk.service.priceCents });
          }
        },
        activeOverlapping: async (period, exclude) =>
          state.appts
            .filter((a) => a.id !== exclude && active(a) && overlaps(a, period))
            .map((a) => ({ id: a.id, start: a.start, end: a.end, customerName: a.customerName })),
        settle: async (q) => {
          state.log.push("settle");
          state.settleCalls.push(q);
          return (opts.settle ?? noDiscount)(q);
        },
        unmarkedBefore: async (before) =>
          state.appts.filter((a) => a.end <= before && isMarkable(a.status)).map((a) => ({ status: a.status, start: a.start })),
        customerHistory: async (c, limit) =>
          state.appts
            .filter((a) => a.customerId === c)
            .sort((a, b) => b.start.getTime() - a.start.getTime())
            .slice(0, limit)
            .map((a) => ({
              id: a.id,
              start: a.start,
              end: a.end,
              serviceName: a.serviceName,
              priceCents: a.priceCents,
              finalPriceCents: a.finalPriceCents,
              status: a.status,
              events: state.events
                .filter((e) => e.appointmentId === a.id)
                .map((e) => ({ at: e.at, kind: e.kind, actor: e.actor, late: e.late, reason: e.reason, serviceChange: null })),
            })),
        eligibilityOf: async (c) => {
          const person = state.customers.get(c);
          const holder = [...state.customers].find(([, h]) => person?.holderName && h.name === person.holderName && h.account === person.account)?.[0];
          const n = consecutiveNoShows(marksOf(c));
          const blocked = state.blockedCustomers.has(c);
          const holderBlocked = !!holder && state.blockedCustomers.has(holder);
          return { eligibility: eligibility({ blocked, holderBlocked, consecutiveNoShows: n }), consecutiveNoShows: n };
        },
        bookingNotice: async () => ({ minNoticeMinutes: state.config.minNoticeMinutes, approvalMinNoticeMinutes: state.approvalMinNoticeMinutes }),
        pendingApprovalCandidates: async (now, limit) =>
          state.appts
            .filter((a) => a.status === "pending_approval" && a.start.getTime() - 60 * 60_000 <= now.getTime())
            .sort((a, b) => a.start.getTime() - b.start.getTime())
            .slice(0, limit)
            .map((a) => a.id),
        lockPendingApproval: async (id) => {
          if (state.failing.has(id)) throw Object.assign(new Error("falla de prueba"), { code: "XX000" });
          const a = state.appts.find((x) => x.id === id);
          return a && !state.locked.has(id) ? { ...a } : null;
        },
        notify: async (input, when) => {
          if (state.notices.some((n) => n.dedupeKey === input.dedupeKey)) return "duplicate";
          state.notices.push({ ...input, at: when });
          return "queued";
        },
  };
  const deps: AppointmentsDeps = { transaction: (fn) => fn(tx), read: (fn) => fn(tx) };
  return { state, deps };
}

export const lucas: Extract<Actor, { kind: "customer" }> = { kind: "customer", userId: "u1", customerId: "c1", profileComplete: true, demo: true };
export const ana: Extract<Actor, { kind: "guest" }> = { kind: "guest", userId: "g1", customerId: "c2" };
export const colo: Extract<Actor, { kind: "barber" }> = { kind: "barber", userId: "colo", demo: true };
export const morning = at("08:00");

/** Enlace de prueba: determinista y sin secretos (spec 005). */
export const fakeLinks: LinkIssuer = {
  issue: (id) => ({ nonce: new Uint8Array(16).fill(1), hash: new TextEncoder().encode(`hash-${id}`), url: `https://colo.test/t#tok-${id}` }),
  url: (id) => `https://colo.test/t#tok-${id}`,
  hash: (token) => (token.startsWith("tok-") ? new TextEncoder().encode(`hash-${token.slice(4)}`) : null),
};

