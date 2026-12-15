import { describe, expect, it } from "vitest";
import { localDate } from "@/shared/kernel";
import { cancelByLink, linkFreeStarts, openLink, rescheduleByLink } from "./link";
import { bookByBarber } from "./manual";
import { at, colo, fakeLinks, memory, morning } from "./memory-deps";
import { cancelByBarber, rescheduleByBarber } from "./use-cases";

// Spec 005, T5: el enlace del turno (RF-11 a RF-16, RF-24). Colo carga el turno de Ana (sin cuenta) a las 16:00.
const IP = "ip-1";
async function loaded(m = memory(), start = at("16:00")) {
  const r = await bookByBarber(m.deps, colo, { customerId: "c2", serviceId: "1", start }, morning, fakeLinks);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  const token = r.value.share.text.split("/t#")[1]!;
  return { m, id: r.value.appointment.id, req: { token, ipHash: IP } };
}
const INVALID = { ok: false, error: "INVALID" };

describe("abrir el enlace (RF-11, RF-14)", () => {
  it("RF-11: muestra el turno con el nombre de pila, sin celular ni historial", async () => {
    const { m, req } = await loaded();
    const r = await openLink(m.deps, fakeLinks, req, at("09:00"));
    expect(r).toEqual({
      ok: true,
      value: {
        firstName: "Ana",
        serviceName: "Corte",
        start: at("16:00"),
        end: at("16:30"),
        status: "reserved",
        priceCents: 1_800_000,
        canReschedule: true,
        changeIsLate: false,
        notice: null,
        confirm: { kind: "too_early", at: at("15:00") },
        lateConfirmed: false,
      },
    });
    expect(JSON.stringify(r)).not.toContain("+549");
    expect(m.state.failures).toEqual([]);
  });

  it("caso 15: a las 16:29 sirve; a las 16:30 (hora de fin) ya no", async () => {
    const { m, req } = await loaded();
    expect((await openLink(m.deps, fakeLinks, req, at("16:29"))).ok).toBe(true);
    expect(await openLink(m.deps, fakeLinks, req, at("16:30"))).toEqual(INVALID);
  });

  it("caso 5: inventado, con forma de token pero de nadie, cancelado o de un cliente vinculado: misma respuesta y se anota el fallo", async () => {
    const { m, req, id } = await loaded();
    expect(await openLink(m.deps, fakeLinks, { token: "inventado", ipHash: IP }, at("09:00"))).toEqual(INVALID);
    expect(await openLink(m.deps, fakeLinks, { token: "tok-de-nadie", ipHash: IP }, at("09:00"))).toEqual(INVALID);
    m.state.linked.add("c2");
    expect(await openLink(m.deps, fakeLinks, req, at("09:00"))).toEqual(INVALID);
    m.state.linked.delete("c2");
    m.state.appts.find((a) => a.id === id)!.status = "cancelled";
    expect(await openLink(m.deps, fakeLinks, req, at("09:00"))).toEqual(INVALID);
    expect(m.state.failures).toHaveLength(4);
  });

  it("caso 6 (RF-15): con 20 fallos en 10 minutos, ni un enlace bueno sirve desde esa conexión; pasada la ventana, sí", async () => {
    const { m, req } = await loaded();
    for (let i = 0; i < 20; i++) await openLink(m.deps, fakeLinks, { token: `tok-x${i}`, ipHash: IP }, at("09:00"));
    expect(await openLink(m.deps, fakeLinks, req, at("09:05"))).toEqual(INVALID);
    expect(m.state.failures).toHaveLength(20); // bloqueado: no se busca ni se anota
    expect((await openLink(m.deps, fakeLinks, { ...req, ipHash: "otra" }, at("09:05"))).ok).toBe(true);
    expect(await openLink(m.deps, fakeLinks, req, at("09:09"))).toEqual(INVALID); // todavía dentro de los 10 min
    expect((await openLink(m.deps, fakeLinks, req, at("09:10"))).ok).toBe(true); // los de las 09:00 ya no cuentan
  });

  it("RF-16: si Colo movió el turno, lo muestra con el motivo", async () => {
    const { m, req, id } = await loaded();
    expect((await rescheduleByBarber(m.deps, colo, id, at("17:00"), "Se me cruzó algo", at("09:00"))).ok).toBe(true);
    const r = await openLink(m.deps, fakeLinks, req, at("09:30"));
    expect(r.ok && r.value).toMatchObject({ start: at("17:00"), notice: { kind: "rescheduled", fromStart: at("16:00"), toStart: at("17:00"), reason: "Se me cruzó algo" } });
  });

  it("RF-16 (cambio del 2026-12-02): si Colo lo canceló, lo dice con el motivo hasta la hora de fin, sin poder cambiarlo", async () => {
    const { m, req, id } = await loaded();
    expect((await cancelByBarber(m.deps, colo, id, "Me enfermé", at("09:00"))).ok).toBe(true);
    expect(await openLink(m.deps, fakeLinks, req, at("09:30"))).toEqual({
      ok: true,
      value: {
        firstName: "Ana",
        serviceName: "Corte",
        start: at("16:00"),
        end: at("16:30"),
        status: "cancelled",
        priceCents: 1_800_000,
        canReschedule: false,
        changeIsLate: false,
        notice: { kind: "cancelled", reason: "Me enfermé" },
        confirm: null,
        lateConfirmed: false,
      },
    });
    expect(await cancelByLink(m.deps, fakeLinks, req, false, at("09:31"))).toEqual(INVALID);
    expect(await rescheduleByLink(m.deps, fakeLinks, req, at("17:00"), false, at("09:31"))).toEqual(INVALID);
    expect(await openLink(m.deps, fakeLinks, req, at("16:30"))).toEqual(INVALID);
    m.state.linked.add("c2");
    expect(await openLink(m.deps, fakeLinks, req, at("09:32"))).toEqual(INVALID);
  });

  it("dice si cambiarlo ahora sería tarde (menos de 4 h) y si todavía puede cambiarlo", async () => {
    const { m, req } = await loaded();
    const r = await openLink(m.deps, fakeLinks, req, at("13:00"));
    expect(r.ok && r.value).toMatchObject({ changeIsLate: true, canReschedule: true });
  });
});

describe("cancelar desde el enlace (RF-12)", () => {
  it("caso 3: cancela con los plazos de la 004, sin sesión; después el enlace ya no sirve", async () => {
    const { m, req, id } = await loaded();
    expect(await cancelByLink(m.deps, fakeLinks, req, false, at("09:00"))).toEqual({ ok: true, value: { late: false } });
    expect(m.state.appts.find((a) => a.id === id)!.status).toBe("cancelled");
    expect(m.state.events.at(-1)).toMatchObject({ kind: "cancelled", actor: "customer", actorUserId: null });
    expect(m.state.links.has(id)).toBe(false);
    expect(await openLink(m.deps, fakeLinks, req, at("09:01"))).toEqual(INVALID);
  });

  it("tarde: primero se advierte; confirmado, queda como cancelación tarde", async () => {
    const { m, req, id } = await loaded();
    expect(await cancelByLink(m.deps, fakeLinks, req, false, at("13:00"))).toEqual({ ok: false, error: "CONFIRM_LATE" });
    expect(await cancelByLink(m.deps, fakeLinks, req, true, at("13:00"))).toEqual({ ok: true, value: { late: true } });
    expect(m.state.appts.find((a) => a.id === id)!.status).toBe("cancelled_late");
  });

  it("con un enlace que no sirve, no cambia nada", async () => {
    const { m } = await loaded();
    expect(await cancelByLink(m.deps, fakeLinks, { token: "tok-otro", ipHash: IP }, false, at("09:00"))).toEqual(INVALID);
    expect(m.state.appts[0]!.status).toBe("reserved");
  });
});

describe("cambiar el horario desde el enlace (RF-12)", () => {
  it("caso 4: dos veces con el mismo enlace; la tercera, no", async () => {
    const { m, req, id } = await loaded();
    expect(await rescheduleByLink(m.deps, fakeLinks, req, at("17:00"), false, at("09:00"))).toMatchObject({ ok: true, value: { start: at("17:00") } });
    expect(await rescheduleByLink(m.deps, fakeLinks, req, at("18:00"), false, at("09:05"))).toMatchObject({ ok: true, value: { start: at("18:00"), canReschedule: false } });
    expect(await rescheduleByLink(m.deps, fakeLinks, req, at("19:00"), false, at("09:10"))).toEqual({ ok: false, error: "RESCHEDULE_LIMIT" });
    expect(m.state.events.filter((e) => e.kind === "rescheduled").map((e) => e.actorUserId)).toEqual([null, null]);
    expect(m.state.links.has(id)).toBe(true);
  });

  it("a un horario ocupado o fuera de las reglas del cliente, no", async () => {
    const { m, req } = await loaded();
    expect(await rescheduleByLink(m.deps, fakeLinks, req, at("16:15"), false, at("09:00"))).toMatchObject({ ok: true }); // su propio horario cuenta libre
    expect(await rescheduleByLink(m.deps, fakeLinks, req, at("09:10"), false, at("09:00"))).toEqual({ ok: false, error: "SLOT_TAKEN" });
  });

  it("spec 005, T9: al mismo horario no gasta un cambio", async () => {
    const { m, req } = await loaded();
    expect(await rescheduleByLink(m.deps, fakeLinks, req, at("16:00"), false, at("09:00"))).toMatchObject({ ok: true, value: { start: at("16:00"), canReschedule: true } });
    expect(m.state.events.filter((e) => e.kind === "rescheduled")).toEqual([]);
  });

  it("con un enlace que no sirve, no", async () => {
    const { m } = await loaded();
    expect(await rescheduleByLink(m.deps, fakeLinks, { token: "x", ipHash: IP }, at("17:00"), false, at("09:00"))).toEqual(INVALID);
  });

  it("los horarios libres del día para cambiarlo: sin el suyo y con las reglas del cliente", async () => {
    const { m, req } = await loaded();
    const r = await linkFreeStarts(m.deps, fakeLinks, req, localDate("2026-11-25"), at("15:00"));
    if (!r.ok) throw new Error();
    const labels = r.value.map((s) => s.label);
    expect(labels).not.toContain("16:00");
    expect(labels).not.toContain("15:15"); // menos de 30 min
    expect(labels).toContain("15:30");
    expect(await linkFreeStarts(m.deps, fakeLinks, { token: "x", ipHash: IP }, localDate("2026-11-25"), at("15:00"))).toEqual(INVALID);
  });
});
