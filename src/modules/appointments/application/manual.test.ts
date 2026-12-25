import { describe, expect, it } from "vitest";
import { ana, at, colo, fakeLinks, lucas, memory, morning } from "./memory-deps";
import { barberSlots, bookByBarber, shareFor } from "./manual";
import { book, cancelByBarber, getDayAgenda } from "./use-cases";
import { localDate } from "@/shared/kernel";

// Spec 005, T4: Colo carga turnos (RF-1 a RF-10, RF-23). c2 = Ana, cliente sin cuenta; c1 = Lucas, titular;
// c3 = Tomi, a cargo de Lucas.
const load = (m: ReturnType<typeof memory>, customerId: string, start = at("16:00"), now = morning, serviceId = "1") =>
  bookByBarber(m.deps, colo, { customerId, serviceId, start }, now, fakeLinks);

describe("Colo carga un turno (spec 005, RF-1 a RF-7)", () => {
  it("RF-5: para un cliente sin cuenta, con origen Colo, precio congelado, evento de Colo y enlace", async () => {
    const m = memory();
    const r = await load(m, "c2");
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.value.appointment).toMatchObject({ customerId: "c2", serviceName: "Corte", status: "reserved", priceCents: 1_800_000, end: at("16:30"), customerReschedules: 0 });
    const id = r.value.appointment.id;
    expect(m.state.origin.get(id)).toBe("barber");
    expect(m.state.links.get(id)).toEqual({ nonce: expect.any(Uint8Array), hash: expect.any(Uint8Array) });
    expect(m.state.events).toEqual([expect.objectContaining({ appointmentId: id, kind: "booked", actor: "barber", actorUserId: "colo", late: false, reason: null })]);
    expect(r.value.share).toEqual({ phone: "+5491100000000", text: expect.stringContaining(`https://colo.test/t#tok-${id}`), link: `https://colo.test/t#tok-${id}` });
    expect(r.value.share.text).toMatch(/^Hola Ana! Te anoté el turno con Colo: Corte,/);
  });

  it("caso 12: para un titular, sin enlace; lo ve en su app y el mensaje lo dice", async () => {
    const m = memory();
    const r = await load(m, "c1");
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(m.state.links.size).toBe(0);
    expect(r.value.share).toEqual({ phone: "+5491138163491", text: expect.stringMatching(/^Hola Lucas! .*\nLo ves en la app\.$/), link: null });
  });

  it("RF-10: para una persona a cargo, se le escribe al titular nombrándola", async () => {
    const m = memory();
    const r = await load(m, "c3");
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(m.state.links.size).toBe(0);
    expect(r.value.share.phone).toBe("+5491138163491");
    expect(r.value.share.text).toMatch(/^Hola Lucas! Te anoté el turno de Tomi con Colo/);
  });

  it("caso 11 (RF-7): si ya tiene un turno futuro, no se crea otro y Colo ve el que tiene", async () => {
    const m = memory();
    const first = await load(m, "c2");
    if (!first.ok) throw new Error();
    const second = await load(m, "c2", at("17:00"));
    expect(second).toEqual({ ok: false, error: { hasUpcoming: expect.objectContaining({ id: first.value.appointment.id }) } });
    expect(m.state.appts).toHaveLength(1);
  });

  it("RF-1: solo horarios libres dentro de las franjas (ocupado o entre franjas, no)", async () => {
    const m = memory();
    await load(m, "c1");
    expect(await load(m, "c2", at("16:15"))).toEqual({ ok: false, error: "SLOT_TAKEN" });
    expect(await load(m, "c2", at("13:00"))).toEqual({ ok: false, error: "SLOT_TAKEN" }); // entre franjas
    expect(m.state.appts).toHaveLength(1);
  });

  it("como cuando mueve un turno: sin anticipación mínima ni ventana, pero no en el pasado", async () => {
    const m = memory();
    expect((await load(m, "c2", at("10:15"), at("10:00"))).ok).toBe(true); // a 15 min (el cliente necesita 30)
    expect((await load(m, "c1", at("16:00", "2027-01-20"), at("10:00"))).ok).toBe(true); // más allá de los 30 días
    expect(await load(m, "c3", at("09:45"), at("10:00"))).toEqual({ ok: false, error: "SLOT_TAKEN" }); // ya pasó
  });

  it("servicio que ya no se ofrece o cliente que no existe: no se crea", async () => {
    const m = memory();
    expect(await load(m, "c2", at("16:00"), morning, "9")).toEqual({ ok: false, error: "SERVICE_UNAVAILABLE" });
    expect(await load(m, "c2", at("16:00"), morning, "no-existe")).toEqual({ ok: false, error: "SERVICE_UNAVAILABLE" });
    expect(await load(m, "nadie")).toEqual({ ok: false, error: "CUSTOMER_NOT_FOUND" });
    expect(m.state.appts).toHaveLength(0);
  });

  it("a un cliente que ya se vinculó a una cuenta no se le carga otro turno (quedaría en el cliente que ya no existe)", async () => {
    const m = memory();
    m.state.linked.add("c2");
    expect(await load(m, "c2")).toEqual({ ok: false, error: "CUSTOMER_NOT_FOUND" });
    expect(m.state.appts).toHaveLength(0);
  });

  it("RF-23: solo Colo carga turnos", async () => {
    const m = memory();
    for (const actor of [lucas, ana]) {
      expect(await bookByBarber(m.deps, actor, { customerId: "c2", serviceId: "1", start: at("16:00") }, morning, fakeLinks)).toEqual({
        ok: false,
        error: "NOT_ALLOWED",
      });
    }
    expect(m.state.appts).toHaveLength(0);
  });
});

describe("volver a mandar el mensaje (spec 005, RF-9, RF-10)", () => {
  it("rearma el mismo enlace y el mismo texto mientras el turno esté activo", async () => {
    const m = memory();
    const r = await load(m, "c2");
    if (!r.ok) throw new Error();
    expect(await shareFor(m.deps, colo, r.value.appointment.id, at("09:00"), fakeLinks)).toEqual({ ok: true, value: r.value.share });
  });

  it("de un titular, sin enlace", async () => {
    const m = memory();
    const r = await load(m, "c1");
    if (!r.ok) throw new Error();
    const again = await shareFor(m.deps, colo, r.value.appointment.id, at("09:00"), fakeLinks);
    expect(again.ok && again.value.text).toMatch(/Lo ves en la app\.$/);
  });

  it("de un turno cancelado o que ya terminó, no", async () => {
    const m = memory();
    const r = await load(m, "c2");
    if (!r.ok) throw new Error();
    const id = r.value.appointment.id;
    expect(await shareFor(m.deps, colo, id, at("16:30"), fakeLinks)).toEqual({ ok: false, error: "ENDED" });
    await cancelByBarber(m.deps, colo, id, "Me enfermé", at("09:00"));
    expect(await shareFor(m.deps, colo, id, at("09:01"), fakeLinks)).toEqual({ ok: false, error: "ENDED" });
    expect(await shareFor(m.deps, colo, "nada", at("09:01"), fakeLinks)).toEqual({ ok: false, error: "NOT_FOUND" });
  });

  it("RF-23: solo Colo", async () => {
    const m = memory();
    const r = await load(m, "c2");
    if (!r.ok) throw new Error();
    expect(await shareFor(m.deps, ana, r.value.appointment.id, at("09:00"), fakeLinks)).toEqual({ ok: false, error: "NOT_ALLOWED" });
  });
});

describe("horarios para cargar (spec 005, RF-1)", () => {
  const day = localDate("2026-11-25");
  const labels = async (m: ReturnType<typeof memory>, serviceId = "1", now = morning) => {
    const r = await barberSlots(m.deps, colo, serviceId, day, now);
    if (!r.ok) throw new Error(r.error);
    return r.value.map((s) => s.label);
  };

  it("los libres del día para el servicio, sin anticipación mínima y sin los ocupados", async () => {
    const m = memory();
    await load(m, "c1", at("10:00"));
    const all = await labels(m);
    expect(all).toContain("10:30");
    expect(all).not.toContain("10:00");
    expect(all).not.toContain("09:45"); // 09:45 a 10:15 se pisa con el de las 10:00
    expect(await labels(m, "1", at("10:20"))).toContain("10:30"); // a 10 minutos: el cliente necesita 30
  });

  it("el servicio largo no entra donde se pisaría con otro turno", async () => {
    const m = memory();
    await load(m, "c1", at("11:00"));
    const claritos = await labels(m, "3");
    expect(claritos).not.toContain("10:00"); // 10:00 a 12:00 pisa las 11:00
    expect(claritos).toContain("14:00");
  });

  it("un servicio que ya no se ofrece, o que no existe, no", async () => {
    const m = memory();
    expect(await barberSlots(m.deps, colo, "9", day, morning)).toEqual({ ok: false, error: "SERVICE_UNAVAILABLE" });
    expect(await barberSlots(m.deps, colo, "nada", day, morning)).toEqual({ ok: false, error: "SERVICE_UNAVAILABLE" });
  });

  it("RF-23: solo Colo", async () => {
    expect(await barberSlots(memory().deps, lucas, "1", day, morning)).toEqual({ ok: false, error: "NOT_ALLOWED" });
  });
});

describe("la agenda marca quién cargó el turno (spec 005, RF-9)", () => {
  it("origin barber para el que cargó Colo y customer para el que sacó el cliente", async () => {
    const m = memory();
    await load(m, "c2", at("16:00"));
    await book(m.deps, lucas, { serviceId: "1", start: at("17:00") }, morning);
    const r = await getDayAgenda(m.deps, colo, localDate("2026-11-25"), morning);
    expect(r.ok && r.value.items.map((i) => [i.customer.name, i.origin])).toEqual([
      ["Ana", "barber"],
      ["Lucas", "customer"],
    ]);
  });
});
