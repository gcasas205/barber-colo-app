import { describe, expect, it } from "vitest";
import { localDate, localDateOf } from "@/shared/kernel";
import {
  applicableDiscounts,
  benefitLabel,
  benefitProgress,
  nextCutBenefits,
  monthStartOf,
  sameMonth,
  settle,
  validateBenefit,
  type Applied,
  type BenefitDraft,
  type BenefitRule,
  type VisitSummary,
} from "./benefits";

const day = localDate;
/** Un instante en hora de Buenos Aires: "2027-01-24T12:00". */
const at = (local: string) => new Date(`${local}:00-03:00`);

const rule = (over: Partial<BenefitRule> & Pick<BenefitRule, "kind">): BenefitRule => ({
  id: "1",
  n: null,
  percent: 10,
  windowDays: null,
  active: true,
  ...over,
});
// Los tres iniciales (RF-1, S-12): 4.º corte del mes 10 %, corte n.º 10 15 %, cumpleaños 15 % con 3 días de margen.
const MES = rule({ id: "1", kind: "nth_in_month", n: 4, percent: 10 });
const DIEZ = rule({ id: "2", kind: "every_nth", n: 10, percent: 15 });
const CUMPLE = rule({ id: "3", kind: "birthday", percent: 15, windowDays: 3 });
const SEED = [MES, DIEZ, CUMPLE];

const applied = (r: BenefitRule): Applied => ({ ruleId: r.id, kind: r.kind, n: r.n, percent: r.percent });
const A_MES = applied(MES);
const A_DIEZ = applied(DIEZ);
const A_CUMPLE = applied(CUMPLE);

describe("benefitLabel: el nombre de un beneficio", () => {
  it("los tres tipos, con mayúscula solo al inicio", () => {
    expect(benefitLabel("nth_in_month", 4)).toBe("4.º corte del mes");
    expect(benefitLabel("every_nth", 10)).toBe("Corte n.º 10");
    expect(benefitLabel("birthday", null)).toBe("Cumpleaños");
  });

  it("un beneficio de visitas sin N es un error de programación", () => {
    expect(() => benefitLabel("nth_in_month", null)).toThrow("nth_in_month sin n");
    expect(() => benefitLabel("every_nth", null)).toThrow("every_nth sin n");
  });
});

describe("validateBenefit (RF-2, RF-3, caso 21)", () => {
  const mes: BenefitDraft = { kind: "nth_in_month", n: 4, percent: 10, windowDays: null };
  const diez: BenefitDraft = { kind: "every_nth", n: 10, percent: 15, windowDays: null };
  const cumple: BenefitDraft = { kind: "birthday", n: null, percent: 15, windowDays: 3 };
  const code = (draft: BenefitDraft, others: BenefitRule[] = [], active = true) => {
    const r = validateBenefit(draft, others, active);
    return r.ok ? null : r.error;
  };

  it("acepta los tres iniciales y devuelve el mismo borrador", () => {
    expect(validateBenefit(mes, [DIEZ, CUMPLE], true)).toEqual({ ok: true, value: mes });
    expect(validateBenefit(diez, [MES, CUMPLE], true)).toEqual({ ok: true, value: diez });
    expect(validateBenefit(cumple, [MES, DIEZ], true)).toEqual({ ok: true, value: cumple });
  });

  describe("N de los beneficios de visitas: entero de 1 a 20", () => {
    it.each(["nth_in_month", "every_nth"] as const)("%s: sin N", (kind) => {
      expect(code({ ...mes, kind, n: null })).toEqual({ code: "N_REQUIRED" });
    });
    it.each([0, 21, -1, 2.5, Number.NaN])("rechaza N = %s", (n) => {
      expect(code({ ...mes, n })).toEqual({ code: "N_OUT_OF_RANGE" });
    });
    it.each([1, 20])("acepta el borde N = %d", (n) => {
      expect(code({ ...mes, n })).toBeNull();
    });
    it("el cumpleaños no lleva N", () => {
      expect(code({ ...cumple, n: 3 })).toEqual({ code: "N_NOT_ALLOWED" });
    });
  });

  describe("porcentaje: entero de 1 a 100", () => {
    it.each([0, 101, -5, 10.5, Number.NaN])("rechaza %s", (percent) => {
      expect(code({ ...mes, percent })).toEqual({ code: "PERCENT_OUT_OF_RANGE" });
    });
    it.each([1, 100])("acepta el borde %d", (percent) => {
      expect(code({ ...mes, percent })).toBeNull();
    });
  });

  describe("margen del cumpleaños: entero de 0 a 7 días", () => {
    it("es obligatorio", () => {
      expect(code({ ...cumple, windowDays: null })).toEqual({ code: "WINDOW_REQUIRED" });
    });
    it.each([-1, 8, 1.5, Number.NaN])("rechaza %s", (windowDays) => {
      expect(code({ ...cumple, windowDays })).toEqual({ code: "WINDOW_OUT_OF_RANGE" });
    });
    it.each([0, 7])("acepta el borde %d", (windowDays) => {
      expect(code({ ...cumple, windowDays })).toBeNull();
    });
    it.each(["nth_in_month", "every_nth"] as const)("%s no lleva margen", (kind) => {
      expect(code({ ...mes, kind, windowDays: 3 })).toEqual({ code: "WINDOW_NOT_ALLOWED" });
    });
  });

  describe("no hay otro activo igual", () => {
    it("mismo tipo y mismo N", () => {
      expect(code(mes, [rule({ id: "9", kind: "nth_in_month", n: 4, percent: 5 })])).toEqual({ code: "DUPLICATE" });
      expect(code(diez, [rule({ id: "9", kind: "every_nth", n: 10, percent: 5 })])).toEqual({ code: "DUPLICATE" });
    });
    it("mismo tipo con otro N, u otro tipo con el mismo N, no es duplicado", () => {
      expect(code(mes, [rule({ id: "9", kind: "nth_in_month", n: 5, percent: 5 })])).toBeNull();
      expect(code(mes, [rule({ id: "9", kind: "every_nth", n: 4, percent: 5 })])).toBeNull();
    });
    it("de cumpleaños, uno solo activo", () => {
      expect(code(cumple, [rule({ id: "9", kind: "birthday", percent: 5, windowDays: 1 })])).toEqual({ code: "DUPLICATE" });
    });
    it("un apagado no cuenta: los demás son solo los activos", () => {
      expect(code(mes, [rule({ id: "9", kind: "nth_in_month", n: 4, percent: 99, active: false })])).toBeNull();
    });
  });

  describe("la suma de los activos no pasa de 100 % (S-4)", () => {
    it("caso 21: 70 % con otros que suman 40 % da 110 y no deja guardar", () => {
      expect(code({ ...mes, n: 7, percent: 70 }, SEED)).toEqual({ code: "TOTAL_OVER_100", total: 110 });
    });
    it("exactamente 100 % se puede (el borde es inclusivo); 101 %, no", () => {
      expect(code({ ...mes, n: 7, percent: 60 }, SEED)).toBeNull();
      expect(code({ ...mes, n: 7, percent: 61 }, SEED)).toEqual({ code: "TOTAL_OVER_100", total: 101 });
    });
    it("al editar, los demás no incluyen al editado: pasar el 4.º corte de 10 % a 12 % da 42 %", () => {
      expect(code({ ...mes, percent: 12 }, [DIEZ, CUMPLE])).toBeNull();
      expect(code({ ...mes, percent: 71 }, [DIEZ, CUMPLE])).toEqual({ code: "TOTAL_OVER_100", total: 101 });
    });
    it("un apagado no suma", () => {
      const off = rule({ id: "9", kind: "every_nth", n: 5, percent: 90, active: false });
      expect(code({ ...mes, percent: 50 }, [DIEZ, off])).toBeNull();
    });
  });

  describe("un beneficio que se guarda apagado solo valida la forma (RF-3)", () => {
    it("no revisa duplicado ni suma", () => {
      expect(code(mes, [rule({ id: "9", kind: "nth_in_month", n: 4 })], false)).toBeNull();
      expect(code({ ...mes, n: 7, percent: 70 }, SEED, false)).toBeNull();
    });
    it("pero igual rechaza una forma inválida", () => {
      expect(code({ ...mes, percent: 0 }, [], false)).toEqual({ code: "PERCENT_OUT_OF_RANGE" });
      expect(code({ ...mes, n: 21 }, [], false)).toEqual({ code: "N_OUT_OF_RANGE" });
      expect(code({ ...cumple, windowDays: 8 }, [], false)).toEqual({ code: "WINDOW_OUT_OF_RANGE" });
    });
  });

  describe("orden de los errores: forma, duplicado, suma", () => {
    it("la forma gana al duplicado y a la suma", () => {
      const dup = rule({ id: "9", kind: "nth_in_month", n: 4, percent: 99 });
      expect(code({ ...mes, percent: 0 }, [dup])).toEqual({ code: "PERCENT_OUT_OF_RANGE" });
    });
    it("el duplicado gana a la suma", () => {
      const dup = rule({ id: "9", kind: "nth_in_month", n: 4, percent: 99 });
      expect(code({ ...mes, percent: 50 }, [dup])).toEqual({ code: "DUPLICATE" });
    });
    it("el N se revisa antes que el porcentaje y este antes que el margen", () => {
      expect(code({ ...mes, n: 0, percent: 0 })).toEqual({ code: "N_OUT_OF_RANGE" });
      expect(code({ ...cumple, percent: 0, windowDays: 9 })).toEqual({ code: "PERCENT_OUT_OF_RANGE" });
    });
  });
});

describe("applicableDiscounts (RF-7, RF-8, RF-12 a RF-14, RF-18)", () => {
  const apply = (over: Partial<Parameters<typeof applicableDiscounts>[0]> = {}) =>
    applicableDiscounts({
      rules: SEED,
      earns: true,
      countsForBenefits: true,
      date: day("2027-01-24"),
      visits: { lifetimeBefore: 3, inMonthBefore: 3 },
      birthday: null,
      birthdayYearsUsed: [],
      ...over,
    });

  it("caso 1: el 4.º corte del mes (3 previas del mes) recibe el 10 %", () => {
    expect(apply()).toEqual([A_MES]);
  });

  it("caso 2: el 5.º corte del mes no recibe el descuento del mes (S-1: solo la visita N)", () => {
    expect(apply({ visits: { lifetimeBefore: 4, inMonthBefore: 4 } })).toEqual([]);
    expect(apply({ visits: { lifetimeBefore: 2, inMonthBefore: 2 } })).toEqual([]);
  });

  it("caso 3: el corte n.º 10 (9 previas) recibe el 15 %; del 11.º al 19.º no; el 20.º vuelve a tenerlo (S-2)", () => {
    expect(apply({ visits: { lifetimeBefore: 9, inMonthBefore: 0 } })).toEqual([A_DIEZ]);
    for (let before = 10; before <= 18; before++) {
      expect(apply({ visits: { lifetimeBefore: before, inMonthBefore: 0 } }), `${before + 1}.º corte`).toEqual([]);
    }
    expect(apply({ visits: { lifetimeBefore: 19, inMonthBefore: 0 } })).toEqual([A_DIEZ]);
    expect(apply({ visits: { lifetimeBefore: 29, inMonthBefore: 0 } })).toEqual([A_DIEZ]);
    expect(apply({ visits: { lifetimeBefore: 8, inMonthBefore: 0 } })).toEqual([]);
  });

  it("caso 4: el 4.º del mes que es además el corte n.º 10 recibe los dos", () => {
    expect(apply({ visits: { lifetimeBefore: 9, inMonthBefore: 3 } })).toEqual([A_MES, A_DIEZ]);
  });

  it("caso 5: los tres a la vez, en el orden del mes, de las visitas y del cumpleaños", () => {
    const all = apply({ visits: { lifetimeBefore: 9, inMonthBefore: 3 }, birthday: { day: 24, month: 1 } });
    expect(all).toEqual([A_MES, A_DIEZ, A_CUMPLE]);
  });

  it("caso 9 y RF-18: si el servicio no suma, no hay descuento aunque toque el 4.º", () => {
    expect(apply({ countsForBenefits: false, birthday: { day: 24, month: 1 } })).toEqual([]);
  });

  it("RF-8: quien no acumula (el invitado) no recibe descuentos", () => {
    expect(apply({ earns: false, birthday: { day: 24, month: 1 } })).toEqual([]);
  });

  it("caso 19: un beneficio apagado no se aplica; encendido de nuevo, sí", () => {
    expect(apply({ rules: [{ ...MES, active: false }, DIEZ] })).toEqual([]);
    expect(apply({ rules: [MES, DIEZ] })).toEqual([A_MES]);
  });

  it("caso 19: el porcentaje editado es el que se aplica (10 % a 12 %)", () => {
    expect(apply({ rules: [{ ...MES, percent: 12 }] })).toEqual([{ ...A_MES, percent: 12 }]);
  });

  it("caso 20: con el N cambiado a 3, la 3.ª visita del mes recibe el 10 % y la 4.ª ya no", () => {
    const tres = { ...MES, n: 3 };
    expect(apply({ rules: [tres], visits: { lifetimeBefore: 2, inMonthBefore: 2 } })).toEqual([{ ...A_MES, n: 3 }]);
    expect(apply({ rules: [tres], visits: { lifetimeBefore: 3, inMonthBefore: 3 } })).toEqual([]);
  });

  it("el orden es el del tipo, después el N, sin depender del orden en que llegan las reglas", () => {
    const cinco = rule({ id: "7", kind: "every_nth", n: 5, percent: 5 });
    const visits = { lifetimeBefore: 9, inMonthBefore: 3 };
    const expected = [A_MES, applied(cinco), A_DIEZ, A_CUMPLE];
    const birthday = { day: 24, month: 1 };
    expect(apply({ rules: [CUMPLE, DIEZ, cinco, MES], visits, birthday })).toEqual(expected);
    expect(apply({ rules: [DIEZ, MES, CUMPLE, cinco], visits, birthday })).toEqual(expected);
  });

  it("dos reglas del mismo tipo y N (no pasa en la base) se ordenan por id: el resultado es determinista", () => {
    const a = rule({ id: "5", kind: "every_nth", n: 10, percent: 5 });
    const b = rule({ id: "8", kind: "every_nth", n: 10, percent: 7 });
    const visits = { lifetimeBefore: 9, inMonthBefore: 0 };
    expect(apply({ rules: [b, a], visits }).map((x) => x.ruleId)).toEqual(["5", "8"]);
    expect(apply({ rules: [a, b], visits }).map((x) => x.ruleId)).toEqual(["5", "8"]);
  });

  it("una regla de visitas sin N, o de cumpleaños sin margen, no se aplica (datos inválidos que la base no deja)", () => {
    const sinN = rule({ id: "8", kind: "nth_in_month", n: null });
    const sinMargen = rule({ id: "9", kind: "birthday", windowDays: null });
    expect(apply({ rules: [sinN, sinMargen], birthday: { day: 24, month: 1 } })).toEqual([]);
  });

  describe("cumpleaños (RF-14, S-9)", () => {
    const only = [CUMPLE];
    const cumple = (date: string, extra: Partial<Parameters<typeof applicableDiscounts>[0]> = {}) =>
      apply({ rules: only, date: day(date), birthday: { day: 12, month: 3 }, ...extra });

    it("caso 15: el primer y el último día de la ventana reciben el descuento; el anterior y el siguiente, no", () => {
      expect(cumple("2027-03-09")).toEqual([A_CUMPLE]);
      expect(cumple("2027-03-12")).toEqual([A_CUMPLE]);
      expect(cumple("2027-03-15")).toEqual([A_CUMPLE]);
      expect(cumple("2027-03-08")).toEqual([]);
      expect(cumple("2027-03-16")).toEqual([]);
    });

    it("caso 15 con la hora: un turno a las 23:30 del último día entra y uno a las 00:00 del siguiente no", () => {
      const lastNight = localDateOf(at("2027-03-15T23:30"));
      const midnight = localDateOf(at("2027-03-16T00:00"));
      expect(apply({ rules: only, date: lastNight, birthday: { day: 12, month: 3 } })).toEqual([A_CUMPLE]);
      expect(apply({ rules: only, date: midnight, birthday: { day: 12, month: 3 } })).toEqual([]);
    });

    it("caso 17: sin cumpleaños cargado no hay descuento", () => {
      expect(cumple("2027-03-12", { birthday: null })).toEqual([]);
    });

    it("una vez por cumpleaños: si el año ya se usó, no vuelve a aplicarse", () => {
      expect(cumple("2027-03-12", { birthdayYearsUsed: [2027] })).toEqual([]);
      expect(cumple("2027-03-12", { birthdayYearsUsed: [2026, 2028] })).toEqual([A_CUMPLE]);
    });

    it("caso 14: el 31/12 es del cumpleaños del 2/1 del año siguiente; el 3/1 ya lo usó; el 31/12 de un año después es otro", () => {
      const nye = { birthday: { day: 2, month: 1 } };
      expect(cumple("2026-12-31", nye)).toEqual([A_CUMPLE]);
      expect(cumple("2027-01-03", { ...nye, birthdayYearsUsed: [2027] })).toEqual([]);
      expect(cumple("2027-12-31", { ...nye, birthdayYearsUsed: [2027] })).toEqual([A_CUMPLE]);
    });

    it("caso 13: el 29/2 recibe el descuento del 25/2 al 3/3 en 2027 y del 26/2 al 3/3 en 2028", () => {
      const leap = { birthday: { day: 29, month: 2 } };
      expect(cumple("2027-02-24", leap)).toEqual([]);
      expect(cumple("2027-02-25", leap)).toEqual([A_CUMPLE]);
      expect(cumple("2027-03-03", leap)).toEqual([A_CUMPLE]);
      expect(cumple("2028-02-25", leap)).toEqual([]);
      expect(cumple("2028-02-26", leap)).toEqual([A_CUMPLE]);
      expect(cumple("2028-03-04", leap)).toEqual([]);
    });

    it("el margen sale de la regla", () => {
      const sieteDias = rule({ id: "3", kind: "birthday", percent: 15, windowDays: 7 });
      expect(cumple("2027-03-19", { rules: [sieteDias] })).toEqual([A_CUMPLE]);
      expect(cumple("2027-03-19")).toEqual([]);
    });
  });
});

describe("settle (RF-15, RF-16, RNF-3)", () => {
  const CORTE = 1_800_000;
  const COMPLETO = 2_000_000;

  it("sin descuentos, el final es el base", () => {
    expect(settle(CORTE, [])).toEqual({ baseCents: CORTE, discounts: [], discountCents: 0, finalCents: CORTE });
  });

  it("caso 1: Corte $ 18.000 con 10 % → descuento $ 1.800, final $ 16.200", () => {
    expect(settle(CORTE, [A_MES])).toEqual({
      baseCents: 1_800_000,
      discounts: [{ ...A_MES, amountCents: 180_000 }],
      discountCents: 180_000,
      finalCents: 1_620_000,
    });
  });

  it("caso 3: el corte n.º 10 con 15 % → $ 2.700, final $ 15.300", () => {
    const s = settle(CORTE, [A_DIEZ]);
    expect([s.discountCents, s.finalCents]).toEqual([270_000, 1_530_000]);
  });

  it("caso 4: 10 % + 15 % = 25 % → $ 4.500, final $ 13.500", () => {
    const s = settle(CORTE, [A_MES, A_DIEZ]);
    expect(s.discounts.map((d) => d.amountCents)).toEqual([180_000, 270_000]);
    expect([s.discountCents, s.finalCents]).toEqual([450_000, 1_350_000]);
  });

  it("caso 5: los tres en un Completo de $ 20.000 → 40 % = $ 8.000, final $ 12.000", () => {
    const s = settle(COMPLETO, [A_MES, A_DIEZ, A_CUMPLE]);
    expect(s.discounts.map((d) => d.amountCents)).toEqual([200_000, 300_000, 300_000]);
    expect([s.discountCents, s.finalCents]).toEqual([800_000, 1_200_000]);
  });

  it("cada monto se redondea hacia abajo sobre el precio base: el detalle suma exactamente el total (DT-6)", () => {
    // 12.345 centavos: 10 % = 1.234,5 → 1.234; 15 % = 1.851,75 → 1.851.
    const s = settle(12_345, [A_MES, A_DIEZ]);
    expect(s.discounts.map((d) => d.amountCents)).toEqual([1_234, 1_851]);
    expect([s.discountCents, s.finalCents]).toEqual([3_085, 9_260]);
    // Dos del 33 % sobre 999: 329 + 329 = 658 (redondear el 66 % una vez daría 659).
    const two = settle(999, [{ ...A_MES, percent: 33 }, { ...A_DIEZ, percent: 33 }]);
    expect(two.discounts.map((d) => d.amountCents)).toEqual([329, 329]);
    expect(two.discountCents).toBe(658);
  });

  it("caso 33: con 100 % el final es 0 y la visita cuenta igual", () => {
    const s = settle(CORTE, [{ ...A_MES, percent: 100 }]);
    expect([s.discountCents, s.finalCents]).toEqual([1_800_000, 0]);
    expect(s.discounts).toHaveLength(1);
  });

  it("RF-16: si los porcentajes suman más que el precio, el descuento se recorta al base y el detalle sigue sumando el total", () => {
    const s = settle(1_000, [
      { ...A_MES, percent: 60 },
      { ...A_DIEZ, percent: 60 },
    ]);
    expect(s.discounts.map((d) => d.amountCents)).toEqual([600, 400]);
    expect([s.discountCents, s.finalCents]).toEqual([1_000, 0]);
  });

  it("un descuento que queda en 0 por el recorte se descarta del detalle", () => {
    const s = settle(1_000, [
      { ...A_MES, percent: 100 },
      { ...A_DIEZ, percent: 15 },
      { ...A_CUMPLE, percent: 15 },
    ]);
    expect(s.discounts.map((d) => [d.ruleId, d.amountCents])).toEqual([["1", 1_000]]);
    expect([s.discountCents, s.finalCents]).toEqual([1_000, 0]);
  });

  it("un descuento de monto 0 (precio muy chico) se descarta; con base 0 no hay nada", () => {
    expect(settle(5, [A_MES])).toEqual({ baseCents: 5, discounts: [], discountCents: 0, finalCents: 5 });
    expect(settle(0, [A_MES, A_DIEZ])).toEqual({ baseCents: 0, discounts: [], discountCents: 0, finalCents: 0 });
  });

  it("conserva los datos de cada beneficio con el monto agregado, en el orden recibido", () => {
    const s = settle(CORTE, [A_DIEZ, A_MES]);
    expect(s.discounts).toEqual([
      { ruleId: "2", kind: "every_nth", n: 10, percent: 15, amountCents: 270_000 },
      { ruleId: "1", kind: "nth_in_month", n: 4, percent: 10, amountCents: 180_000 },
    ]);
  });

  it("rechaza un precio base que no son centavos enteros o es negativo", () => {
    for (const base of [1.5, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => settle(base, [A_MES]), String(base)).toThrow("Precio base inválido");
    }
  });

  it("rechaza un porcentaje que no es entero de 1 a 100", () => {
    for (const percent of [10.5, 0, -10, 101, Number.NaN]) {
      expect(() => settle(CORTE, [{ ...A_MES, percent }]), String(percent)).toThrow("Porcentaje inválido");
    }
  });

  it("los mensajes de error no llevan el monto ni el porcentaje (RNF-7: nada de montos en los registros)", () => {
    const fail = (fn: () => unknown): Error => {
      try {
        fn();
      } catch (e) {
        return e as Error;
      }
      throw new Error("no falló");
    };
    for (const base of [1.5, -1, 123_456_789.5]) {
      const e = fail(() => settle(base, [A_MES]));
      expect(e).toBeInstanceOf(Error);
      expect(e.message, String(base)).toBe("Precio base inválido");
    }
    for (const percent of [10.5, 0, 101, 77.7]) {
      const e = fail(() => settle(CORTE, [{ ...A_MES, percent }]));
      expect(e).toBeInstanceOf(Error);
      expect(e.message, String(percent)).toBe("Porcentaje inválido");
    }
  });

  it("invariantes: Σ del detalle = descuento total, final = base − total y nunca negativo", () => {
    const bases = [0, 1, 99, 100, 999, 12_345, 1_800_000, 2_000_000, 7_000_000, 999_999_900];
    const combos = [[10], [10, 15], [10, 15, 15], [60, 60], [100], [100, 100], [33, 33, 34], [1, 1, 1, 1, 1], [99, 99]];
    for (const base of bases) {
      for (const percents of combos) {
        const s = settle(base, percents.map((percent, i) => ({ ...A_MES, ruleId: String(i), percent })));
        const sum = s.discounts.reduce((acc, d) => acc + d.amountCents, 0);
        expect(sum, `base ${base} ${percents}`).toBe(s.discountCents);
        expect(s.finalCents, `base ${base} ${percents}`).toBe(base - s.discountCents);
        expect(s.finalCents).toBeGreaterThanOrEqual(0);
        expect(s.discounts.every((d) => d.amountCents > 0)).toBe(true);
        expect(Number.isInteger(s.discountCents)).toBe(true);
      }
    }
  });
});

describe("monthStartOf y sameMonth (caso 35, skill fechas-locales)", () => {
  it("el comienzo del mes de un día", () => {
    expect(monthStartOf(day("2027-01-24"))).toBe("2027-01-01");
    expect(monthStartOf(day("2027-02-01"))).toBe("2027-02-01");
    expect(monthStartOf(day("2026-12-31"))).toBe("2026-12-01");
  });

  it("dos días son del mismo mes si coinciden año y mes", () => {
    expect(sameMonth(day("2027-01-01"), day("2027-01-31"))).toBe(true);
    expect(sameMonth(day("2027-01-31"), day("2027-02-01"))).toBe(false);
    expect(sameMonth(day("2027-01-15"), day("2028-01-15"))).toBe(false);
  });

  it("casos 7 y 35: 23:30 del 31/1 es enero y 00:00 del 1/2 es febrero, en hora de Buenos Aires", () => {
    // 23:30 del 31/1 en Buenos Aires es 02:30 del 1/2 en UTC.
    expect(monthStartOf(localDateOf(at("2027-01-31T23:30")))).toBe("2027-01-01");
    expect(monthStartOf(localDateOf(at("2027-02-01T00:00")))).toBe("2027-02-01");
    expect(sameMonth(localDateOf(at("2027-01-31T23:59")), localDateOf(at("2027-02-01T00:00")))).toBe(false);
  });
});

describe("benefitProgress (RF-27 a RF-29)", () => {
  const summary = (over: Partial<VisitSummary> = {}): VisitSummary => ({
    lifetimeBefore: 0,
    inMonthBefore: 0,
    lifetimeTotal: 0,
    inMonthNow: 0,
    birthdayYearsUsed: [],
    discounts: { count: 0, cents: 0 },
    ...over,
  });
  const progress = (over: Partial<Parameters<typeof benefitProgress>[0]> = {}) =>
    benefitProgress({ rules: SEED, summary: summary(), birthday: null, earns: true, now: at("2027-01-24T12:00"), ...over });
  const byKind = (kind: BenefitRule["kind"], over: Partial<Parameters<typeof benefitProgress>[0]> = {}) =>
    progress(over).find((p) => p.kind === kind);

  describe('"del mes": "3 de 4 cortes este mes"', () => {
    it("cuenta las visitas del mes en curso", () => {
      expect(byKind("nth_in_month", { summary: summary({ inMonthNow: 2 }) })).toEqual({
        kind: "nth_in_month", ruleId: "1", n: 4, percent: 10, done: 2, state: "counting",
      });
      expect(byKind("nth_in_month", { summary: summary({ inMonthNow: 0 }) })).toMatchObject({ done: 0, state: "counting" });
    });

    it("cuando falta una sola: el próximo corte tiene el descuento (RF-28)", () => {
      expect(byKind("nth_in_month", { summary: summary({ inMonthNow: 3 }) })).toMatchObject({ done: 3, state: "next_has_discount" });
    });

    it("cuando ya completó las del mes: completó, y la cuenta no pasa de N (RF-28)", () => {
      expect(byKind("nth_in_month", { summary: summary({ inMonthNow: 4 }) })).toMatchObject({ done: 4, state: "completed" });
      expect(byKind("nth_in_month", { summary: summary({ inMonthNow: 6 }) })).toMatchObject({ done: 4, state: "completed" });
    });

    it("caso 20: con el N en 3, 2 visitas ya dicen 'próximo corte' y 3 dicen 'completó'", () => {
      const tres = [{ ...MES, n: 3 }];
      expect(byKind("nth_in_month", { rules: tres, summary: summary({ inMonthNow: 2 }) })).toMatchObject({
        n: 3, done: 2, state: "next_has_discount",
      });
      expect(byKind("nth_in_month", { rules: tres, summary: summary({ inMonthNow: 3 }) })).toMatchObject({
        n: 3, done: 3, state: "completed",
      });
    });

    it("caso 8: al empezar el mes la barra dice 0 de 4 y la de 7 de 10 no cambia", () => {
      const s = summary({ inMonthNow: 0, lifetimeTotal: 7 });
      expect(byKind("nth_in_month", { summary: s })).toMatchObject({ done: 0, state: "counting" });
      expect(byKind("every_nth", { summary: s })).toMatchObject({ done: 7, state: "counting" });
    });

    it("con N = 1: sin visitas el próximo corte ya tiene el descuento y con una completó", () => {
      const uno = [{ ...MES, n: 1 }];
      expect(byKind("nth_in_month", { rules: uno, summary: summary({ inMonthNow: 0 }) })).toMatchObject({ done: 0, state: "next_has_discount" });
      expect(byKind("nth_in_month", { rules: uno, summary: summary({ inMonthNow: 1 }) })).toMatchObject({ done: 1, state: "completed" });
    });
  });

  describe('"corte n.º N": "7 de 10 cortes"', () => {
    it("son las visitas desde el último corte n.º N: el total módulo N", () => {
      expect(byKind("every_nth", { summary: summary({ lifetimeTotal: 7 }) })).toEqual({
        kind: "every_nth", ruleId: "2", n: 10, percent: 15, done: 7, state: "counting",
      });
      expect(byKind("every_nth", { summary: summary({ lifetimeTotal: 17 }) })).toMatchObject({ done: 7, state: "counting" });
    });

    it("con N − 1 visitas, el próximo corte tiene el descuento (también en la 2.ª vuelta)", () => {
      expect(byKind("every_nth", { summary: summary({ lifetimeTotal: 9 }) })).toMatchObject({ done: 9, state: "next_has_discount" });
      expect(byKind("every_nth", { summary: summary({ lifetimeTotal: 19 }) })).toMatchObject({ done: 9, state: "next_has_discount" });
    });

    it("al llegar a N vuelve a empezar", () => {
      expect(byKind("every_nth", { summary: summary({ lifetimeTotal: 10 }) })).toMatchObject({ done: 0, state: "counting" });
      expect(byKind("every_nth", { summary: summary({ lifetimeTotal: 0 }) })).toMatchObject({ done: 0, state: "counting" });
    });

    it("con N = 1 todos los cortes tienen el descuento", () => {
      const uno = [{ ...DIEZ, n: 1 }];
      expect(byKind("every_nth", { rules: uno, summary: summary({ lifetimeTotal: 0 }) })).toMatchObject({ done: 0, state: "next_has_discount" });
      expect(byKind("every_nth", { rules: uno, summary: summary({ lifetimeTotal: 5 }) })).toMatchObject({ done: 0, state: "next_has_discount" });
    });
  });

  describe("reglas y orden", () => {
    it("solo las reglas activas, en el orden del mes, las visitas y el cumpleaños", () => {
      expect(progress({ rules: [CUMPLE, DIEZ, MES] }).map((p) => p.kind)).toEqual(["nth_in_month", "every_nth", "birthday"]);
      expect(progress({ rules: [{ ...MES, active: false }, DIEZ, CUMPLE] }).map((p) => p.kind)).toEqual(["every_nth", "birthday"]);
      expect(progress({ rules: [{ ...MES, active: false }, { ...DIEZ, active: false }, { ...CUMPLE, active: false }] })).toEqual([]);
      expect(progress({ rules: [] })).toEqual([]);
    });

    it("quien no acumula no tiene progreso", () => {
      expect(progress({ earns: false, birthday: { day: 12, month: 3 } })).toEqual([]);
    });

    it("una regla de visitas sin N o de cumpleaños sin margen no se muestra", () => {
      const sinN = rule({ id: "8", kind: "every_nth", n: null });
      const sinMargen = rule({ id: "9", kind: "birthday", windowDays: null });
      expect(progress({ rules: [sinN, sinMargen], birthday: { day: 12, month: 3 } })).toEqual([]);
    });
  });

  describe("cumpleaños: un estado, no una barra (S-10, RF-29)", () => {
    const cumple = (nowLocal: string, over: Partial<Parameters<typeof benefitProgress>[0]> = {}) =>
      progress({
        rules: [CUMPLE],
        birthday: { day: 12, month: 3 },
        now: at(nowLocal),
        ...over,
      })[0];

    it("sin cumpleaños cargado", () => {
      expect(cumple("2027-03-10T12:00", { birthday: null })).toEqual({
        kind: "birthday", ruleId: "3", percent: 15, state: "no_birthday",
      });
    });

    it("esperando: trae las fechas de la ventana", () => {
      expect(cumple("2027-03-05T12:00")).toEqual({
        kind: "birthday", ruleId: "3", percent: 15, state: "upcoming", from: "2027-03-09", to: "2027-03-15",
      });
      expect(cumple("2027-03-08T23:30")).toMatchObject({ state: "upcoming", from: "2027-03-09" });
    });

    it("en su ventana: del primer al último día, incluso a las 00:00 y a las 23:30", () => {
      const expected = { kind: "birthday", ruleId: "3", percent: 15, state: "in_window", from: "2027-03-09", to: "2027-03-15" };
      expect(cumple("2027-03-09T00:00")).toEqual(expected);
      expect(cumple("2027-03-12T12:00")).toEqual(expected);
      expect(cumple("2027-03-15T23:30")).toEqual(expected);
    });

    it("ya usado: solo si ese cumpleaños de ese año está usado", () => {
      expect(cumple("2027-03-12T12:00", { summary: summary({ birthdayYearsUsed: [2027] }) })).toMatchObject({
        state: "used", from: "2027-03-09", to: "2027-03-15",
      });
      expect(cumple("2027-03-12T12:00", { summary: summary({ birthdayYearsUsed: [2026, 2028] }) })).toMatchObject({ state: "in_window" });
    });

    it("pasada la ventana, lo próximo es el cumpleaños del año siguiente (también si el actual estaba usado)", () => {
      const expected = { state: "upcoming", from: "2028-03-09", to: "2028-03-15" };
      expect(cumple("2027-03-16T00:00")).toMatchObject(expected);
      expect(cumple("2027-03-16T00:00", { summary: summary({ birthdayYearsUsed: [2027] }) })).toMatchObject(expected);
    });

    it("cruce de año (caso 14): el 31/12 ya está en la ventana del 2/1 siguiente, que es el cumpleaños de 2027", () => {
      const jan = { birthday: { day: 2, month: 1 } };
      expect(cumple("2026-12-31T12:00", jan)).toMatchObject({ state: "in_window", from: "2026-12-30", to: "2027-01-05" });
      expect(cumple("2026-12-31T12:00", { ...jan, summary: summary({ birthdayYearsUsed: [2027] }) })).toMatchObject({ state: "used" });
      expect(cumple("2026-12-31T12:00", { ...jan, summary: summary({ birthdayYearsUsed: [2026] }) })).toMatchObject({ state: "in_window" });
      expect(cumple("2026-12-29T12:00", jan)).toMatchObject({ state: "upcoming", from: "2026-12-30" });
    });

    it("una ventana del año anterior que llega a enero cuenta con el año de su cumpleaños (31/12)", () => {
      const nye = { birthday: { day: 31, month: 12 } };
      expect(cumple("2027-01-02T12:00", nye)).toMatchObject({ state: "in_window", from: "2026-12-28", to: "2027-01-03" });
      expect(cumple("2027-01-02T12:00", { ...nye, summary: summary({ birthdayYearsUsed: [2026] }) })).toMatchObject({ state: "used" });
      expect(cumple("2027-01-02T12:00", { ...nye, summary: summary({ birthdayYearsUsed: [2027] }) })).toMatchObject({ state: "in_window" });
      expect(cumple("2027-01-04T12:00", nye)).toMatchObject({ state: "upcoming", from: "2027-12-28", to: "2028-01-03" });
    });

    it("caso 13: el 29/2 usa el 28/2 en 2027 y el 29/2 en 2028", () => {
      const leap = { birthday: { day: 29, month: 2 } };
      expect(cumple("2027-02-26T12:00", leap)).toMatchObject({ state: "in_window", from: "2027-02-25", to: "2027-03-03" });
      expect(cumple("2027-03-05T12:00", leap)).toMatchObject({ state: "upcoming", from: "2028-02-26", to: "2028-03-03" });
    });

    it("el día se toma en hora de Buenos Aires (23:30 del 8/3 es 02:30 del 9/3 en UTC y todavía es 'pronto')", () => {
      expect(cumple("2027-03-08T23:30")).toMatchObject({ state: "upcoming" });
      expect(cumple("2027-03-09T00:00")).toMatchObject({ state: "in_window" });
    });
  });
});

describe("nextCutBenefits (RF-33, RF-34, casos 26 y 38)", () => {
  const summary = (over: Partial<VisitSummary> = {}): VisitSummary => ({
    lifetimeBefore: 2,
    inMonthBefore: 2,
    lifetimeTotal: 2,
    inMonthNow: 2,
    birthdayYearsUsed: [],
    discounts: { count: 0, cents: 0 },
    ...over,
  });
  const next = (over: Partial<Parameters<typeof nextCutBenefits>[0]> = {}) =>
    nextCutBenefits({
      rules: SEED,
      summary: summary(),
      thisCounts: true,
      turnDate: day("2027-01-28"),
      now: at("2027-01-28T18:00"),
      ...over,
    });

  it("caso 26: al marcar la 3.ª visita del mes el 28/1, el próximo corte tiene el 10 % del mes", () => {
    expect(next()).toEqual([A_MES]);
  });

  it("caso 26: si ese turno de enero se marca el 2/2, no hay aviso 'del mes' (RF-34)", () => {
    expect(next({ now: at("2027-02-02T10:00") })).toEqual([]);
  });

  it("caso 26: con 9 visitas en total (8 antes de esta) el próximo es el n.º 10", () => {
    expect(next({ summary: summary({ lifetimeBefore: 8, lifetimeTotal: 8, inMonthBefore: 0, inMonthNow: 0 }) })).toEqual([A_DIEZ]);
  });

  it("caso 26: con las dos condiciones, devuelve las dos", () => {
    expect(next({ summary: summary({ lifetimeBefore: 8, lifetimeTotal: 8 }) })).toEqual([A_MES, A_DIEZ]);
  });

  it("sin que el mes se cumpla ni el N: nada", () => {
    expect(next({ summary: summary({ lifetimeBefore: 4, lifetimeTotal: 4, inMonthBefore: 1, inMonthNow: 1 }) })).toEqual([]);
    // Ya era la 4.ª del mes: el próximo es el 5.º y no recibe el descuento del mes (S-1).
    expect(next({ summary: summary({ inMonthBefore: 3, inMonthNow: 3, lifetimeBefore: 3, lifetimeTotal: 3 }) })).toEqual([]);
  });

  it("un turno de un mes anterior marcado ahora: el aviso de visitas sale igual, el del mes no (RF-34)", () => {
    const s = summary({ lifetimeBefore: 8, lifetimeTotal: 8 });
    expect(next({ summary: s, now: at("2027-02-02T10:00") })).toEqual([A_DIEZ]);
  });

  it("si la visita no suma (otro servicio), no hay aviso", () => {
    expect(next({ thisCounts: false })).toEqual([]);
    expect(next({ thisCounts: false, summary: summary({ lifetimeBefore: 8, lifetimeTotal: 8 }) })).toEqual([]);
  });

  it("caso 38: si ya hay una visita posterior al turno, el 'próximo corte' ya pasó y no hay aviso", () => {
    // lifetimeTotal − lifetimeBefore = 1: hay una visita con inicio posterior.
    expect(next({ summary: summary({ lifetimeBefore: 8, lifetimeTotal: 9 }) })).toEqual([]);
    expect(next({ summary: summary({ lifetimeBefore: 2, lifetimeTotal: 3 }) })).toEqual([]);
  });

  it("sin visitas posteriores (lifetimeTotal igual a lifetimeBefore) el aviso sale", () => {
    expect(next({ summary: summary({ lifetimeBefore: 8, lifetimeTotal: 8 }) })).toEqual([A_MES, A_DIEZ]);
  });

  it("nunca incluye el cumpleaños, que tiene su propio aviso (S-14)", () => {
    expect(next().some((a) => a.kind === "birthday")).toBe(false);
  });

  it("los beneficios apagados no se anuncian", () => {
    expect(next({ rules: [{ ...MES, active: false }, DIEZ, CUMPLE] })).toEqual([]);
  });

  it("devuelve el porcentaje y el N de cada regla, para el texto del aviso", () => {
    const una = summary({ lifetimeBefore: 1, lifetimeTotal: 1, inMonthBefore: 1, inMonthNow: 1 });
    expect(next({ rules: [{ ...MES, n: 3, percent: 12 }], summary: una })).toEqual([
      { ruleId: "1", kind: "nth_in_month", n: 3, percent: 12 },
    ]);
  });
});
