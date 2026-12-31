import { addDays, dayOfMonth, daysBetween, instantAt, localDate, type LocalDate, type MinuteOfDay } from "@/shared/kernel";

/** Día y mes de un cumpleaños, sin año (así se guarda en el perfil). */
export type MonthDay = { day: number; month: number };

/** RF-35, S-15: hora fija del aviso de cumpleaños, las 10:00 locales. Una constante con nombre: no se configura (hacerlo
 *  exigiría una columna en la fila de ajustes, su validación, su campo en Ajustes y su auditoría: fuera de la spec 009).
 *  El día de la corrida lo da `dailyJobDay(now, BIRTHDAY_NOTICE_MINUTE)` de Turnos, llamado desde `src/server`. */
export const BIRTHDAY_NOTICE_MINUTE: MinuteOfDay = 600;

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** El cumpleaños `b` en el año `year`. El 29/2 cuenta como 28/2 en un año que no es bisiesto (S-9, caso 13). */
export function birthdayIn(b: MonthDay, year: number): LocalDate {
  const day = b.month === 2 && b.day === 29 && !isLeapYear(year) ? 28 : b.day;
  return localDate(`${pad(year, 4)}-${pad(b.month)}-${pad(day)}`);
}

/**
 * La fecha del cumpleaños cuya ventana [occ − w, occ + w] contiene `date`, o null. Prueba los años y−1, y e y+1 (fin de
 * año, S-9). Con ventanas de hasta 15 días y un año entre cumpleaños, a lo sumo una coincide.
 */
export function birthdayOccurrence(b: MonthDay, date: LocalDate, windowDays: number): LocalDate | null {
  const year = Number(date.slice(0, 4));
  for (const y of [year - 1, year, year + 1]) {
    const occ = birthdayIn(b, y);
    if (Math.abs(daysBetween(occ, date)) <= windowDays) return occ;
  }
  return null;
}

/** El año del cumpleaños, no el del turno (caso 14: el 31/12 usa el cumpleaños del año siguiente). */
export const birthdayYear = (occ: LocalDate): number => Number(occ.slice(0, 4));

/**
 * La ventana de un cumpleaños: `from = occ − w`, `to = occ + w` (último día, **inclusive**) y `expiresAt` = el instante en
 * que empieza el día siguiente a `to` en hora local (las 00:00, **exclusivo**: el último milisegundo de `to` todavía está
 * dentro). El día que se muestra ("hasta el sábado 9") sale de `to`, nunca de `localDateOf(expiresAt)`.
 */
export function birthdayWindow(occ: LocalDate, windowDays: number): { from: LocalDate; to: LocalDate; expiresAt: Date } {
  const to = addDays(occ, windowDays);
  return { from: addDays(occ, -windowDays), to, expiresAt: instantAt(addDays(to, 1), 0) };
}

/**
 * Para el reloj (RF-35): los pares (día, mes) cuyo cumpleaños cae en [hoy − w, hoy + w]. Suma el (29, 2) si algún día del
 * rango es el 28/2 de un año que no es bisiesto. No repite: en un año bisiesto el 29/2 ya es un día del rango.
 */
export function birthdayPairsInWindow(today: LocalDate, windowDays: number): MonthDay[] {
  const pairs: MonthDay[] = [];
  for (let offset = -windowDays; offset <= windowDays; offset++) {
    const d = addDays(today, offset);
    const pair = { day: dayOfMonth(d), month: Number(d.slice(5, 7)) };
    pairs.push(pair);
    if (pair.month === 2 && pair.day === 28 && !isLeapYear(Number(d.slice(0, 4)))) pairs.push({ day: 29, month: 2 });
  }
  return pairs;
}
