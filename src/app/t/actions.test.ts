import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const uc = vi.hoisted(() => ({ openLink: vi.fn(), cancelByLink: vi.fn(), rescheduleByLink: vi.fn() }));
vi.mock("@/modules/appointments", async (orig) => ({ ...(await orig<object>()), ...uc }));
vi.mock("@/server/appointments", () => ({ appointmentsDeps: () => ({ deps: true }) }));
vi.mock("@/server/customers", () => ({ ipHash: async () => "ip-hash" }));
vi.mock("@/server/links", () => ({ linkIssuer: (origin: string) => ({ issuer: origin }) }));
const snapshot = { serverNow: 1, ranges: [], occupations: [], notices: [], config: {}, contactWhatsapp: "+54" };
vi.mock("@/server/composition", () => ({ queries: () => ({ getScheduleSnapshot: async () => snapshot }) }));

const { openLinkAction, cancelLinkAction, rescheduleLinkAction, scheduleLinkAction } = await import("./actions");

const TOKEN = "a".repeat(43);
const start = new Date("2026-12-03T16:00:00-03:00");
const view = { firstName: "Ana", serviceName: "Corte", start, end: new Date(start.getTime() + 30 * 60_000), status: "reserved", priceCents: 1, canReschedule: true, changeIsLate: false, notice: null };
const INVALID = { ok: false, error: "INVALID" };

beforeEach(() => Object.values(uc).forEach((f) => f.mockReset()));

describe("el token que llega del navegador (spec 005, T8)", () => {
  it.each([[undefined], [null], [123], [""], ["x".repeat(201)]])("%j no es un token: INVALID y no se busca en la base", async (bad) => {
    expect(await openLinkAction(bad)).toEqual(INVALID);
    expect(await cancelLinkAction(bad, false)).toEqual(INVALID);
    expect(await rescheduleLinkAction(bad, start.getTime(), false)).toEqual(INVALID);
    expect(await scheduleLinkAction(bad)).toEqual(INVALID);
    expect(Object.values(uc).every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it("de 1 a 200 caracteres todavía se busca (el servidor decide)", async () => {
    uc.openLink.mockResolvedValue({ ok: false, error: "INVALID" });
    expect(await openLinkAction("x")).toEqual(INVALID);
    expect(await openLinkAction("x".repeat(200))).toEqual(INVALID);
    expect(uc.openLink).toHaveBeenCalledTimes(2);
  });
});

describe("abrir el enlace", () => {
  it("pasa el token y el hash de la conexión, y devuelve el turno con las fechas en milisegundos", async () => {
    uc.openLink.mockResolvedValue({ ok: true, value: view });
    const r = await openLinkAction(TOKEN);
    expect(uc.openLink).toHaveBeenCalledWith({ deps: true }, { issuer: "" }, { token: TOKEN, ipHash: "ip-hash" }, expect.any(Date));
    expect(r).toEqual({ ok: true, turno: { ...view, start: start.getTime(), end: start.getTime() + 30 * 60_000 } });
  });

  it("si el enlace no sirve: INVALID, sin decir por qué", async () => {
    uc.openLink.mockResolvedValue({ ok: false, error: "INVALID" });
    expect(await openLinkAction(TOKEN)).toEqual(INVALID);
  });
});

describe("cancelar", () => {
  it("bien: dice si quedó como tarde; solo `true` confirma (no un texto)", async () => {
    uc.cancelByLink.mockResolvedValue({ ok: true, value: { late: true } });
    expect(await cancelLinkAction(TOKEN, true)).toEqual({ ok: true, late: true });
    expect(uc.cancelByLink.mock.calls[0]![3]).toBe(true);
    await cancelLinkAction(TOKEN, "true");
    expect(uc.cancelByLink.mock.calls[1]![3]).toBe(false);
  });

  it("tarde sin confirmar: pide confirmar; el enlace que no sirve, INVALID; otro error, su código", async () => {
    uc.cancelByLink.mockResolvedValueOnce({ ok: false, error: "CONFIRM_LATE" });
    expect(await cancelLinkAction(TOKEN, false)).toEqual({ ok: false, error: "CONFIRM_LATE", confirmLate: true });
    uc.cancelByLink.mockResolvedValueOnce({ ok: false, error: "INVALID" });
    expect(await cancelLinkAction(TOKEN, false)).toEqual(INVALID);
    uc.cancelByLink.mockResolvedValueOnce({ ok: false, error: "STARTED" });
    expect(await cancelLinkAction(TOKEN, false)).toEqual({ ok: false, error: "STARTED" });
  });
});

describe("cambiar el horario", () => {
  it.each([["16:00"], [1.5], [null], [undefined], [NaN], [Infinity], [1e20]])("un horario que no es un entero (%j) no se pide", async (bad) => {
    expect(await rescheduleLinkAction(TOKEN, bad, false)).toEqual(INVALID);
    expect(uc.rescheduleByLink).not.toHaveBeenCalled();
  });

  it("bien: devuelve el turno nuevo; pasa el horario como fecha", async () => {
    uc.rescheduleByLink.mockResolvedValue({ ok: true, value: { ...view, start: new Date(start.getTime() + 3_600_000), end: new Date(start.getTime() + 5_400_000) } });
    const r = await rescheduleLinkAction(TOKEN, start.getTime(), false);
    expect(uc.rescheduleByLink.mock.calls[0]![3]).toEqual(start);
    expect(r).toMatchObject({ ok: true, turno: { start: start.getTime() + 3_600_000 } });
  });

  it("solo `true` confirma el cambio tarde (no un texto)", async () => {
    uc.rescheduleByLink.mockResolvedValue({ ok: false, error: "SLOT_TAKEN" });
    await rescheduleLinkAction(TOKEN, start.getTime(), true);
    await rescheduleLinkAction(TOKEN, start.getTime(), "true");
    expect(uc.rescheduleByLink.mock.calls.map((c) => c[4])).toEqual([true, false]);
  });

  it("los errores van como código; tarde sin confirmar, pide confirmar; INVALID, INVALID", async () => {
    uc.rescheduleByLink.mockResolvedValueOnce({ ok: false, error: "SLOT_TAKEN" });
    expect(await rescheduleLinkAction(TOKEN, start.getTime(), false)).toEqual({ ok: false, error: "SLOT_TAKEN" });
    uc.rescheduleByLink.mockResolvedValueOnce({ ok: false, error: "CONFIRM_LATE" });
    expect(await rescheduleLinkAction(TOKEN, start.getTime(), false)).toEqual({ ok: false, error: "CONFIRM_LATE", confirmLate: true });
    uc.rescheduleByLink.mockResolvedValueOnce({ ok: false, error: "INVALID" });
    expect(await rescheduleLinkAction(TOKEN, start.getTime(), false)).toEqual(INVALID);
  });
});

describe("la agenda para elegir el horario nuevo", () => {
  it("solo con un enlace que sirve", async () => {
    uc.openLink.mockResolvedValueOnce({ ok: false, error: "INVALID" });
    expect(await scheduleLinkAction(TOKEN)).toEqual(INVALID);
    uc.openLink.mockResolvedValueOnce({ ok: true, value: view });
    expect(await scheduleLinkAction(TOKEN)).toEqual({ ok: true, snapshot });
  });
});
