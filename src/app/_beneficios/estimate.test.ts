import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/identity";
import { benefitsSnapshot, type BenefitsSnapshot, type SnapshotInput } from "@/modules/pricing";
import { memoryLoyalty, seedBenefitRules, type MemoryVisit } from "@/modules/pricing/application/memory-loyalty";
import { instantAt, localDate } from "@/shared/kernel";
import { benefitPeople, dayEstimate, discountSentence, loadBenefits, reservarEstimate, turnoEstimate } from "./estimate";

// Spec 009, T6: el estimado de descuento de Reservar e Inicio y el armado de las personas de la cuenta.
// Los precios son los de D-10: Corte $ 18.000 (1.800.000 centavos). Hoy es el miércoles 20/1/2027, 12:00 en Buenos Aires.
const NOW = instantAt(localDate("2027-01-20"), 720);
const ME = "00000000-0000-4000-8000-000000000001";
const TOMI = "00000000-0000-4000-8000-000000000002";
const OTHER = "00000000-0000-4000-8000-000000000009";
const CORTE = 1_800_000;
const at = (day: string) => instantAt(localDate(day), 600);
const visits = (customerId: string, ...days: string[]): MemoryVisit[] => days.map((d) => ({ customerId, start: at(d) }));
const people: SnapshotInput[] = [
  { customerId: ME, earns: true, birthday: null },
  { customerId: TOMI, earns: true, birthday: null },
];
const snapshotOf = async (vs: MemoryVisit[], p = people, rules = seedBenefitRules()): Promise<BenefitsSnapshot> =>
  benefitsSnapshot(memoryLoyalty({ rules, visits: vs }).data, p, NOW);
const customer = (customerId: string | null): Actor => ({ kind: "customer", userId: "u1", customerId, profileComplete: true, demo: false });

describe("benefitPeople: RF-6, mitad cliente (solo la cuenta de la sesión)", () => {
  it("son el propio cliente y sus personas a cargo, en ese orden y con sus cumpleaños; nadie más", () => {
    const out = benefitPeople(customer(ME), { birthday: { day: 12, month: 3 } }, [
      { id: TOMI, birthday: null },
      { id: "t3", birthday: { day: 1, month: 1 } },
    ]);
    expect(out).toEqual([
      { customerId: ME, earns: true, birthday: { day: 12, month: 3 } },
      { customerId: TOMI, earns: true, birthday: null },
      { customerId: "t3", earns: true, birthday: { day: 1, month: 1 } },
    ]);
  });

  it("un invitado no acumula (D-12) y, sin datos cargados, aparece con id vacío (la foto lo deja afuera)", () => {
    expect(benefitPeople({ kind: "guest", userId: "u2", customerId: null }, null, [])).toEqual([{ customerId: "", earns: false, birthday: null }]);
    expect(benefitPeople({ kind: "guest", userId: "u2", customerId: OTHER }, { birthday: null }, [])).toEqual([{ customerId: OTHER, earns: false, birthday: null }]);
  });

  it("una cuenta sin cliente todavía queda con id vacío; Colo y quien no ingresó no arman nada", () => {
    expect(benefitPeople(customer(null), null, [])).toEqual([{ customerId: "", earns: true, birthday: null }]);
    expect(benefitPeople({ kind: "barber", userId: "b", demo: false }, null, [])).toEqual([]);
    expect(benefitPeople({ kind: "none", reason: "no_session" }, null, [{ id: TOMI, birthday: null }])).toEqual([]);
  });

  it("la foto de la cuenta A no trae a nadie de la cuenta B, aunque B tenga visitas (RF-6)", async () => {
    const all = visits(ME, "2027-01-04").concat(visits(OTHER, "2027-01-05", "2027-01-12"));
    const mine = benefitPeople(customer(ME), null, []);
    const snap = await snapshotOf(all, mine);
    expect(snap.people.map((p) => p.customerId)).toEqual([ME]);
    expect(JSON.stringify(snap)).not.toContain(OTHER);
  });
});

describe("loadBenefits: Inicio y Reservar no suman más de 2 consultas y no se caen por esto (RNF-4, RF-31)", () => {
  it("con varias personas: una consulta de reglas y una de visitas, sin importar cuántas", async () => {
    const m = memoryLoyalty({ visits: visits(ME, "2027-01-04") });
    const snap = await loadBenefits(m.data, [...people, { customerId: "00000000-0000-4000-8000-000000000003", earns: true, birthday: null }], NOW);
    expect(snap?.people).toHaveLength(3);
    expect([m.calls.activeRules, m.calls.visitSummaries, m.calls.profiles]).toEqual([1, 1, 0]);
  });

  it("un invitado: solo las reglas (1 consulta), para saber si hay beneficios", async () => {
    const m = memoryLoyalty();
    const snap = await loadBenefits(m.data, [{ customerId: "", earns: false, birthday: null }], NOW);
    expect(snap?.rules).toHaveLength(3);
    expect(snap?.people).toEqual([]);
    expect([m.calls.activeRules, m.calls.visitSummaries]).toEqual([1, 0]);
  });

  it("si la lectura falla devuelve null (la pantalla sigue sin la tarjeta) y avisa solo el código, nunca el mensaje", async () => {
    const onError = vi.fn();
    const data = { ...memoryLoyalty().data, activeRules: async () => Promise.reject(Object.assign(new Error("cumpleaños 12/3 de Martín"), { code: "ECONNRESET" })) };
    expect(await loadBenefits(data, people, NOW, onError)).toBeNull();
    expect(onError).toHaveBeenCalledWith("ECONNRESET");
    expect(JSON.stringify(onError.mock.calls)).not.toContain("Martín");
  });

  it("un error sin código se informa con el nombre del error", async () => {
    const onError = vi.fn();
    const data = { ...memoryLoyalty().data, visitSummaries: async () => Promise.reject(new TypeError("x")) };
    expect(await loadBenefits(data, people, NOW, onError)).toBeNull();
    expect(onError).toHaveBeenCalledWith("TypeError");
  });
});

describe("reservarEstimate: RF-24, casos 1, 4, 9, 15, 40", () => {
  const q = { customerId: ME, countsForBenefits: true, basePriceCents: CORTE, day: localDate("2027-01-24") };

  it("caso 1: con 3 visitas de enero, el corte del 24 es el 4.º del mes: 10 % → $ 16.200", async () => {
    const snap = await snapshotOf(visits(ME, "2027-01-04", "2027-01-11", "2027-01-18"));
    const e = reservarEstimate(snap, q);
    expect(e).toEqual({
      kind: "discount",
      estimate: {
        baseCents: 1_800_000,
        finalCents: 1_620_000,
        discountCents: 180_000,
        totalPercent: 10,
        lines: [{ label: "4.º corte de enero", percent: 10, amountCents: 180_000 }],
      },
    });
  });

  it("caso 4: el 4.º del mes que además es el corte n.º 10 suma 10 % + 15 % = 25 % → $ 13.500", async () => {
    // 9 visitas en total (la próxima es la 10.ª) y 3 en enero (la próxima es la 4.ª del mes).
    const snap = await snapshotOf(visits(ME, "2026-11-02", "2026-11-09", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18"));
    expect(reservarEstimate(snap, q)).toMatchObject({
      kind: "discount",
      estimate: {
        finalCents: 1_350_000,
        discountCents: 450_000,
        totalPercent: 25,
        lines: [
          { label: "4.º corte de enero", percent: 10, amountCents: 180_000 },
          { label: "Corte n.º 10", percent: 15, amountCents: 270_000 },
        ],
      },
    });
  });

  it("el mes de la etiqueta es el del día elegido: un día de febrero no es del 4.º corte de enero (caso 8)", async () => {
    const snap = await snapshotOf(visits(ME, "2027-01-04", "2027-01-11", "2027-01-18"));
    expect(reservarEstimate(snap, { ...q, day: localDate("2027-02-03") })).toBeNull();
  });

  it("sin descuento solo se ve el precio: no devuelve nada", async () => {
    const snap = await snapshotOf(visits(ME, "2027-01-04"));
    expect(reservarEstimate(snap, q)).toBeNull();
  });

  it("caso 9: un servicio que no suma lo dice (no hay descuento ni suma)", async () => {
    const snap = await snapshotOf(visits(ME, "2027-01-04", "2027-01-11", "2027-01-18"));
    expect(reservarEstimate(snap, { ...q, countsForBenefits: false, basePriceCents: 7_000_000 })).toEqual({ kind: "not_counted" });
  });

  it("caso 15: cumpleaños el 12/3 con margen 3: el 9/3 (primer día) tiene el 15 %, el 8/3 no", async () => {
    const birthdayPeople = [{ customerId: ME, earns: true, birthday: { day: 12, month: 3 } }];
    const snap = await snapshotOf([], birthdayPeople);
    expect(reservarEstimate(snap, { ...q, day: localDate("2027-03-09") })).toMatchObject({
      kind: "discount",
      estimate: { finalCents: 1_530_000, lines: [{ label: "Cumpleaños", percent: 15, amountCents: 270_000 }] },
    });
    expect(reservarEstimate(snap, { ...q, day: localDate("2027-03-08") })).toBeNull();
  });

  it("caso 40: se calcula con el día, sin horario; y con el precio congelado que mande el llamador (reprogramar)", async () => {
    const snap = await snapshotOf(visits(ME, "2027-01-04", "2027-01-11", "2027-01-18"));
    const frozen = reservarEstimate(snap, { ...q, basePriceCents: 1_500_000 });
    expect(frozen).toMatchObject({ kind: "discount", estimate: { baseCents: 1_500_000, finalCents: 1_350_000, discountCents: 150_000 } });
  });

  it("sin día elegido (solo la semana) o sin foto no hay estimado", async () => {
    const snap = await snapshotOf(visits(ME, "2027-01-04", "2027-01-11", "2027-01-18"));
    expect(reservarEstimate(snap, { ...q, day: null })).toBeNull();
    expect(reservarEstimate(null, q)).toBeNull();
  });

  it("sin beneficios activos nadie ve estimado ni la nota de «no suma» (caso 28)", async () => {
    const snap = await snapshotOf(visits(ME, "2027-01-04", "2027-01-11", "2027-01-18"), people, seedBenefitRules().map((r) => ({ ...r, active: false })));
    expect(reservarEstimate(snap, q)).toBeNull();
    expect(reservarEstimate(snap, { ...q, countsForBenefits: false })).toBeNull();
  });

  it("un invitado (no está en la foto) ve solo el precio, también con un servicio que no suma", async () => {
    const snap = await snapshotOf([], [{ customerId: "", earns: false, birthday: null }]);
    expect(reservarEstimate(snap, { ...q, customerId: "" })).toBeNull();
    expect(reservarEstimate(snap, { ...q, customerId: "", countsForBenefits: false })).toBeNull();
  });

  it("cada persona con lo suyo: las visitas de una no cuentan para la otra (RF-9)", async () => {
    const snap = await snapshotOf(visits(ME, "2027-01-04", "2027-01-11", "2027-01-18"));
    expect(reservarEstimate(snap, { ...q, customerId: ME })).toMatchObject({ kind: "discount" });
    expect(reservarEstimate(snap, { ...q, customerId: TOMI })).toBeNull();
  });
});

describe("turnoEstimate: el próximo turno de Inicio (RF-23)", () => {
  const turno = { customerId: ME, countsForBenefits: true, priceCents: CORTE, start: at("2027-01-24").getTime() };

  it("con descuento: base, final y el motivo, con el precio congelado del turno", async () => {
    const snap = await snapshotOf(visits(ME, "2027-01-04", "2027-01-11", "2027-01-18"));
    expect(turnoEstimate(snap, turno)).toMatchObject({ baseCents: 1_800_000, finalCents: 1_620_000, lines: [{ label: "4.º corte de enero" }] });
  });

  it("el día del turno sale de su hora en Buenos Aires: 23:30 del 31/1 sigue siendo enero (caso 7)", async () => {
    const snap = await snapshotOf(visits(ME, "2027-01-04", "2027-01-11", "2027-01-18"));
    const late = instantAt(localDate("2027-01-31"), 23 * 60 + 30).getTime();
    expect(turnoEstimate(snap, { ...turno, start: late })?.lines[0]?.label).toBe("4.º corte de enero");
  });

  it("sin descuento, con un servicio que no suma, sin foto o para quien no está en ella: nada", async () => {
    const snap = await snapshotOf(visits(ME, "2027-01-04"));
    expect(turnoEstimate(snap, turno)).toBeNull();
    const full = await snapshotOf(visits(ME, "2027-01-04", "2027-01-11", "2027-01-18"));
    expect(turnoEstimate(full, { ...turno, countsForBenefits: false })).toBeNull();
    expect(turnoEstimate(null, turno)).toBeNull();
    expect(turnoEstimate(full, { ...turno, customerId: OTHER })).toBeNull();
  });
});

describe("dayEstimate y discountSentence", () => {
  it("un solo beneficio: «10 % de descuento: 4.º corte de enero.»", () => {
    expect(discountSentence({ baseCents: CORTE, finalCents: 1_620_000, discountCents: 180_000, totalPercent: 10, lines: [{ label: "4.º corte de enero", percent: 10, amountCents: 180_000 }] })).toBe(
      "10 % de descuento: 4.º corte de enero.",
    );
  });

  it("varios: el total y el motivo de cada uno, con «y» antes del último", () => {
    const lines = [
      { label: "4.º corte de enero", percent: 10, amountCents: 180_000 },
      { label: "Corte n.º 10", percent: 15, amountCents: 270_000 },
      { label: "Cumpleaños", percent: 15, amountCents: 270_000 },
    ];
    expect(discountSentence({ baseCents: 2_000_000, finalCents: 1_200_000, discountCents: 800_000, totalPercent: 40, lines })).toBe(
      "40 % de descuento: 4.º corte de enero (10 %), corte n.º 10 (15 %) y cumpleaños (15 %).",
    );
  });

  it("dayEstimate sin foto da null", () => {
    expect(dayEstimate(null, ME, { countsForBenefits: true, basePriceCents: CORTE, day: localDate("2027-01-24") })).toBeNull();
  });
});
