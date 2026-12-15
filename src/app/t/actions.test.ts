import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LinkView } from "@/modules/appointments";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({
  openLink: vi.fn(),
  cancelByLink: vi.fn(),
  rescheduleByLink: vi.fn(),
  snapshot: vi.fn(),
}));
vi.mock("@/modules/appointments", () => ({ openLink: m.openLink, cancelByLink: m.cancelByLink, rescheduleByLink: m.rescheduleByLink }));
vi.mock("@/server/appointments", () => ({ appointmentsDeps: () => "deps" }));
vi.mock("@/server/links", () => ({ linkIssuer: () => "links" }));
vi.mock("@/server/customers", () => ({ ipHash: async () => "hash-de-la-ip" }));
vi.mock("@/server/composition", () => ({ queries: () => ({ getScheduleSnapshot: m.snapshot }) }));

const { cancelLinkAction, openLinkAction, rescheduleLinkAction } = await import("./actions");

const TOKEN = "a".repeat(43);
const view: LinkView = {
  firstName: "Juan",
  serviceName: "Corte",
  start: new Date("2030-12-17T16:00:00-03:00"),
  end: new Date("2030-12-17T16:30:00-03:00"),
  status: "reserved",
  priceCents: 1_800_000,
  canReschedule: true,
  changeIsLate: false,
  notice: null,
  confirm: null,
  lateConfirmed: false,
};
const ok = <T,>(value: T) => ({ ok: true, value });
const err = (error: string) => ({ ok: false, error });

beforeEach(() => {
  vi.clearAllMocks();
  m.snapshot.mockResolvedValue("foto");
});

describe("abrir el enlace (spec 005, RF-11, RF-14, RF-15)", () => {
  it("pasa el token y el hash de la IP (nunca la IP); con un turno que se puede cambiar, manda la foto de la agenda", async () => {
    m.openLink.mockResolvedValue(ok(view));
    const r = await openLinkAction(TOKEN);
    expect(m.openLink).toHaveBeenCalledWith("deps", "links", { token: TOKEN, ipHash: "hash-de-la-ip" }, expect.any(Date));
    expect(r).toEqual({ ok: true, value: { turno: expect.objectContaining({ firstName: "Juan", start: view.start.getTime() }), snapshot: "foto" } });
  });

  it("si no se puede cambiar (o lo canceló Colo), no hace falta la foto", async () => {
    m.openLink.mockResolvedValue(ok({ ...view, canReschedule: false }));
    expect(await openLinkAction(TOKEN)).toMatchObject({ ok: true, value: { snapshot: null } });
    expect(m.snapshot).not.toHaveBeenCalled();
  });

  it("RF-14: no válido, la misma respuesta sin datos", async () => {
    m.openLink.mockResolvedValue(err("INVALID"));
    expect(await openLinkAction(TOKEN)).toEqual({ ok: false, error: "INVALID" });
  });

  it("RF-15: cualquier cosa que no es un token cuenta igual como intento (vacío)", async () => {
    m.openLink.mockResolvedValue(err("INVALID"));
    for (const bad of [undefined, 42, "x".repeat(201)]) await openLinkAction(bad);
    for (const call of m.openLink.mock.calls) expect(call[2]).toEqual({ token: "", ipHash: "hash-de-la-ip" });
  });
});

describe("cancelar desde el enlace (RF-12)", () => {
  it("con los plazos de la 004", async () => {
    m.cancelByLink.mockResolvedValue(ok({ late: true }));
    expect(await cancelLinkAction(TOKEN, true)).toEqual({ ok: true, value: { late: true } });
    expect(m.cancelByLink).toHaveBeenCalledWith("deps", "links", { token: TOKEN, ipHash: "hash-de-la-ip" }, true, expect.any(Date));
  });

  it("si es tarde, primero pide confirmar; confirmLate solo vale si es true", async () => {
    m.cancelByLink.mockResolvedValue(err("CONFIRM_LATE"));
    expect(await cancelLinkAction(TOKEN, "true")).toEqual({ ok: false, error: "CONFIRM_LATE", confirmLate: true });
    expect(m.cancelByLink.mock.calls[0]![3]).toBe(false);
  });

  it("los demás errores pasan tal cual (la página los dice en palabras)", async () => {
    m.cancelByLink.mockResolvedValue(err("STARTED"));
    expect(await cancelLinkAction(TOKEN, false)).toEqual({ ok: false, error: "STARTED" });
  });
});

describe("cambiar el horario desde el enlace (RF-12)", () => {
  it("devuelve el turno nuevo y la foto al día", async () => {
    const start = new Date("2030-12-18T10:00:00-03:00");
    m.rescheduleByLink.mockResolvedValue(ok({ ...view, start }));
    const r = await rescheduleLinkAction(TOKEN, start.getTime(), false);
    expect(m.rescheduleByLink).toHaveBeenCalledWith("deps", "links", { token: TOKEN, ipHash: "hash-de-la-ip" }, start, false, expect.any(Date));
    expect(r).toMatchObject({ ok: true, value: { turno: { start: start.getTime() }, snapshot: "foto" } });
  });

  it("un horario que no es un número entero no llega al caso de uso", async () => {
    for (const bad of ["10", 1.5, -3, null]) expect(await rescheduleLinkAction(TOKEN, bad, false)).toEqual({ ok: false, error: "TRY_AGAIN" });
    expect(m.rescheduleByLink).not.toHaveBeenCalled();
  });

  it("si es tarde pide confirmar; el horario ocupado se dice", async () => {
    m.rescheduleByLink.mockResolvedValueOnce(err("CONFIRM_LATE")).mockResolvedValueOnce(err("SLOT_TAKEN"));
    expect(await rescheduleLinkAction(TOKEN, 1, true)).toEqual({ ok: false, error: "CONFIRM_LATE", confirmLate: true });
    expect(await rescheduleLinkAction(TOKEN, 1, true)).toEqual({ ok: false, error: "SLOT_TAKEN" });
  });
});
