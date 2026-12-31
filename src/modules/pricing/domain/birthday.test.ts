import { describe, expect, it } from "vitest";
import { addDays, formatWeekdayDay, instantAt, localDate, localDateOf } from "@/shared/kernel";
import {
  BIRTHDAY_NOTICE_MINUTE,
  birthdayIn,
  birthdayOccurrence,
  birthdayPairsInWindow,
  birthdayWindow,
  birthdayYear,
  isLeapYear,
} from "./birthday";

const day = localDate;

describe("isLeapYear", () => {
  it.each([2000, 2024, 2028, 2032])("%d es bisiesto", (year) => expect(isLeapYear(year)).toBe(true));
  it.each([1900, 2026, 2027, 2100])("%d no es bisiesto (los múltiplos de 100 no, salvo de 400)", (year) =>
    expect(isLeapYear(year)).toBe(false),
  );
});

describe("birthdayIn: el cumpleaños de un año (S-9)", () => {
  it("es la misma fecha en el año pedido", () => {
    expect(birthdayIn({ day: 12, month: 3 }, 2027)).toBe("2027-03-12");
    expect(birthdayIn({ day: 2, month: 1 }, 2028)).toBe("2028-01-02");
  });

  it("el 29/2 cuenta como 28/2 en un año que no es bisiesto, y es el 29/2 en uno que sí (caso 13)", () => {
    expect(birthdayIn({ day: 29, month: 2 }, 2027)).toBe("2027-02-28");
    expect(birthdayIn({ day: 29, month: 2 }, 2028)).toBe("2028-02-29");
    expect(birthdayIn({ day: 29, month: 2 }, 2100)).toBe("2100-02-28");
  });

  it("el 28/2 es siempre el 28/2", () => {
    expect(birthdayIn({ day: 28, month: 2 }, 2027)).toBe("2027-02-28");
    expect(birthdayIn({ day: 28, month: 2 }, 2028)).toBe("2028-02-28");
  });
});

describe("birthdayOccurrence (RF-14, casos 13 a 15)", () => {
  const cumple = { day: 12, month: 3 };

  it("caso 15: con margen 3 el primer y el último día reciben el cumpleaños; el anterior y el siguiente, no", () => {
    expect(birthdayOccurrence(cumple, day("2027-03-09"), 3)).toBe("2027-03-12");
    expect(birthdayOccurrence(cumple, day("2027-03-12"), 3)).toBe("2027-03-12");
    expect(birthdayOccurrence(cumple, day("2027-03-15"), 3)).toBe("2027-03-12");
    expect(birthdayOccurrence(cumple, day("2027-03-08"), 3)).toBeNull();
    expect(birthdayOccurrence(cumple, day("2027-03-16"), 3)).toBeNull();
  });

  it("caso 15 con la hora: las 23:30 del último día entran; las 00:00 del día siguiente, no (en Buenos Aires)", () => {
    const lastNight = new Date("2027-03-15T23:30:00-03:00"); // ya es el 16/3 en UTC
    const midnight = new Date("2027-03-16T00:00:00-03:00");
    expect(birthdayOccurrence(cumple, localDateOf(lastNight), 3)).toBe("2027-03-12");
    expect(birthdayOccurrence(cumple, localDateOf(midnight), 3)).toBeNull();
    const firstMorning = new Date("2027-03-09T00:00:00-03:00");
    const nightBefore = new Date("2027-03-08T23:30:00-03:00");
    expect(birthdayOccurrence(cumple, localDateOf(firstMorning), 3)).toBe("2027-03-12");
    expect(birthdayOccurrence(cumple, localDateOf(nightBefore), 3)).toBeNull();
  });

  it("margen 0: solo el día del cumpleaños; margen 7: una semana a cada lado", () => {
    expect(birthdayOccurrence(cumple, day("2027-03-12"), 0)).toBe("2027-03-12");
    expect(birthdayOccurrence(cumple, day("2027-03-11"), 0)).toBeNull();
    expect(birthdayOccurrence(cumple, day("2027-03-13"), 0)).toBeNull();
    expect(birthdayOccurrence(cumple, day("2027-03-05"), 7)).toBe("2027-03-12");
    expect(birthdayOccurrence(cumple, day("2027-03-19"), 7)).toBe("2027-03-12");
    expect(birthdayOccurrence(cumple, day("2027-03-04"), 7)).toBeNull();
    expect(birthdayOccurrence(cumple, day("2027-03-20"), 7)).toBeNull();
  });

  it("caso 13: el 29/2 en 2027 (no bisiesto) es el 28/2 y la ventana va del 25/2 al 3/3", () => {
    const leap = { day: 29, month: 2 };
    expect(birthdayOccurrence(leap, day("2027-02-24"), 3)).toBeNull();
    expect(birthdayOccurrence(leap, day("2027-02-25"), 3)).toBe("2027-02-28");
    expect(birthdayOccurrence(leap, day("2027-03-03"), 3)).toBe("2027-02-28");
    expect(birthdayOccurrence(leap, day("2027-03-04"), 3)).toBeNull();
  });

  it("caso 13: el 29/2 en 2028 (bisiesto) es el 29/2 y la ventana va del 26/2 al 3/3", () => {
    const leap = { day: 29, month: 2 };
    expect(birthdayOccurrence(leap, day("2028-02-25"), 3)).toBeNull();
    expect(birthdayOccurrence(leap, day("2028-02-26"), 3)).toBe("2028-02-29");
    expect(birthdayOccurrence(leap, day("2028-03-03"), 3)).toBe("2028-02-29");
    expect(birthdayOccurrence(leap, day("2028-03-04"), 3)).toBeNull();
  });

  it("caso 14: cumpleaños el 2/1 con margen 3: la ventana va del 30/12 al 5/1 y el 31/12 es del cumpleaños del año siguiente", () => {
    const cumple21 = { day: 2, month: 1 };
    expect(birthdayOccurrence(cumple21, day("2026-12-29"), 3)).toBeNull();
    expect(birthdayOccurrence(cumple21, day("2026-12-30"), 3)).toBe("2027-01-02");
    expect(birthdayOccurrence(cumple21, day("2026-12-31"), 3)).toBe("2027-01-02");
    expect(birthdayOccurrence(cumple21, day("2027-01-03"), 3)).toBe("2027-01-02");
    expect(birthdayOccurrence(cumple21, day("2027-01-05"), 3)).toBe("2027-01-02");
    expect(birthdayOccurrence(cumple21, day("2027-01-06"), 3)).toBeNull();
    // El 31/12 del año siguiente ya es de otro cumpleaños.
    expect(birthdayOccurrence(cumple21, day("2027-12-31"), 3)).toBe("2028-01-02");
  });

  it("un cumpleaños de fin de año alcanza los primeros días del año siguiente (el cumpleaños es del año anterior)", () => {
    const newYearsEve = { day: 31, month: 12 };
    expect(birthdayOccurrence(newYearsEve, day("2027-01-03"), 3)).toBe("2026-12-31");
    expect(birthdayOccurrence(newYearsEve, day("2027-01-04"), 3)).toBeNull();
    expect(birthdayOccurrence(newYearsEve, day("2026-12-28"), 3)).toBe("2026-12-31");
  });
});

describe("birthdayYear (caso 14)", () => {
  it("es el año del cumpleaños, no el del turno", () => {
    expect(birthdayYear(day("2027-01-02"))).toBe(2027);
    expect(birthdayYear(day("2026-12-31"))).toBe(2026);
    expect(birthdayYear(day("2028-02-29"))).toBe(2028);
  });
});

describe("birthdayWindow: ventana y vencimiento (RF-35)", () => {
  it("from = cumpleaños − margen, to = cumpleaños + margen (último día, inclusive)", () => {
    const w = birthdayWindow(day("2027-03-12"), 3);
    expect(w.from).toBe("2027-03-09");
    expect(w.to).toBe("2027-03-15");
  });

  it("expiresAt son las 00:00 locales del día siguiente a `to`", () => {
    const w = birthdayWindow(day("2027-03-12"), 3);
    expect(w.expiresAt.getTime()).toBe(new Date("2027-03-16T00:00:00-03:00").getTime());
    expect(w.expiresAt.getTime()).toBe(instantAt(day("2027-03-16"), 0).getTime());
  });

  it("el último milisegundo antes de expiresAt cae en `to`; expiresAt cae en el día siguiente (el borde es exclusivo)", () => {
    const w = birthdayWindow(day("2027-03-12"), 3);
    expect(localDateOf(new Date(w.expiresAt.getTime() - 1))).toBe(w.to);
    expect(localDateOf(w.expiresAt)).toBe("2027-03-16");
  });

  it('"hasta el sábado 9" sale de `to`, nunca del día de expiresAt', () => {
    // Cumpleaños el miércoles 6/1/2027 con margen 3: el último día es el sábado 9 y expiresAt ya es el domingo 10.
    const w = birthdayWindow(day("2027-01-06"), 3);
    expect(w.to).toBe("2027-01-09");
    expect(`hasta el ${formatWeekdayDay(w.to)}`).toBe("hasta el sábado 9");
    expect(formatWeekdayDay(localDateOf(w.expiresAt))).toBe("domingo 10");
  });

  it("con margen 0 la ventana es el día del cumpleaños", () => {
    const w = birthdayWindow(day("2027-03-12"), 0);
    expect(w.from).toBe("2027-03-12");
    expect(w.to).toBe("2027-03-12");
    expect(localDateOf(new Date(w.expiresAt.getTime() - 1))).toBe("2027-03-12");
    expect(localDateOf(w.expiresAt)).toBe("2027-03-13");
  });

  it("cruza el mes y el año (caso 14)", () => {
    const w = birthdayWindow(day("2027-01-02"), 3);
    expect(w.from).toBe("2026-12-30");
    expect(w.to).toBe("2027-01-05");
    expect(localDateOf(w.expiresAt)).toBe("2027-01-06");
    const endOfYear = birthdayWindow(day("2026-12-31"), 3);
    expect(endOfYear.to).toBe("2027-01-03");
    expect(localDateOf(endOfYear.expiresAt)).toBe("2027-01-04");
  });

  it("caso 13: la ventana del 29/2 sale de su ocurrencia del año", () => {
    const common = birthdayWindow(birthdayIn({ day: 29, month: 2 }, 2027), 3);
    expect([common.from, common.to]).toEqual(["2027-02-25", "2027-03-03"]);
    const leap = birthdayWindow(birthdayIn({ day: 29, month: 2 }, 2028), 3);
    expect([leap.from, leap.to]).toEqual(["2028-02-26", "2028-03-03"]);
  });
});

describe("birthdayPairsInWindow: quién cumple en la ventana de hoy (RF-35)", () => {
  it("son los (día, mes) de [hoy − margen, hoy + margen], en orden", () => {
    expect(birthdayPairsInWindow(day("2027-03-12"), 3)).toEqual([
      { day: 9, month: 3 },
      { day: 10, month: 3 },
      { day: 11, month: 3 },
      { day: 12, month: 3 },
      { day: 13, month: 3 },
      { day: 14, month: 3 },
      { day: 15, month: 3 },
    ]);
  });

  it("con margen 0 es solo hoy", () => {
    expect(birthdayPairsInWindow(day("2027-03-12"), 0)).toEqual([{ day: 12, month: 3 }]);
  });

  it("cruza el fin de año", () => {
    expect(birthdayPairsInWindow(day("2027-01-01"), 3)).toEqual([
      { day: 29, month: 12 },
      { day: 30, month: 12 },
      { day: 31, month: 12 },
      { day: 1, month: 1 },
      { day: 2, month: 1 },
      { day: 3, month: 1 },
      { day: 4, month: 1 },
    ]);
  });

  it("si el rango incluye el 28/2 de un año que no es bisiesto, suma el (29, 2)", () => {
    expect(birthdayPairsInWindow(day("2027-02-27"), 3)).toEqual([
      { day: 24, month: 2 },
      { day: 25, month: 2 },
      { day: 26, month: 2 },
      { day: 27, month: 2 },
      { day: 28, month: 2 },
      { day: 29, month: 2 },
      { day: 1, month: 3 },
      { day: 2, month: 3 },
    ]);
  });

  it("el (29, 2) entra también cuando el 28/2 es el primero o el último día del rango (no bisiesto)", () => {
    expect(birthdayPairsInWindow(day("2027-02-25"), 3)).toContainEqual({ day: 29, month: 2 }); // termina el 28/2
    expect(birthdayPairsInWindow(day("2027-03-03"), 3)).toContainEqual({ day: 29, month: 2 }); // empieza el 28/2
  });

  it("no suma el (29, 2) si el rango no incluye el 28/2 (no bisiesto)", () => {
    expect(birthdayPairsInWindow(day("2027-02-24"), 3)).not.toContainEqual({ day: 29, month: 2 }); // 21/2 al 27/2
    expect(birthdayPairsInWindow(day("2027-03-04"), 3)).not.toContainEqual({ day: 29, month: 2 }); // 1/3 al 7/3
  });

  it("en un año bisiesto el 29/2 entra una sola vez, por ser un día real del rango", () => {
    const pairs = birthdayPairsInWindow(day("2028-02-27"), 3);
    expect(pairs.filter((p) => p.day === 29 && p.month === 2)).toHaveLength(1);
    expect(pairs).toHaveLength(7);
  });

  it("en un año bisiesto, un rango que termina el 28/2 no incluye el (29, 2)", () => {
    expect(birthdayPairsInWindow(day("2028-02-25"), 3)).not.toContainEqual({ day: 29, month: 2 });
  });

  it("coincide con birthdayOccurrence: un cumpleaños está en la lista si y solo si su ventana contiene el día", () => {
    const allBirthdays = Array.from({ length: 366 }, (_, i) => {
      const d = new Date(Date.UTC(2028, 0, 1 + i));
      return { day: d.getUTCDate(), month: d.getUTCMonth() + 1 };
    });
    const range = (from: string, count: number) => Array.from({ length: count }, (_, i) => addDays(day(from), i));
    const borderDays = [
      ...range("2027-02-20", 17), // 20/2 al 8/3 de 2027 (no bisiesto)
      ...range("2028-02-23", 9), // 23/2 al 2/3 de 2028 (bisiesto)
      ...range("2026-12-27", 13), // fin de año
      day("2027-06-15"),
      day("2027-09-30"),
    ];
    for (const today of borderDays) {
      for (const margin of [0, 3, 7]) {
        const pairs = birthdayPairsInWindow(today, margin);
        for (const b of allBirthdays) {
          const inList = pairs.some((p) => p.day === b.day && p.month === b.month);
          expect(inList, `${today} margen ${margin} cumpleaños ${b.day}/${b.month}`).toBe(birthdayOccurrence(b, today, margin) !== null);
        }
      }
    }
  });
});

describe("BIRTHDAY_NOTICE_MINUTE (RF-35, S-15)", () => {
  it("el aviso sale a las 10:00 locales (minuto 600)", () => {
    expect(BIRTHDAY_NOTICE_MINUTE).toBe(600);
  });
});
