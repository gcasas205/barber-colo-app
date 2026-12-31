import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ markAttended: vi.fn(), correctAttendance: vi.fn(), markNoShow: vi.fn() }));
vi.mock("@/modules/appointments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/appointments")>()),
  markAttended: m.markAttended,
  correctAttendance: m.correctAttendance,
  markNoShow: m.markNoShow,
}));
vi.mock("@/server/appointments", () => ({ appointmentsDeps: () => "deps" }));
vi.mock("@/server/auth/actor", () => ({ getActor: async () => "colo" }));

const { correctAttendanceAction, markAttendedAction, markNoShowAction } = await import("./attendance-actions");

beforeEach(() => vi.clearAllMocks());

// Spec 009, T4b (plan §4.2, RF-25): el resultado de marcar llega a la pantalla con el cobro. El campo `settlement` es opcional:
// ninguna pantalla cambia en esta ola (T7 lo consume).
const attended = (extra = {}) => ({
  ok: true as const,
  value: { status: "attended" as const, finalPriceCents: 1_350_000, serviceName: "Corte", discountCents: 450_000, discounts: [], ...extra },
});
const TWO = [
  { ruleId: "1", kind: "nth_in_month", n: 4, percent: 10, amountCents: 180_000 },
  { ruleId: "2", kind: "every_nth", n: 10, percent: 15, amountCents: 270_000 },
];

describe("resultado de marcar para la pantalla (SettlementView)", () => {
  it("Asistió con dos descuentos: base, descuento total, final y un renglón por beneficio con su nombre", async () => {
    m.markAttended.mockResolvedValue(attended({ discounts: TWO }));
    expect(await markAttendedAction("a1")).toEqual({
      ok: true,
      settlement: {
        turnoId: "a1",
        serviceName: "Corte",
        baseCents: 1_800_000,
        discountCents: 450_000,
        finalCents: 1_350_000,
        discounts: [
          { label: "4.º corte del mes", percent: 10, amountCents: 180_000 },
          { label: "Corte n.º 10", percent: 15, amountCents: 270_000 },
        ],
      },
    });
    expect(m.markAttended).toHaveBeenCalledWith("deps", "colo", "a1", { confirmOverlap: false }, expect.any(Date));
  });

  it("sin descuento el detalle va vacío y el base es el final; el cumpleaños se llama 'Cumpleaños'", async () => {
    m.markAttended.mockResolvedValueOnce(attended({ finalPriceCents: 1_800_000, discountCents: 0 }));
    expect(await markAttendedAction("a1")).toEqual({
      ok: true,
      settlement: { turnoId: "a1", serviceName: "Corte", baseCents: 1_800_000, discountCents: 0, finalCents: 1_800_000, discounts: [] },
    });
    m.markAttended.mockResolvedValueOnce(attended({ discounts: [{ ruleId: "3", kind: "birthday", n: null, percent: 15, amountCents: 450_000 }] }));
    const r = await markAttendedAction("a1");
    expect(r).toMatchObject({ ok: true, settlement: { discounts: [{ label: "Cumpleaños", percent: 15, amountCents: 450_000 }] } });
  });

  it("un tipo de beneficio desconocido no rompe el cobro: el renglón se llama 'Descuento' y el monto se conserva", async () => {
    m.markAttended.mockResolvedValue(attended({ discounts: [{ ruleId: "9", kind: "nth_in_month", n: null, percent: 10, amountCents: 180_000 }] }));
    expect(await markAttendedAction("a1")).toMatchObject({ ok: true, settlement: { discounts: [{ label: "Descuento", percent: 10, amountCents: 180_000 }] } });
  });

  it("corregir a Asistió también devuelve el cobro (con el servicio elegido); corregir a Faltó, no", async () => {
    m.correctAttendance.mockResolvedValueOnce(attended({ serviceName: "Completo", finalPriceCents: 2_000_000, discountCents: 0 }));
    expect(await correctAttendanceAction("a1", "attended", "2")).toMatchObject({
      ok: true,
      settlement: { turnoId: "a1", serviceName: "Completo", baseCents: 2_000_000, finalCents: 2_000_000 },
    });
    expect(m.correctAttendance).toHaveBeenCalledWith("deps", "colo", "a1", "attended", { serviceId: "2", confirmOverlap: false }, expect.any(Date));
    m.correctAttendance.mockResolvedValueOnce({ ok: true, value: { status: "no_show", consecutiveNoShows: 1 } });
    expect(await correctAttendanceAction("a1", "no_show")).toEqual({ ok: true });
  });

  it("Faltó no lleva cobro; los errores y los choques se siguen mostrando igual que en la 008", async () => {
    m.markNoShow.mockResolvedValue({ ok: true, value: { status: "no_show", consecutiveNoShows: 2 } });
    expect(await markNoShowAction("a1")).toEqual({ ok: true });
    m.markAttended.mockResolvedValueOnce({ ok: false, error: "NOT_STARTED" });
    expect(await markAttendedAction("a1")).toEqual({ ok: false, error: "Este turno todavía no empezó." });
    m.markAttended.mockResolvedValueOnce({ ok: false, error: "OTHER" });
    expect(await markAttendedAction("a1")).toEqual({ ok: false, error: "No se pudo guardar. Probá de nuevo." });
    const start = new Date("2027-01-20T13:00:00Z");
    m.markAttended.mockResolvedValueOnce({ ok: false, error: { overlaps: [{ id: "x", start, end: start, customerName: "Pedro" }] } });
    expect(await markAttendedAction("a1", "2")).toEqual({ ok: false, overlaps: [{ start: start.getTime(), customerName: "Pedro" }] });
    expect(await markAttendedAction(7)).toEqual({ ok: false, error: "No se pudo guardar. Probá de nuevo." });
  });
});
