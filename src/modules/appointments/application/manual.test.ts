import { describe, expect, it } from "vitest";
import { ana, at, colo, fakeLinks, lucas, memory, morning } from "./memory-deps";
import { barberStartsFor, bookByBarber, shareFor } from "./manual";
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
    expect(r.value.share).toEqual({ phone: "+5491100000000", text: expect.stringContaining(`https://colo.test/t#tok-${id}`) });
    expect(r.value.share.text).toMatch(/^Hola Ana! Te anoté el turno con Colo: Corte,/);
  });

  it("caso 12: para un titular, sin enlace; lo ve en su app y el mensaje lo dice", async () => {
    const m = memory();
    const r = await load(m, "c1");
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(m.state.links.size).toBe(0);
    expect(r.value.share).toEqual({ phone: "+5491138163491", text: expect.stringMatching(/^Hola Lucas! .*\nLo ves en la app\.$/) });
  });

  it("RF-18b: a un cliente ya vinculado (o con la vinculación pendiente) no se le cargan turnos: no hay turno ni enlace", async () => {
    const m = memory();
    m.state.linked.add("c2");
    expect(await load(m, "c2")).toEqual({ ok: false, error: "CUSTOMER_NOT_FOUND" });
    expect(m.state.appts.filter((x) => x.customerId === "c2")).toEqual([]);
    expect(m.state.links.size).toBe(0);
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

describe("horarios para cargar un turno (spec 005, RF-1, T7)", () => {
  const day = localDate("2026-11-25");
  const labels = (r: Awaited<ReturnType<typeof barberStartsFor>>) => (r.ok ? r.value.map((s) => s.label) : r.error);

  it("solo los libres para ese servicio, sin anticipación mínima ni ventana, y no en el pasado", async () => {
    const m = memory();
    await load(m, "c1", at("11:00"), at("09:00"));
    const r = labels(await barberStartsFor(m.deps, colo, "1", day, at("10:05")));
    // A las 10:05 ya se ofrece 10:15 (el cliente necesita 30 min de anticipación).
    expect(r).toEqual(expect.arrayContaining(["10:15", "10:30", "11:30", "14:00", "19:30"]));
    expect(r).not.toContain("10:00"); // ya pasó
    expect(r).not.toContain("11:00"); // ocupado
    expect(r).not.toContain("10:45"); // se pisa con el de las 11:00
    expect(r).not.toContain("13:00"); // entre franjas
    const far = labels(await barberStartsFor(m.deps, colo, "1", localDate("2027-02-24"), at("10:05")));
    expect(far).toContain("10:00"); // más allá de los 30 días
  });

  it("usa la duración del servicio (Claritos, 2 h)", async () => {
    const m = memory();
    const r = labels(await barberStartsFor(m.deps, colo, "3", day, morning));
    expect(r).toContain("11:00");
    expect(r).not.toContain("11:15"); // terminaría 13:15, fuera de la franja
  });

  it("servicio que no se ofrece; y solo Colo (RF-23)", async () => {
    const m = memory();
    expect(await barberStartsFor(m.deps, colo, "9", day, morning)).toEqual({ ok: false, error: "SERVICE_UNAVAILABLE" });
    expect(await barberStartsFor(m.deps, lucas, "1", day, morning)).toEqual({ ok: false, error: "NOT_ALLOWED" });
  });
});

describe("la agenda distingue lo que cargó Colo (spec 005, plan §5, T7)", () => {
  it("origen barber en los cargados por Colo y customer en los reservados por el cliente", async () => {
    const m = memory();
    await load(m, "c2", at("16:00"));
    await book(m.deps, lucas, { serviceId: "1", start: at("17:00") }, morning);
    const r = await getDayAgenda(m.deps, colo, localDate("2026-11-25"), morning);
    expect(r.ok && r.value.items.map((i) => [i.customerName, i.origin])).toEqual([
      ["Ana", "barber"],
      ["Lucas", "customer"],
    ]);
  });
});
