import { describe, expect, it } from "vitest";
import type { Actor } from "@/modules/identity";
import type { Interval, WeeklyRange } from "@/modules/schedule";
import { localDate } from "@/shared/kernel";
import type { AgendaItem, Appointment, AppointmentEvent, AppointmentsDeps, ServiceInfo } from "./ports";
import {
  barberFreeStarts,
  book,
  cancelByBarber,
  cancelByCustomer,
  dismissBarberNotice,
  getDayAgenda,
  markAgendaSeen,
  getMyAppointments,
  rescheduleByBarber,
  rescheduleByCustomer,
} from "./use-cases";

const at = (hhmm: string, day = "2026-11-25") => new Date(`${day}T${hhmm}:00-03:00`);
const ranges: WeeklyRange[] = [1, 2, 3, 4, 5, 6].flatMap((d) => [
  { weekday: d as WeeklyRange["weekday"], opensAt: 600, closesAt: 780 },
  { weekday: d as WeeklyRange["weekday"], opensAt: 840, closesAt: 1200 },
]);
const services: ServiceInfo[] = [
  { id: "1", name: "Corte", durationMinutes: 30, priceCents: 1_800_000, active: true },
  { id: "3", name: "Claritos", durationMinutes: 120, priceCents: 7_000_000, active: true },
  { id: "9", name: "Viejo", durationMinutes: 30, priceCents: 100, active: false },
];

const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;

/** Turnos en memoria, con la misma garantía que la restricción de exclusión de la base. */
function memory() {
  const state = {
    appts: [] as Appointment[],
    events: [] as (AppointmentEvent & { id: string; seen?: Date })[],
    blocks: [] as Interval[],
    seen: new Map<string, Map<string, Date>>(),
    customers: new Map([
      ["c1", { name: "Lucas", nickname: "el de la moto", phone: "+5491138163491", isGuest: false, holderName: null as string | null, account: "u1" as string | null }],
      ["c2", { name: "Ana", nickname: null, phone: "+5491100000000", isGuest: true, holderName: null as string | null, account: null as string | null }],
      // Spec 004b: Tomi, a cargo de Lucas (cuenta u1); Juana, de otra cuenta.
      ["c3", { name: "Tomi", nickname: null, phone: null as string | null, isGuest: false, holderName: "Lucas" as string | null, account: "u1" as string | null }],
      ["c4", { name: "Juana", nickname: null, phone: null as string | null, isGuest: false, holderName: "Otro" as string | null, account: "u9" as string | null }],
    ]),
    config: { stepMinutes: 15, minNoticeMinutes: 30, maxAdvanceDays: 30 },
  };
  const active = (a: Appointment) => a.status === "reserved" || a.status === "confirmed";
  const bookedBy = (id: string) => state.events.find((e) => e.appointmentId === id && e.kind === "booked" && e.actor === "customer")?.actorUserId ?? null;
  const deps: AppointmentsDeps = {
    transaction: (fn) =>
      fn({
        lockScheduleShared: async () => {},
        lockCustomer: async (id) => state.customers.has(id),
        slotContext: async (range, exclude) => ({
          ranges,
          config: state.config,
          occupations: [...state.blocks, ...state.appts.filter((a) => active(a) && a.id !== exclude)].filter((o) => overlaps(o, range)),
        }),
        service: async (id) => services.find((s) => s.id === id) ?? null,
        upcomingFor: async (c, now, by) =>
          state.appts.find((a) => a.customerId === c && active(a) && a.end > now && (!by || bookedBy(a.id) === by)) ?? null,
        bookedBy: async (id) => bookedBy(id),
        get: async (id) => {
          const a = state.appts.find((x) => x.id === id);
          return a ? { ...a } : null;
        },
        insert: async (a) => {
          if (state.appts.some((x) => active(x) && overlaps(x, a.period))) return "OVERLAP";
          const id = `a${state.appts.length + 1}`;
          const s = services.find((x) => x.id === a.serviceId)!;
          state.appts.push({ id, customerId: a.customerId, customerName: state.customers.get(a.customerId)!.name, serviceId: a.serviceId, serviceName: s.name, ...a.period, status: a.status, priceCents: a.priceCents, customerReschedules: 0, bookedAt: a.bookedAt });
          return id;
        },
        move: async (id, period, status, n) => {
          if (state.appts.some((x) => x.id !== id && active(x) && overlaps(x, period))) return "OVERLAP";
          Object.assign(state.appts.find((x) => x.id === id)!, { ...period, status, customerReschedules: n });
          return "ok";
        },
        setStatus: async (id, status) => void (state.appts.find((x) => x.id === id)!.status = status),
        addEvent: async (e) => void state.events.push({ ...e, id: String(state.events.length + 1) }),
        unseenBarberNotice: async (ids, by) => {
          const e = [...state.events]
            .reverse()
            .find((x) => x.actor === "barber" && !x.seen && ids.includes(state.appts.find((a) => a.id === x.appointmentId)!.customerId) && (!by || bookedBy(x.appointmentId) === by));
          if (!e || e.kind === "booked") return null;
          const a = state.appts.find((x) => x.id === e.appointmentId)!;
          return { eventId: e.id, customerId: a.customerId, customerName: a.customerName, kind: e.kind, serviceName: a.serviceName, fromStart: e.from!.start, toStart: e.to?.start ?? null, reason: e.reason! };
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
              return { ...a, customer: { name, nickname, phone: phone ?? holderPhone, isGuest, holderName }, lastCustomerChangeAt: last?.at ?? null };
            }),
        agendaSeen: async (u) => new Map(state.seen.get(u) ?? []) as never,
        setAgendaSeen: async (u, day, when) => void state.seen.set(u, new Map(state.seen.get(u) ?? []).set(day, when)),
      }),
  };
  return { state, deps };
}

const lucas: Actor = { kind: "customer", userId: "u1", customerId: "c1", profileComplete: true, demo: true };
const ana: Actor = { kind: "guest", userId: "g1", customerId: "c2" };
const colo: Actor = { kind: "barber", userId: "colo", demo: true };
const morning = at("08:00");

async function booked(m = memory(), actor = lucas, start = at("16:00"), serviceId = "1", now = morning) {
  const r = await book(m.deps, actor, { serviceId, start }, now);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return { ...m, appt: r.value };
}

describe("reservar (RF-7 a RF-12)", () => {
  it("crea el turno con el precio congelado y el estado inicial; queda en el historial", async () => {
    const { state, appt } = await booked();
    expect(appt).toMatchObject({ serviceName: "Corte", status: "reserved", priceCents: 1_800_000, end: at("16:30") });
    expect(state.events).toEqual([expect.objectContaining({ kind: "booked", actor: "customer", actorUserId: "u1" })]);
  });

  it("caso 3: con menos de 1 h nace Confirmado", async () => {
    const { appt } = await booked(memory(), lucas, at("16:00"), "1", at("15:20"));
    expect(appt.status).toBe("confirmed");
  });

  it("RF-7: sin nombre o celular hay que cargarlos antes; Colo no reserva para sí", async () => {
    const { deps } = memory();
    const incompleto: Actor = { ...lucas, profileComplete: false };
    const invitado: Actor = { kind: "guest", userId: "g9", customerId: null };
    for (const actor of [incompleto, invitado]) expect(await book(deps, actor, { serviceId: "1", start: at("16:00") }, morning)).toEqual({ ok: false, error: "NEEDS_CONTACT" });
    expect(await book(deps, colo, { serviceId: "1", start: at("16:00") }, morning)).toEqual({ ok: false, error: "NOT_ALLOWED" });
  });

  it("caso 1 y RF-9: el segundo que pide el mismo horario ve que se ocupó", async () => {
    const m = await booked();
    expect(await book(m.deps, ana, { serviceId: "1", start: at("16:15") }, morning)).toEqual({ ok: false, error: "SLOT_TAKEN" });
  });

  it("caso 2: Claritos no entra a las 15:00 si hay un Corte a las 16:00", async () => {
    const m = await booked();
    expect(await book(m.deps, ana, { serviceId: "3", start: at("15:00") }, morning)).toEqual({ ok: false, error: "SLOT_TAKEN" });
    expect((await book(m.deps, ana, { serviceId: "3", start: at("16:30") }, morning)).ok).toBe(true);
  });

  it("RF-9: fuera de las franjas, en un bloqueo, sin la anticipación o fuera del paso no se reserva", async () => {
    const m = memory();
    m.state.blocks.push({ start: at("10:00"), end: at("11:00") });
    for (const start of [at("13:00"), at("10:30"), at("08:15"), at("16:10")]) {
      expect(await book(m.deps, lucas, { serviceId: "1", start }, morning)).toEqual({ ok: false, error: "SLOT_TAKEN" });
    }
    expect(await book(m.deps, lucas, { serviceId: "1", start: at("08:45", "2026-11-26") }, morning)).toEqual({ ok: false, error: "SLOT_TAKEN" });
  });

  it("un servicio que no se ofrece no se reserva", async () => {
    expect(await book(memory().deps, lucas, { serviceId: "9", start: at("16:00") }, morning)).toEqual({ ok: false, error: "SERVICE_UNAVAILABLE" });
  });

  it("caso 13 y RF-10: con un turno futuro activo no se reserva otro y se muestra el que tiene", async () => {
    const m = await booked();
    const r = await book(m.deps, lucas, { serviceId: "1", start: at("17:00") }, morning);
    expect(r).toEqual({ ok: false, error: { hasUpcoming: expect.objectContaining({ id: m.appt.id }) } });
    // Cuando terminó, ya no frena (clarificación 2).
    expect((await book(m.deps, lucas, { serviceId: "1", start: at("17:00") }, at("16:30"))).ok).toBe(true);
  });
});

describe("cancelar (RF-14, RF-15, RF-19)", () => {
  it("a tiempo: se cancela y libera el horario", async () => {
    const m = await booked();
    expect(await cancelByCustomer(m.deps, lucas, m.appt.id, false, at("11:00"))).toEqual({ ok: true, value: { late: false } });
    expect(m.state.appts[0]!.status).toBe("cancelled");
    expect((await book(m.deps, ana, { serviceId: "1", start: at("16:00") }, at("11:00"))).ok).toBe(true);
  });

  it("tarde: primero pide confirmar; con la confirmación queda como cancelación tarde", async () => {
    const m = await booked();
    expect(await cancelByCustomer(m.deps, lucas, m.appt.id, false, at("13:00"))).toEqual({ ok: false, error: "CONFIRM_LATE" });
    expect(m.state.appts[0]!.status).toBe("reserved");
    expect(await cancelByCustomer(m.deps, lucas, m.appt.id, true, at("13:00"))).toEqual({ ok: true, value: { late: true } });
    expect(m.state.appts[0]!.status).toBe("cancelled_late");
    expect(m.state.events.at(-1)).toMatchObject({ kind: "cancelled", late: true });
  });

  it("caso 4: dentro de los 10 min siguientes a reservar no es tarde", async () => {
    const m = await booked(memory(), lucas, at("11:00"), "1", at("08:00"));
    expect(await cancelByCustomer(m.deps, lucas, m.appt.id, false, at("08:09"))).toEqual({ ok: true, value: { late: false } });
  });

  it("no se cancela un turno ajeno ni uno que ya empezó", async () => {
    const m = await booked();
    expect(await cancelByCustomer(m.deps, ana, m.appt.id, true, at("11:00"))).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await cancelByCustomer(m.deps, lucas, m.appt.id, true, at("16:05"))).toEqual({ ok: false, error: "STARTED" });
  });
});

describe("reprogramar (RF-16 a RF-18)", () => {
  it("caso 6: a las 16:15 del mismo día (su propio horario cuenta como libre), con el mismo precio", async () => {
    const m = await booked();
    const r = await rescheduleByCustomer(m.deps, lucas, m.appt.id, at("16:15"), false, at("09:00"));
    expect(r.ok && r.value).toMatchObject({ start: at("16:15"), end: at("16:45"), priceCents: 1_800_000, customerReschedules: 1 });
    expect(m.state.events.at(-1)).toMatchObject({ kind: "rescheduled", late: false, from: expect.objectContaining({ start: at("16:00") }) });
  });

  it("caso 8: Confirmado que pasa a dentro de 3 h vuelve a Reservado; a dentro de 40 min, queda Confirmado", async () => {
    const m = await booked(memory(), lucas, at("16:00"), "1", at("15:20"));
    let r = await rescheduleByCustomer(m.deps, lucas, m.appt.id, at("18:30"), true, at("15:30"));
    expect(r.ok && r.value.status).toBe("reserved");
    r = await rescheduleByCustomer(m.deps, lucas, m.appt.id, at("16:15"), true, at("15:35"));
    expect(r.ok && r.value.status).toBe("confirmed");
  });

  it("tarde pide confirmación; caso 7: la tercera vez no se puede", async () => {
    const m = await booked();
    expect(await rescheduleByCustomer(m.deps, lucas, m.appt.id, at("17:00"), false, at("13:00"))).toEqual({ ok: false, error: "CONFIRM_LATE" });
    expect((await rescheduleByCustomer(m.deps, lucas, m.appt.id, at("17:00"), false, at("09:00"))).ok).toBe(true);
    expect((await rescheduleByCustomer(m.deps, lucas, m.appt.id, at("17:30"), false, at("09:00"))).ok).toBe(true);
    expect(await rescheduleByCustomer(m.deps, lucas, m.appt.id, at("18:00"), false, at("09:00"))).toEqual({ ok: false, error: "RESCHEDULE_LIMIT" });
    // Colo sí lo puede mover (no consume el límite).
    expect((await rescheduleByBarber(m.deps, colo, m.appt.id, at("18:00"), "Se me complicó", at("09:00"))).ok).toBe(true);
  });

  it("a un horario ocupado no se mueve", async () => {
    const m = await booked();
    await book(m.deps, ana, { serviceId: "1", start: at("17:00") }, morning);
    expect(await rescheduleByCustomer(m.deps, lucas, m.appt.id, at("17:15"), false, at("09:00"))).toEqual({ ok: false, error: "SLOT_TAKEN" });
  });
});

describe("Colo (RF-20 a RF-25)", () => {
  it("cancela con motivo y el cliente ve el aviso hasta cerrarlo", async () => {
    const m = await booked();
    expect(await cancelByBarber(m.deps, colo, m.appt.id, "no", at("09:00"))).toEqual({ ok: false, error: "REASON_LENGTH" });
    expect((await cancelByBarber(m.deps, colo, m.appt.id, "Me enfermé", at("09:00"))).ok).toBe(true);
    const mine = await getMyAppointments(m.deps, lucas, at("09:05"));
    expect(mine).toEqual({ appointments: [], notice: expect.objectContaining({ kind: "cancelled", reason: "Me enfermé", fromStart: at("16:00"), isSelf: true }) });
    await dismissBarberNotice(m.deps, lucas, mine.notice!.eventId, at("09:06"));
    expect((await getMyAppointments(m.deps, lucas, at("09:07"))).notice).toBeNull();
  });

  it("caso 15: Colo mueve sin la anticipación mínima, pero solo dentro de una franja", async () => {
    const m = await booked();
    expect(await rescheduleByBarber(m.deps, colo, m.appt.id, at("13:15"), "Cambio", at("08:30"))).toEqual({ ok: false, error: "SLOT_TAKEN" });
    expect((await rescheduleByBarber(m.deps, colo, m.appt.id, at("10:00"), "Cambio de planes", at("09:50"))).ok).toBe(true);
    const mine = await getMyAppointments(m.deps, lucas, at("09:51"));
    expect(mine.notice).toMatchObject({ kind: "rescheduled", toStart: at("10:00") });
    expect(mine.appointments[0]?.status).toBe("confirmed");
  });

  it("la agenda marca nuevos los cambios del cliente hasta que Colo ve ese día; leer no la marca (precarga)", async () => {
    const m = await booked();
    const day = localDate("2026-11-25");
    expect(await getDayAgenda(m.deps, lucas, day, at("09:00"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
    // Desde otro día, avisa que hay nuevos ahí.
    const other = await getDayAgenda(m.deps, colo, localDate("2026-11-24"), at("09:00", "2026-11-24"));
    expect(other.ok && other.value.newElsewhere).toEqual([{ date: "2026-11-25", count: 1 }]);
    const first = await getDayAgenda(m.deps, colo, day, at("09:00"));
    expect(first.ok && first.value.items.map((i) => [i.customer.nickname, i.isNew])).toEqual([["el de la moto", true]]);
    // Leer otra vez (por ejemplo, una precarga) no lo marca como visto.
    const reread = await getDayAgenda(m.deps, colo, day, at("09:01"));
    expect(reread.ok && reread.value.items[0]!.isNew).toBe(true);
    await markAgendaSeen(m.deps, colo, day, at("09:01"));
    await markAgendaSeen(m.deps, lucas, day, at("09:01")); // un cliente no marca nada
    const again = await getDayAgenda(m.deps, colo, day, at("09:02"));
    expect(again.ok && again.value.items[0]!.isNew).toBe(false);
    await rescheduleByCustomer(m.deps, lucas, m.appt.id, at("17:00"), false, at("09:03"));
    const third = await getDayAgenda(m.deps, colo, day, at("09:04"));
    expect(third.ok && third.value.items[0]!.isNew).toBe(true);
  });

  it("los cancelados no aparecen en la agenda y un cliente no cancela como Colo", async () => {
    const m = await booked();
    expect(await cancelByBarber(m.deps, lucas, m.appt.id, "Motivo", at("09:00"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
    await cancelByCustomer(m.deps, lucas, m.appt.id, false, at("09:00"));
    const agenda = await getDayAgenda(m.deps, colo, localDate("2026-11-25"), at("09:01"));
    expect(agenda.ok && agenda.value.items).toEqual([]);
  });
});

describe("barberFreeStarts (RF-25)", () => {
  it("lista los horarios libres del día para mover el turno, sin el suyo y sin anticipación mínima", async () => {
    const m = await booked();
    const r = await barberFreeStarts(m.deps, colo, m.appt.id, localDate("2026-11-25"), at("09:50"));
    const labels = r.ok ? r.value.map((s) => s.label) : [];
    expect(labels[0]).toBe("10:00");
    expect(labels).not.toContain("16:00");
    expect(labels).toContain("16:15"); // su propio horario no ocupa
    expect(await barberFreeStarts(m.deps, lucas, m.appt.id, localDate("2026-11-25"), at("09:50"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
  });
});

describe("personas a cargo (spec 004b, RF-8 a RF-16)", () => {
  it("caso 1: el titular reserva para él a las 16:00 y para su hijo a las 16:30; ve los dos", async () => {
    const m = await booked();
    const hijo = await book(m.deps, lucas, { serviceId: "1", start: at("16:30"), forCustomerId: "c3" }, morning);
    expect(hijo.ok && hijo.value).toMatchObject({ customerId: "c3", customerName: "Tomi" });
    const mine = await getMyAppointments(m.deps, lucas, morning);
    expect(mine.appointments.map((a) => [a.customerName, a.isSelf, a.start.getTime()])).toEqual([
      ["Lucas", true, at("16:00").getTime()],
      ["Tomi", false, at("16:30").getTime()],
    ]);
  });

  it("caso 2: un turno futuro por persona (el segundo para el mismo hijo no se crea)", async () => {
    const m = memory();
    expect((await book(m.deps, lucas, { serviceId: "1", start: at("16:00"), forCustomerId: "c3" }, morning)).ok).toBe(true);
    const again = await book(m.deps, lucas, { serviceId: "1", start: at("17:00"), forCustomerId: "c3" }, morning);
    expect(again).toMatchObject({ ok: false, error: { hasUpcoming: expect.objectContaining({ customerId: "c3" }) } });
  });

  it("caso 8 y RF-15: no reserva ni toca turnos de otra cuenta; un invitado no reserva para otros", async () => {
    const m = memory();
    expect(await book(m.deps, lucas, { serviceId: "1", start: at("16:00"), forCustomerId: "c4" }, morning)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await book(m.deps, ana, { serviceId: "1", start: at("16:00"), forCustomerId: "c3" }, morning)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    const deTomi = await book(m.deps, lucas, { serviceId: "1", start: at("16:00"), forCustomerId: "c3" }, morning);
    const id = deTomi.ok ? deTomi.value.id : "";
    expect(await cancelByCustomer(m.deps, ana, id, true, morning)).toEqual({ ok: false, error: "NOT_FOUND" });
  });

  it("RF-12: el titular cambia de horario y cancela el turno del hijo", async () => {
    const m = memory();
    const r = await book(m.deps, lucas, { serviceId: "1", start: at("16:00"), forCustomerId: "c3" }, morning);
    const id = r.ok ? r.value.id : "";
    expect((await rescheduleByCustomer(m.deps, lucas, id, at("17:00"), false, at("09:00"))).ok).toBe(true);
    expect(await cancelByCustomer(m.deps, lucas, id, false, at("09:05"))).toEqual({ ok: true, value: { late: false } });
  });

  it("caso 7 y RF-14: si Colo cancela el turno del hijo, el titular ve el aviso con su nombre", async () => {
    const m = memory();
    const r = await book(m.deps, lucas, { serviceId: "1", start: at("16:00"), forCustomerId: "c3" }, morning);
    await cancelByBarber(m.deps, colo, r.ok ? r.value.id : "", "Me enfermé", at("09:00"));
    const mine = await getMyAppointments(m.deps, lucas, at("09:01"));
    expect(mine.notice).toMatchObject({ customerName: "Tomi", isSelf: false, reason: "Me enfermé" });
  });

  it("RF-16: en la agenda, el hijo aparece a cargo del titular, con su celular", async () => {
    const m = memory();
    await book(m.deps, lucas, { serviceId: "1", start: at("16:00"), forCustomerId: "c3" }, morning);
    const agenda = await getDayAgenda(m.deps, colo, localDate("2026-11-25"), at("09:00"));
    expect(agenda.ok && agenda.value.items[0]!.customer).toEqual({ name: "Tomi", nickname: null, phone: "+5491138163491", isGuest: false, holderName: "Lucas" });
  });
});

/** Simula que otro pedido ganó la carrera en la base: reemplaza métodos de la transacción. */
function raced(deps: AppointmentsDeps, over: Partial<Parameters<Parameters<AppointmentsDeps["transaction"]>[0]>[0]>): AppointmentsDeps {
  return { transaction: (fn) => deps.transaction((tx) => fn({ ...tx, ...over })) };
}

describe("casos de borde (ub-mode)", () => {
  it("el invitado ve y cierra lo suyo; sin cliente asociado, o siendo Colo, no hay turnos que ver", async () => {
    const m = await booked(memory(), ana);
    expect((await getMyAppointments(m.deps, ana, morning)).appointments.map((a) => [a.customerName, a.isSelf])).toEqual([["Ana", true]]);
    await cancelByBarber(m.deps, colo, m.appt.id, "Me enfermé", at("09:00"));
    const notice = (await getMyAppointments(m.deps, ana, at("09:01"))).notice!;
    await dismissBarberNotice(m.deps, ana, notice.eventId, at("09:02"));
    expect((await getMyAppointments(m.deps, ana, at("09:03"))).notice).toBeNull();

    const empty = { appointments: [], notice: null };
    expect(await getMyAppointments(m.deps, { kind: "guest", userId: "g2", customerId: null }, morning)).toEqual(empty);
    expect(await getMyAppointments(m.deps, { ...lucas, customerId: null } as Actor, morning)).toEqual(empty);
    expect(await getMyAppointments(m.deps, colo, morning)).toEqual(empty);
    await dismissBarberNotice(m.deps, colo, notice.eventId, at("09:04")); // no hace nada
  });

  it("un titular sin perfil completo todavía ve los turnos de la cuenta", async () => {
    const m = await booked();
    const sinPerfil: Actor = { ...lucas, profileComplete: false } as Actor;
    expect((await getMyAppointments(m.deps, sinPerfil, morning)).appointments).toHaveLength(1);
    expect(await book(m.deps, sinPerfil, { serviceId: "1", start: at("17:00") }, morning)).toEqual({ ok: false, error: "NEEDS_CONTACT" });
  });

  it("reservar: si el cliente ya no existe no se reserva; si la base frena el horario, se ocupó", async () => {
    const m = memory();
    expect(await book(raced(m.deps, { lockCustomer: async () => false }), lucas, { serviceId: "1", start: at("16:00") }, morning)).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await book(raced(m.deps, { insert: async () => "OVERLAP" }), lucas, { serviceId: "1", start: at("16:00") }, morning)).toEqual({ ok: false, error: "SLOT_TAKEN" });
    expect(m.state.appts).toEqual([]);
  });

  it("reprogramar: si la base frena el horario nuevo, se ocupó (cliente y Colo)", async () => {
    const m = await booked();
    const overlap = raced(m.deps, { move: async () => "OVERLAP" });
    expect(await rescheduleByCustomer(overlap, lucas, m.appt.id, at("17:00"), false, at("09:00"))).toEqual({ ok: false, error: "SLOT_TAKEN" });
    expect(await rescheduleByBarber(overlap, colo, m.appt.id, at("17:00"), "Cambio de planes", at("09:00"))).toEqual({ ok: false, error: "SLOT_TAKEN" });
    expect(m.state.appts[0]!.start).toEqual(at("16:00"));
  });

  it("Colo no mueve ni cancela un turno que no existe, que ya se canceló o que ya terminó", async () => {
    const m = await booked();
    expect(await rescheduleByBarber(m.deps, lucas, m.appt.id, at("17:00"), "Cambio de planes", at("09:00"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await rescheduleByBarber(m.deps, colo, m.appt.id, at("17:00"), "no", at("09:00"))).toEqual({ ok: false, error: "REASON_LENGTH" });
    expect(await rescheduleByBarber(m.deps, colo, "nada", at("17:00"), "Cambio de planes", at("09:00"))).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await rescheduleByBarber(m.deps, colo, m.appt.id, at("17:00"), "Cambio de planes", at("16:30"))).toEqual({ ok: false, error: "ENDED" });
    expect(await cancelByBarber(m.deps, colo, m.appt.id, "Me enfermé", at("16:30"))).toEqual({ ok: false, error: "ENDED" });
    await cancelByCustomer(m.deps, lucas, m.appt.id, false, at("09:00"));
    expect(await cancelByBarber(m.deps, colo, m.appt.id, "Me enfermé", at("09:01"))).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await rescheduleByBarber(m.deps, colo, m.appt.id, at("17:00"), "Cambio de planes", at("09:01"))).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await barberFreeStarts(m.deps, colo, m.appt.id, localDate("2026-11-25"), at("09:01"))).toEqual({ ok: false, error: "NOT_FOUND" });
  });

  it("la agenda cuenta los nuevos de otros días por día, en orden", async () => {
    const m = memory();
    await book(m.deps, ana, { serviceId: "1", start: at("16:00", "2026-11-27") }, morning);
    await book(m.deps, lucas, { serviceId: "1", start: at("16:00", "2026-11-26") }, morning);
    await book(m.deps, lucas, { serviceId: "1", start: at("16:30", "2026-11-26"), forCustomerId: "c3" }, morning);
    const agenda = await getDayAgenda(m.deps, colo, localDate("2026-11-25"), at("09:00"));
    expect(agenda.ok && agenda.value.newElsewhere).toEqual([
      { date: "2026-11-26", count: 2 },
      { date: "2026-11-27", count: 1 },
    ]);
  });
});

/** Anota los rangos que se le piden a la base. */
function recording(deps: AppointmentsDeps) {
  const asked: { what: string; start: Date; end: Date }[] = [];
  const wrapped: AppointmentsDeps = {
    transaction: (fn) =>
      deps.transaction((tx) =>
        fn({
          ...tx,
          slotContext: async (range, exclude) => (asked.push({ what: "slots", ...range }), tx.slotContext(range, exclude)),
          agenda: async (range) => (asked.push({ what: "agenda", ...range }), tx.agenda(range)),
        }),
      ),
  };
  return { deps: wrapped, asked };
}

describe("lo que se guarda y lo que se le pide a la base (ub-mode)", () => {
  it("reservar: el turno nace sin cambios y su historial no es tardío; se consulta el día entero, de 00:00 a 00:00", async () => {
    const m = memory();
    const { deps, asked } = recording(m.deps);
    const r = await book(deps, lucas, { serviceId: "1", start: at("16:00") }, morning);
    expect(r.ok && r.value.customerReschedules).toBe(0);
    expect(m.state.events.at(-1)).toMatchObject({ kind: "booked", late: false });
    expect(asked).toEqual([{ what: "slots", start: at("00:00"), end: at("00:00", "2026-11-26") }]);
  });

  it("los avisos de Colo no son tardíos", async () => {
    const m = await booked();
    await rescheduleByBarber(m.deps, colo, m.appt.id, at("17:00"), "Cambio de planes", at("09:00"));
    expect(m.state.events.at(-1)).toMatchObject({ kind: "rescheduled", actor: "barber", late: false });
    await cancelByBarber(m.deps, colo, m.appt.id, "Me enfermé", at("09:01"));
    expect(m.state.events.at(-1)).toMatchObject({ kind: "cancelled", actor: "barber", late: false });
  });

  it("la agenda pide su día y los próximos 90 días; los horarios libres de Colo, el día entero", async () => {
    const m = await booked();
    const { deps, asked } = recording(m.deps);
    await getDayAgenda(deps, colo, localDate("2026-11-26"), at("09:00"));
    expect(asked).toEqual([
      { what: "agenda", start: at("00:00", "2026-11-26"), end: at("00:00", "2026-11-27") },
      { what: "agenda", start: at("00:00"), end: at("00:00", "2027-02-23") },
    ]);
    asked.length = 0;
    await barberFreeStarts(deps, colo, m.appt.id, localDate("2026-11-27"), at("09:00"));
    expect(asked).toEqual([{ what: "slots", start: at("00:00", "2026-11-27"), end: at("00:00", "2026-11-28") }]);
  });

  it("el cliente no reserva ni mueve sin la anticipación mínima ni más allá de la ventana; Colo sí, hasta el horario de ahora", async () => {
    const m = memory();
    const early = at("09:45"); // la anticipación es de 30 min: el primero es 10:15
    expect(await book(m.deps, lucas, { serviceId: "1", start: at("10:00") }, early)).toEqual({ ok: false, error: "SLOT_TAKEN" });
    expect(await book(m.deps, lucas, { serviceId: "1", start: at("16:00", "2026-12-28") }, early)).toEqual({ ok: false, error: "SLOT_TAKEN" });
    const r = await book(m.deps, lucas, { serviceId: "1", start: at("16:00") }, early);
    const id = r.ok ? r.value.id : "";
    expect(await rescheduleByCustomer(m.deps, lucas, id, at("10:00"), true, early)).toEqual({ ok: false, error: "SLOT_TAKEN" });
    // Colo mueve a las 10:00 cuando son exactamente las 10:00 (sin anticipación) y lo ve como libre.
    const starts = await barberFreeStarts(m.deps, colo, id, localDate("2026-11-25"), at("10:00"));
    expect(starts.ok && starts.value[0]?.label).toBe("10:00");
    expect((await rescheduleByBarber(m.deps, colo, id, at("10:00"), "Cambio de planes", at("10:00"))).ok).toBe(true);
  });

  it("reservar con un servicio que no existe no rompe: no está disponible", async () => {
    expect(await book(memory().deps, lucas, { serviceId: "nada", start: at("16:00") }, morning)).toEqual({ ok: false, error: "SERVICE_UNAVAILABLE" });
  });

  it("los turnos de la cuenta se ordenan por horario, no por persona; un cliente sin ficha no ve los de la cuenta", async () => {
    const m = memory();
    await book(m.deps, lucas, { serviceId: "1", start: at("17:00") }, morning);
    await book(m.deps, lucas, { serviceId: "1", start: at("16:00"), forCustomerId: "c3" }, morning);
    expect((await getMyAppointments(m.deps, lucas, morning)).appointments.map((a) => a.customerName)).toEqual(["Tomi", "Lucas"]);
    expect((await getMyAppointments(m.deps, { ...lucas, customerId: null } as Actor, morning)).appointments).toEqual([]);
  });

  it("la agenda: un cambio visto en el mismo instante ya no es nuevo, y los de este día no cuentan como de otros días", async () => {
    const m = await booked(memory(), lucas, at("16:00"), "1", at("08:00"));
    const day = localDate("2026-11-25");
    expect((await getDayAgenda(m.deps, colo, day, at("09:00"))).ok && (await getDayAgenda(m.deps, colo, day, at("09:00")))).toMatchObject({ value: { newElsewhere: [] } });
    await markAgendaSeen(m.deps, colo, day, at("08:00")); // justo cuando reservó
    const agenda = await getDayAgenda(m.deps, colo, day, at("09:00"));
    expect(agenda.ok && agenda.value.items[0]!.isNew).toBe(false);
    // Desde otro día, un turno ya visto tampoco cuenta.
    const other = await getDayAgenda(m.deps, colo, localDate("2026-11-24"), at("09:00", "2026-11-24"));
    expect(other.ok && other.value.newElsewhere).toEqual([]);
  });
});


describe("002 RF-17 (arreglo en la 005, T3): un invitado solo ve y maneja los turnos que sacó desde su dispositivo", () => {
  // Otro dispositivo que cargó el mismo celular que Ana: es el mismo cliente (c2), otra sesión.
  const otro: Actor = { kind: "guest", userId: "g2", customerId: "c2" };

  it("caso 10: desde otro dispositivo no ve el turno, no lo cancela ni lo cambia", async () => {
    const { deps, appt } = await booked(memory(), ana);
    expect((await getMyAppointments(deps, otro, morning)).appointments).toEqual([]);
    expect(await cancelByCustomer(deps, otro, appt.id, true, morning)).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await rescheduleByCustomer(deps, otro, appt.id, at("17:00"), true, morning)).toEqual({ ok: false, error: "NOT_FOUND" });
    // Ana, desde su dispositivo, sigue viéndolo y manejándolo.
    expect((await getMyAppointments(deps, ana, morning)).appointments.map((a) => a.id)).toEqual([appt.id]);
    expect((await cancelByCustomer(deps, ana, appt.id, false, morning)).ok).toBe(true);
  });

  it("no puede reservar otro (un turno por cliente), pero el error no trae los datos del turno ajeno", async () => {
    const { deps } = await booked(memory(), ana);
    expect(await book(deps, otro, { serviceId: "1", start: at("17:00") }, morning)).toEqual({ ok: false, error: "UPCOMING_ELSEWHERE" });
  });

  it("tampoco ve el aviso de Colo sobre un turno que sacó otro dispositivo", async () => {
    const { deps, appt } = await booked(memory(), ana);
    expect((await cancelByBarber(deps, colo, appt.id, "Me enfermé", morning)).ok).toBe(true);
    expect((await getMyAppointments(deps, otro, morning)).notice).toBeNull();
    expect((await getMyAppointments(deps, ana, morning)).notice).toMatchObject({ kind: "cancelled", reason: "Me enfermé" });
  });

  it("un turno que no sacó ningún dispositivo del cliente (lo cargó Colo, spec 005) no lo ve ningún invitado", async () => {
    const m = memory();
    m.state.appts.push({ id: "a9", customerId: "c2", customerName: "Ana", serviceId: "1", serviceName: "Corte", start: at("16:00"), end: at("16:30"), status: "reserved", priceCents: 1_800_000, customerReschedules: 0, bookedAt: morning });
    m.state.events.push({ id: "9", appointmentId: "a9", at: morning, actor: "barber", actorUserId: "colo", kind: "booked", from: null, to: null, late: false, reason: null });
    expect((await getMyAppointments(m.deps, ana, morning)).appointments).toEqual([]);
    expect(await cancelByCustomer(m.deps, ana, "a9", true, morning)).toEqual({ ok: false, error: "NOT_FOUND" });
  });

  it("los titulares no cambian: ven los turnos de su cuenta aunque los haya cargado otro", async () => {
    const m = memory();
    m.state.appts.push({ id: "a9", customerId: "c1", customerName: "Lucas", serviceId: "1", serviceName: "Corte", start: at("16:00"), end: at("16:30"), status: "reserved", priceCents: 1_800_000, customerReschedules: 0, bookedAt: morning });
    m.state.events.push({ id: "9", appointmentId: "a9", at: morning, actor: "barber", actorUserId: "colo", kind: "booked", from: null, to: null, late: false, reason: null });
    expect((await getMyAppointments(m.deps, lucas, morning)).appointments.map((a) => a.id)).toEqual(["a9"]);
  });
});
