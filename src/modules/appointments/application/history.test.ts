import { describe, expect, it } from "vitest";
import { getCustomerHistory } from "./history";
import { at, colo, lucas, memory } from "./memory-deps";
import { FRESH_MARKS } from "./ports";
import type { AppointmentStatus } from "../domain/policy";

// Spec 008, T5: lo que la ficha toma de Turnos (RF-20, RF-27, casos 12 a 14).
function seed(m: ReturnType<typeof memory>, id: string, day: string, status: AppointmentStatus, customerId = "c1") {
  const start = at("10:00", day);
  m.state.appts.push({
    id,
    customerId,
    customerName: m.state.customers.get(customerId)!.name,
    serviceId: "1",
    serviceName: "Corte",
    start,
    end: at("10:30", day),
    status,
    priceCents: 1_800_000,
    customerReschedules: 0,
    bookedAt: at("09:00", "2026-11-01"),
    ...FRESH_MARKS(at("09:00", "2026-11-01")),
    ...(status === "attended" ? { markedAt: start, finalPriceCents: 1_800_000 } : status === "no_show" ? { markedAt: start } : {}),
  });
}

describe("historial de la ficha (RF-27)", () => {
  it("turnos del más nuevo al más viejo, cifras, faltas seguidas y habilitación", async () => {
    const m = memory();
    seed(m, "a1", "2026-11-10", "attended");
    seed(m, "a2", "2026-11-12", "no_show");
    seed(m, "a3", "2026-11-14", "cancelled_late");
    seed(m, "a4", "2026-11-16", "no_show");
    seed(m, "a5", "2026-11-18", "no_show");
    const r = await getCustomerHistory(m.deps, colo, "c1", at("08:00"));
    expect(r.ok && r.value.items.map((i) => i.id)).toEqual(["a5", "a4", "a3", "a2", "a1"]);
    expect(r).toMatchObject({
      ok: true,
      value: {
        counts: { attended: 1, noShows: 3, lateCancels: 1, lateReschedules: 0 },
        consecutiveNoShows: 3, // caso 3: la cancelación tarde no corta
        eligibility: "requires_approval",
        upcoming: null,
        contact: { name: "Lucas" },
      },
    });
  });

  it("caso 14: bloqueado con un turno el jueves: el turno sigue y la ficha lo muestra", async () => {
    const m = memory();
    seed(m, "a1", "2026-11-26", "reserved");
    m.state.blockedCustomers.add("c1");
    const r = await getCustomerHistory(m.deps, colo, "c1", at("08:00"));
    expect(r).toMatchObject({ ok: true, value: { eligibility: "blocked", upcoming: { id: "a1", status: "reserved" } } });
  });

  it("caso 13: las faltas de un invitado siguen contando cuando sus turnos pasan a la cuenta (005)", async () => {
    const m = memory();
    ["2026-11-10", "2026-11-11", "2026-11-12"].forEach((d, i) => seed(m, `g${i}`, d, "no_show", "c2"));
    for (const a of m.state.appts) a.customerId = "c1"; // lo que hace la vinculación (moveAppointments)
    expect(await getCustomerHistory(m.deps, colo, "c1", at("08:00"))).toMatchObject({ ok: true, value: { consecutiveNoShows: 3, eligibility: "requires_approval" } });
  });

  it("RF-31: un cliente no ve fichas; un cliente que no existe da NOT_FOUND", async () => {
    const m = memory();
    expect(await getCustomerHistory(m.deps, lucas, "c1", at("08:00"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await getCustomerHistory(m.deps, colo, "nadie", at("08:00"))).toEqual({ ok: false, error: "NOT_FOUND" });
  });
});
