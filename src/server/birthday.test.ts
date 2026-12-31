import { describe, expect, it, vi } from "vitest";
import type { BirthdayNoticeDeps } from "@/modules/pricing";

vi.mock("server-only", () => ({}));
// Si el paso tocara la base antes de las 10:00 se armaría la conexión: este doble hace fallar el test.
vi.mock("@/shared/db/client", () => ({
  database: () => {
    throw new Error("se tocó la base");
  },
}));

const { runBirthdayStep } = await import("./birthday");

// Spec 009, T8 (RF-35, RNF-5, DT-17): el día y la hora del paso del reloj salen de `dailyJobDay` de Turnos.
const at = (iso: string) => new Date(iso);

/** Un doble de las dependencias que registra los días que reclama y no hace nada más (`claimRun` dice que ya se hizo). */
function recorder() {
  const days: string[] = [];
  const factory = vi.fn(
    (): BirthdayNoticeDeps => ({
      transaction: async (fn) =>
        fn({
          claimRun: async (day: string) => (days.push(day), false),
        } as never),
    }),
  );
  return { days, factory };
}

describe("paso del reloj de cumpleaños (spec 009, T8)", () => {
  it("a las 09:59 locales no corre ni toca la base (ni arma las dependencias)", async () => {
    const r = recorder();
    expect(await runBirthdayStep(at("2027-03-10T09:59:00-03:00"), r.factory)).toEqual({ sent: 0 });
    expect(r.factory).not.toHaveBeenCalled();
    expect(r.days).toEqual([]);
  });

  it("sin dependencias a mano, antes de las 10:00 tampoco abre la conexión real", async () => {
    // La fábrica por defecto usa `database()`, que acá lanza: si el paso la llamara antes de las 10:00 fallaría.
    expect(await runBirthdayStep(at("2027-03-10T09:59:59-03:00"))).toEqual({ sent: 0 });
    expect(await runBirthdayStep(at("2027-03-10T00:00:00-03:00"))).toEqual({ sent: 0 });
  });

  it("a las 10:00 locales corre y reclama el día local de hoy", async () => {
    const r = recorder();
    expect(await runBirthdayStep(at("2027-03-10T10:00:00-03:00"), r.factory)).toEqual({ sent: 0 });
    expect(r.factory).toHaveBeenCalledOnce();
    expect(r.days).toEqual(["2027-03-10"]);
  });

  it("después de las 10:00 sigue corriendo (reloj caído) hasta el último minuto del día local", async () => {
    const r = recorder();
    await runBirthdayStep(at("2027-03-10T23:59:00-03:00"), r.factory);
    expect(r.days).toEqual(["2027-03-10"]);
  });

  it("el día es el local aunque en UTC ya sea el siguiente (23:30 en Buenos Aires = 02:30 UTC del día 11)", async () => {
    const r = recorder();
    await runBirthdayStep(at("2027-03-10T23:30:00-03:00"), r.factory);
    expect(r.days).toEqual(["2027-03-10"]);
  });

  it("a las 00:30 locales todavía es 'antes de las 10:00' de ese día: no corre (aunque en UTC sean las 03:30)", async () => {
    const r = recorder();
    await runBirthdayStep(at("2027-03-11T00:30:00-03:00"), r.factory);
    expect(r.days).toEqual([]);
  });
});
