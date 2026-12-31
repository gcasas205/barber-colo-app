import { describe, expect, it } from "vitest";
import { localDate } from "@/shared/kernel";
import type { NoticeData } from "./notice";
import { NOTICE_LIMITS, relativeDay, renderNotice } from "./render";

const at = (hhmm: string, day = "2026-12-17") => new Date(`${day}T${hhmm}:00-03:00`);
// Jueves 17 de diciembre de 2026, 10:00 de Buenos Aires.
const now = at("10:00");

describe("relativeDay (RNF-6, casos 16 y 17)", () => {
  it("hoy, mañana y después el día de la semana con el número", () => {
    expect(relativeDay(at("16:00"), now)).toBe("hoy");
    expect(relativeDay(at("16:00", "2026-12-18"), now)).toBe("mañana");
    expect(relativeDay(at("11:00", "2026-12-19"), now)).toBe("el sábado 19");
    expect(relativeDay(at("11:00", "2026-12-24"), now)).toBe("el jueves 24");
  });

  it("un día que ya pasó se nombra por su día", () => {
    expect(relativeDay(at("16:00", "2026-12-16"), now)).toBe("el miércoles 16");
  });

  it("turnos a las 23:30 y a las 00:00 se nombran por su día local", () => {
    expect(relativeDay(at("23:30"), now)).toBe("hoy");
    expect(relativeDay(at("00:00", "2026-12-18"), now)).toBe("mañana");
    expect(relativeDay(at("00:00", "2026-12-19"), now)).toBe("el sábado 19");
  });

  it("caso 16: reservado a las 23:50 para las 10:00 del día siguiente (en UTC ya es el mismo día) dice mañana", () => {
    expect(relativeDay(at("10:00", "2026-12-18"), at("23:50"))).toBe("mañana");
  });

  it("caso 16 al revés: a las 00:10 un turno de las 23:30 del mismo día local es hoy", () => {
    expect(relativeDay(at("23:30", "2026-12-18"), at("00:10", "2026-12-18"))).toBe("hoy");
  });

  it("caso 17: un turno del 1 de enero visto el 31 de diciembre es mañana, no el viernes 1", () => {
    const dec31 = at("18:00", "2026-12-31");
    expect(relativeDay(at("10:00", "2027-01-01"), dec31)).toBe("mañana");
    expect(relativeDay(at("00:00", "2027-01-01"), dec31)).toBe("mañana");
    expect(relativeDay(at("10:00", "2027-01-02"), dec31)).toBe("el sábado 2");
  });
});

describe("renderNotice: avisos a Colo (RF-25 a RF-27, RF-31)", () => {
  const base = { personName: "Juan Pérez", serviceName: "Corte" };

  it("nueva reserva", () => {
    expect(renderNotice("appointment_booked", "barber", { ...base, start: at("16:00", "2026-12-18") }, now)).toEqual({
      title: "Nuevo turno",
      body: "Juan reservó Corte para mañana a las 16:00.",
    });
    expect(renderNotice("appointment_booked", "barber", { ...base, start: at("11:00", "2026-12-19") }, now).body).toBe(
      "Juan reservó Corte para el sábado 19 a las 11:00.",
    );
  });

  it("caso 16: reserva a las 23:50 para las 10:00 del día siguiente", () => {
    expect(renderNotice("appointment_booked", "barber", { ...base, start: at("10:00", "2026-12-18") }, at("23:50")).body).toBe(
      "Juan reservó Corte para mañana a las 10:00.",
    );
  });

  it("reserva del titular para una persona a cargo (RF-32)", () => {
    const data = { ...base, personName: "Tomi Pérez", holderName: "Juan Pérez", start: at("16:00", "2026-12-18") };
    expect(renderNotice("appointment_booked", "barber", data, now).body).toBe("Juan reservó Corte para Tomi, mañana a las 16:00.");
  });

  it("cancelación, a tiempo y tarde", () => {
    const data = { ...base, start: at("16:00"), late: false };
    expect(renderNotice("appointment_cancelled", "barber", data, now)).toEqual({
      title: "Turno cancelado",
      body: "Juan canceló su turno de hoy a las 16:00.",
    });
    expect(renderNotice("appointment_cancelled", "barber", { ...data, late: true }, now).body).toBe(
      "Juan canceló su turno de hoy a las 16:00 (cancelación tarde).",
    );
    expect(renderNotice("appointment_cancelled", "barber", { ...data, start: at("16:00", "2026-12-19") }, now).body).toBe(
      "Juan canceló su turno del sábado 19 a las 16:00.",
    );
  });

  it("cancelación del turno de una persona a cargo", () => {
    const data = { ...base, personName: "Tomi", holderName: "Juan", start: at("16:00", "2026-12-18") };
    expect(renderNotice("appointment_cancelled", "barber", data, now).body).toBe("Juan canceló el turno de Tomi de mañana a las 16:00.");
  });

  it("cambio de horario, con el anterior y el nuevo, y si fue tarde", () => {
    const data = { ...base, fromStart: at("16:00", "2026-12-24"), toStart: at("11:00", "2026-12-25") };
    expect(renderNotice("appointment_rescheduled", "barber", data, now)).toEqual({
      title: "Turno cambiado",
      body: "Juan pasó su turno del jueves 24 a las 16:00 al viernes 25 a las 11:00.",
    });
    const soon = { ...base, fromStart: at("16:00"), toStart: at("11:00", "2026-12-18"), late: true };
    expect(renderNotice("appointment_rescheduled", "barber", soon, now).body).toBe(
      "Juan pasó su turno de hoy a las 16:00 a mañana a las 11:00 (cambio tarde).",
    );
    const dependent = { ...data, personName: "Tomi", holderName: "Juan" };
    expect(renderNotice("appointment_rescheduled", "barber", dependent, now).body).toBe(
      "Juan pasó el turno de Tomi del jueves 24 a las 16:00 al viernes 25 a las 11:00.",
    );
  });

  it("cliente vinculado", () => {
    expect(renderNotice("customer_linked", "barber", { personName: "Juan Pérez", accountName: "Juani Pérez" }, now)).toEqual({
      title: "Una cuenta nueva necesita tu OK",
      body: "Juani creó su cuenta con el celular de Juan. ¿Es la misma persona? Decilo en Clientes.",
    });
  });

  it("usa solo el nombre de pila, sin la marca de los clientes de prueba (RNF-3)", () => {
    expect(renderNotice("customer_linked", "barber", { personName: "  Cliente 1 (demo) ", accountName: "Cliente 2 (demo)" }, now).body).toBe(
      "Cliente creó su cuenta con el celular de Cliente. ¿Es la misma persona? Decilo en Clientes.",
    );
  });
});

describe("renderNotice: avisos al cliente (RF-28 a RF-30, RF-32)", () => {
  it("Colo canceló, con motivo y sin motivo", () => {
    const data = { start: at("16:00", "2026-12-18"), reason: "me surgió un imprevisto" };
    expect(renderNotice("appointment_cancelled", "customer", data, now)).toEqual({
      title: "Colo canceló tu turno",
      body: "Tu turno de mañana a las 16:00: me surgió un imprevisto. Tocá para elegir otro horario.",
    });
    expect(renderNotice("appointment_cancelled", "customer", { ...data, reason: "Me enfermé!" }, now).body).toBe(
      "Tu turno de mañana a las 16:00: Me enfermé! Tocá para elegir otro horario.",
    );
    for (const end of ["?", "…", "."]) {
      expect(renderNotice("appointment_cancelled", "customer", { ...data, reason: ` Nos vemos${end} ` }, now).body).toBe(
        `Tu turno de mañana a las 16:00: Nos vemos${end} Tocá para elegir otro horario.`,
      );
    }
    expect(renderNotice("appointment_cancelled", "customer", { ...data, reason: null }, now).body).toBe(
      "Tu turno de mañana a las 16:00 se canceló. Tocá para elegir otro horario.",
    );
    expect(renderNotice("appointment_cancelled", "customer", { ...data, reason: "   " }, now).body).toBe(
      "Tu turno de mañana a las 16:00 se canceló. Tocá para elegir otro horario.",
    );
  });

  it("Colo canceló el turno de una persona a cargo", () => {
    const data = { start: at("16:00", "2026-12-18"), reason: "Me surgió algo.", forName: "Tomi Pérez" };
    expect(renderNotice("appointment_cancelled", "customer", data, now)).toEqual({
      title: "Colo canceló el turno de Tomi",
      body: "El turno de Tomi de mañana a las 16:00: Me surgió algo. Tocá para elegir otro horario.",
    });
  });

  it("Colo cambió el turno (RF-29)", () => {
    const data = { fromStart: at("16:00", "2026-12-18"), toStart: at("11:00", "2026-12-19"), reason: "cambio de horario" };
    expect(renderNotice("appointment_rescheduled", "customer", data, now)).toEqual({
      title: "Colo cambió tu turno",
      body: "Ahora es el sábado 19 a las 11:00: cambio de horario.",
    });
    expect(renderNotice("appointment_rescheduled", "customer", { ...data, reason: null }, now).body).toBe(
      "Ahora es el sábado 19 a las 11:00.",
    );
  });

  it("caso 4: Colo pasó el turno de Tomi", () => {
    const data = { toStart: at("11:00", "2026-12-18"), reason: "me surgió algo", forName: "Tomi" };
    expect(renderNotice("appointment_rescheduled", "customer", data, now)).toEqual({
      title: "Colo cambió el turno de Tomi",
      body: "Ahora es mañana a las 11:00: me surgió algo.",
    });
  });

  it("Colo te anotó un turno, con precio (RF-30)", () => {
    const data = { serviceName: "Corte", start: at("16:00", "2026-12-24"), priceCents: 1_800_000 };
    expect(renderNotice("appointment_booked_by_barber", "customer", data, now)).toEqual({
      title: "Colo te anotó un turno",
      body: "Corte, el jueves 24 a las 16:00. Precio: $ 18.000.",
    });
    expect(renderNotice("appointment_booked_by_barber", "customer", { ...data, forName: "Tomi" }, now).title).toBe(
      "Colo le anotó un turno a Tomi",
    );
  });

  it("resultado de una acción directa (RF-39) y prueba (RF-9)", () => {
    expect(renderNotice("action_result", "customer", { resultText: "Confirmaste tu turno de hoy a las 16:00" }, now)).toEqual({
      title: "Listo",
      body: "Confirmaste tu turno de hoy a las 16:00.",
    });
    expect(renderNotice("test", "customer", {}, now)).toEqual({
      title: "Avisos activados",
      body: "Así te vamos a avisar de tus turnos.",
    });
    expect(renderNotice("test", "barber", {}, now).title).toBe("Avisos activados");
  });
});

describe("renderNotice: límites y datos faltantes", () => {
  it("nunca pasa de 80 caracteres de título ni de 240 de texto (los check de la base)", () => {
    const long = "x".repeat(300);
    const cancelled = renderNotice("appointment_cancelled", "customer", { start: at("16:00"), reason: long, forName: long }, now);
    expect(NOTICE_LIMITS).toEqual({ title: 80, body: 240 });
    expect(cancelled.title).toHaveLength(80);
    expect(cancelled.title.endsWith("x…")).toBe(true);
    expect(cancelled.body).toHaveLength(240);
    expect(cancelled.body.endsWith("x…")).toBe(true);
  });

  it("recorta por caracteres sin partir un emoji, y sin dejar espacios antes de los puntos suspensivos", () => {
    const body = renderNotice("action_result", "customer", { resultText: "😀".repeat(300) }, now).body;
    expect(Array.from(body)).toHaveLength(240);
    expect(body).toBe("😀".repeat(239) + "…");
    const spaced = renderNotice("action_result", "customer", { resultText: "A" + "a".repeat(237) + "   bbb" }, now).body;
    expect(spaced).toBe("A" + "a".repeat(237) + "…");
  });

  it("un texto justo en el límite queda igual", () => {
    const text = "A" + "a".repeat(238);
    expect(renderNotice("action_result", "customer", { resultText: text }, now).body).toBe(`${text}.`);
  });

  it("si falta un dato que el texto necesita, falla (error de programación, no un texto roto)", () => {
    expect(() => renderNotice("appointment_booked", "barber", { personName: "Juan", serviceName: "Corte" }, now)).toThrow(
      "Aviso appointment_booked sin start",
    );
    expect(() => renderNotice("appointment_booked", "barber", { serviceName: "Corte", start: now }, now)).toThrow(
      "Aviso appointment_booked sin personName",
    );
    expect(() => renderNotice("appointment_rescheduled", "customer", {}, now)).toThrow("Aviso appointment_rescheduled sin toStart");
    expect(() => renderNotice("appointment_rescheduled", "barber", { personName: "J", toStart: now }, now)).toThrow(
      "Aviso appointment_rescheduled sin fromStart",
    );
    expect(() => renderNotice("appointment_booked_by_barber", "customer", { serviceName: "Corte", start: now }, now)).toThrow(
      "Aviso appointment_booked_by_barber sin priceCents",
    );
    expect(() => renderNotice("action_result", "customer", {}, now)).toThrow("Aviso action_result sin resultText");
  });

  it("título y texto empiezan con mayúscula aunque el nombre se haya escrito en minúscula", () => {
    const t = renderNotice("appointment_booked", "barber", { personName: "juan", serviceName: "Corte", start: at("16:00") }, now);
    expect(t.title).toBe("Nuevo turno");
    expect(t.body).toBe("Juan reservó Corte para hoy a las 16:00.");
    const forName = renderNotice("appointment_cancelled", "customer", { start: at("16:00"), forName: "tomi" }, now);
    expect(forName.title).toBe("Colo canceló el turno de tomi");
    expect(forName.body).toBe("El turno de tomi de hoy a las 16:00 se canceló. Tocá para elegir otro horario.");
  });
});

describe("renderNotice: avisos de la spec 007 al cliente (RF-2, RF-7, RF-18, RF-32)", () => {
  // Turno de Corte del jueves 3 de diciembre de 2026 a las 16:00.
  const d3 = (hhmm: string, day = "2026-12-03") => at(hhmm, day);
  const turno = { serviceName: "Corte", start: d3("16:00"), priceCents: 1_800_000 };

  it("recordatorio del día anterior, sin pedir confirmación (RF-2)", () => {
    expect(renderNotice("appointment_reminder", "customer", turno, d3("20:00", "2026-12-02"))).toEqual({
      title: "Mañana tenés turno",
      body: "Corte, mañana a las 16:00. Precio: $ 18.000. Si no podés venir, cancelalo desde acá.",
    });
  });

  it("caso 24: recordatorio del turno de una persona a cargo, al titular", () => {
    expect(renderNotice("appointment_reminder", "customer", { ...turno, forName: "Tomi Pérez" }, d3("20:00", "2026-12-02")).title).toBe(
      "Mañana Tomi tiene turno",
    );
  });

  it("caso 23: recordatorio de un turno a las 00:00 y del 1 de enero visto el 31 de diciembre", () => {
    const midnight = { ...turno, start: d3("00:00", "2026-12-04") };
    expect(renderNotice("appointment_reminder", "customer", midnight, d3("20:00")).body).toBe(
      "Corte, mañana a las 00:00. Precio: $ 18.000. Si no podés venir, cancelalo desde acá.",
    );
    const newYear = { ...turno, start: d3("10:00", "2027-01-01") };
    expect(renderNotice("appointment_reminder", "customer", newYear, d3("20:00", "2026-12-31")).title).toBe("Mañana tenés turno");
  });

  it("pedido de confirmación con la hora de vencimiento (RF-7)", () => {
    const data = { ...turno, until: d3("15:30") };
    expect(renderNotice("confirmation_request", "customer", data, d3("15:00"))).toEqual({
      title: "¿Confirmás tu turno de hoy a las 16:00?",
      body: "Corte con Colo. Tenés hasta las 15:30 para confirmar.",
    });
  });

  it("caso 24: pedido de confirmación del turno de Tomi", () => {
    const data = { ...turno, until: d3("15:30"), forName: "Tomi" };
    expect(renderNotice("confirmation_request", "customer", data, d3("15:00")).title).toBe("¿Confirmás el turno de Tomi de hoy a las 16:00?");
  });

  it("caso 22: turno a las 00:15, el pedido de las 23:15 dice mañana", () => {
    const data = { ...turno, start: d3("00:15", "2026-12-04"), until: d3("23:45") };
    expect(renderNotice("confirmation_request", "customer", data, d3("23:15"))).toEqual({
      title: "¿Confirmás tu turno de mañana a las 00:15?",
      body: "Corte con Colo. Tenés hasta las 23:45 para confirmar.",
    });
  });

  it("Colo liberó el turno (RF-18)", () => {
    expect(renderNotice("appointment_released", "customer", turno, d3("15:40"))).toEqual({
      title: "Colo liberó tu turno de hoy a las 16:00",
      body: "No lo confirmaste a tiempo. Si querés, elegí otro horario.",
    });
    expect(renderNotice("appointment_released", "customer", { ...turno, forName: "Tomi" }, d3("15:40")).title).toBe(
      "Colo liberó el turno de Tomi de hoy a las 16:00",
    );
  });

  it("si falta un dato, falla", () => {
    expect(() => renderNotice("confirmation_request", "customer", turno, d3("15:00"))).toThrow("Aviso confirmation_request sin until");
    expect(() => renderNotice("appointment_reminder", "customer", { serviceName: "Corte", start: d3("16:00") }, d3("20:00"))).toThrow(
      "Aviso appointment_reminder sin priceCents",
    );
  });
});

describe("renderNotice: avisos de la spec 007 a Colo (RF-5, RF-11, RF-13, RF-16, RF-24)", () => {
  const d3 = (hhmm: string, day = "2026-12-03") => at(hhmm, day);
  const juan = { personName: "Juan Pérez", serviceName: "Corte", start: d3("16:00") };
  const tomi = { ...juan, personName: "Tomi", holderName: "Juan Pérez" };

  it("confirmó (RF-11)", () => {
    expect(renderNotice("appointment_confirmed", "barber", juan, d3("15:10"))).toEqual({ title: "Juan confirmó las 16:00", body: "Corte." });
    expect(renderNotice("appointment_confirmed", "barber", tomi, d3("15:10")).title).toBe("Juan confirmó el turno de Tomi de las 16:00");
  });

  it("un turno de otro día lleva el día (turno a las 00:15 confirmado a las 23:20)", () => {
    const data = { ...juan, start: d3("00:15", "2026-12-04") };
    expect(renderNotice("appointment_confirmed", "barber", data, d3("23:20")).title).toBe("Juan confirmó las 00:15 de mañana");
    expect(renderNotice("appointment_confirmed", "barber", { ...data, start: d3("10:00", "2026-12-05") }, d3("23:20")).title).toBe(
      "Juan confirmó las 10:00 del sábado 5",
    );
  });

  it("no confirmó (RF-16): antes del inicio pregunta; después (caso 10), solo avisa", () => {
    expect(renderNotice("appointment_unconfirmed", "barber", juan, d3("15:30"))).toEqual({
      title: "Juan no confirmó las 16:00",
      body: "Corte. ¿Lo mantenés o liberás el horario?",
    });
    expect(renderNotice("appointment_unconfirmed", "barber", juan, d3("16:10"))).toEqual({
      title: "Juan no confirmó las 16:00",
      body: "Corte. El turno ya empezó.",
    });
    expect(renderNotice("appointment_unconfirmed", "barber", tomi, d3("15:30")).title).toBe("Juan no confirmó el turno de Tomi de las 16:00");
  });

  it("confirmó tarde (RF-13, caso 15)", () => {
    expect(renderNotice("late_confirmation", "barber", juan, d3("15:35"))).toEqual({
      title: "Juan confirmó tarde las 16:00",
      body: "Dice que va igual. ¿Lo mantenés?",
    });
    expect(renderNotice("late_confirmation", "barber", juan, d3("16:05")).body).toBe("Dice que va igual. El turno ya empezó.");
    expect(renderNotice("late_confirmation", "barber", tomi, d3("15:35")).title).toBe("Juan confirmó tarde el turno de Tomi de las 16:00");
  });

  it("resumen del día (RF-24): cantidad, el primero y cuántos son de clientes sin avisos", () => {
    const summary = (count: number, unreachableCount: number) =>
      renderNotice("daily_summary", "barber", { count, start: d3("10:00"), unreachableCount }, d3("08:00"));
    expect(summary(7, 2)).toEqual({ title: "Hoy tenés 7 turnos", body: "El primero a las 10:00. 2 son de clientes sin avisos." });
    expect(summary(7, 1).body).toBe("El primero a las 10:00. 1 es de un cliente sin avisos.");
    expect(summary(7, 0).body).toBe("El primero a las 10:00.");
    expect(summary(1, 0)).toEqual({ title: "Hoy tenés 1 turno", body: "Es a las 10:00." });
    expect(summary(1, 1).body).toBe("Es a las 10:00. Es de un cliente sin avisos.");
  });

  it("turnos de mañana de clientes sin avisos (RF-5)", () => {
    expect(renderNotice("unreachable_tomorrow", "barber", { unreachableCount: 2 }, d3("20:00"))).toEqual({
      title: "Mañana tenés 2 turnos de clientes sin avisos",
      body: "Mandales el recordatorio por WhatsApp.",
    });
    expect(renderNotice("unreachable_tomorrow", "barber", { unreachableCount: 1 }, d3("20:00"))).toEqual({
      title: "Mañana tenés 1 turno de un cliente sin avisos",
      body: "Mandale el recordatorio por WhatsApp.",
    });
  });

  it("si falta un dato, falla", () => {
    expect(() => renderNotice("daily_summary", "barber", { count: 2, start: d3("10:00") }, d3("08:00"))).toThrow(
      "Aviso daily_summary sin unreachableCount",
    );
    expect(() => renderNotice("unreachable_tomorrow", "barber", {}, d3("20:00"))).toThrow("Aviso unreachable_tomorrow sin unreachableCount");
    expect(() => renderNotice("appointment_confirmed", "barber", { personName: "Juan", start: d3("16:00") }, d3("15:10"))).toThrow(
      "Aviso appointment_confirmed sin serviceName",
    );
  });
});

describe("renderNotice: avisos de la spec 008 (RF-7, RF-12 a RF-15)", () => {
  // Turno del viernes 18 de diciembre de 2026 a las 11:00; ahora es el jueves 17 a las 10:00.
  const turno = { personName: "Juan Pérez", serviceName: "Corte", start: at("11:00", "2026-12-18") };
  const past = { start: at("16:00", "2026-12-16") };

  it("falta registrada con 1 y 2 faltas seguidas: recuerda la política (RF-7)", () => {
    expect(renderNotice("no_show_recorded", "customer", { ...past, count: 1 }, now)).toEqual({
      title: "Faltaste a tu turno",
      body: "Registramos la falta en tu turno del miércoles 16 a las 16:00. Si llegás a 3 faltas seguidas, tus próximas reservas las tiene que aprobar Colo.",
    });
    expect(renderNotice("no_show_recorded", "customer", { ...past, count: 2 }, now).body).toBe(
      "Registramos la falta en tu turno del miércoles 16 a las 16:00 (van 2 seguidas). Si llegás a 3 faltas seguidas, tus próximas reservas las tiene que aprobar Colo.",
    );
  });

  it("falta registrada con 3 o más: desde ahora aprueba Colo (RF-7)", () => {
    expect(renderNotice("no_show_recorded", "customer", { ...past, count: 3 }, now)).toEqual({
      title: "Tus reservas las aprueba Colo",
      body: "Registramos la falta en tu turno del miércoles 16 a las 16:00 (van 3 seguidas). Desde ahora, tus reservas las tiene que aprobar Colo. Cuando vengas a un turno, vuelve todo a la normalidad.",
    });
  });

  it("falta de una persona a cargo: al titular, nombrando a la persona (P-16)", () => {
    const tomi = { ...past, forName: "tomi Pérez" };
    expect(renderNotice("no_show_recorded", "customer", { ...tomi, count: 1 }, now)).toEqual({
      title: "Tomi faltó a su turno",
      body: "Registramos la falta en el turno de tomi del miércoles 16 a las 16:00. Si llega a 3 faltas seguidas, sus próximas reservas las tiene que aprobar Colo.",
    });
    expect(renderNotice("no_show_recorded", "customer", { ...tomi, count: 3 }, now)).toEqual({
      title: "Las reservas de tomi las aprueba Colo",
      body: "Registramos la falta en el turno de tomi del miércoles 16 a las 16:00 (van 3 seguidas). Desde ahora, sus reservas las tiene que aprobar Colo. Cuando venga a un turno, vuelve todo a la normalidad.",
    });
  });

  it("reserva por aprobar, a Colo, con las faltas seguidas (RF-12)", () => {
    expect(renderNotice("approval_requested", "barber", { ...turno, count: 3 }, now)).toEqual({
      title: "Turno por aprobar",
      body: "Juan (3 faltas seguidas) pidió Corte para mañana a las 11:00.",
    });
    expect(renderNotice("approval_requested", "barber", { ...turno, personName: "Tomi", holderName: "Juan", count: 4 }, now).body).toBe(
      "Juan pidió Corte para Tomi (4 faltas seguidas), mañana a las 11:00.",
    );
  });

  it("aprobada (RF-13)", () => {
    expect(renderNotice("booking_approved", "customer", turno, now)).toEqual({
      title: "Colo aprobó tu turno",
      body: "Tu turno de mañana a las 11:00 quedó reservado.",
    });
    expect(renderNotice("booking_approved", "customer", { ...turno, forName: "Tomi" }, now).title).toBe("Colo aprobó el turno de Tomi");
  });

  it("rechazada, con y sin motivo (RF-14)", () => {
    expect(renderNotice("booking_rejected", "customer", turno, now)).toEqual({
      title: "Colo no pudo aceptar tu turno",
      body: "Tu turno de mañana a las 11:00 no quedó reservado. Tocá para elegir otro horario.",
    });
    expect(renderNotice("booking_rejected", "customer", { ...turno, reason: "  ese día cierro temprano " }, now).body).toBe(
      "Tu turno de mañana a las 11:00 no quedó reservado: ese día cierro temprano. Tocá para elegir otro horario.",
    );
    expect(renderNotice("booking_rejected", "customer", { ...turno, forName: "Tomi" }, now).title).toBe(
      "Colo no pudo aceptar el turno de Tomi",
    );
  });

  it("vencida sin decisión (RF-15)", () => {
    expect(renderNotice("booking_expired", "customer", turno, now)).toEqual({
      title: "Colo no llegó a aprobar tu turno",
      body: "Tu turno de mañana a las 11:00 se canceló. Elegí otro horario.",
    });
    expect(renderNotice("booking_expired", "customer", { ...turno, forName: "Tomi" }, now).body).toBe(
      "El turno de Tomi de mañana a las 11:00 se canceló. Elegí otro horario.",
    );
  });

  it("si falta un dato, falla", () => {
    expect(() => renderNotice("no_show_recorded", "customer", past, now)).toThrow("Aviso no_show_recorded sin count");
    expect(() => renderNotice("approval_requested", "barber", turno, now)).toThrow("Aviso approval_requested sin count");
    expect(() => renderNotice("booking_expired", "customer", {}, now)).toThrow("Aviso booking_expired sin start");
  });
});

describe("renderNotice: avisos de la spec 009 (RF-33 a RF-35)", () => {
  // El jueves 28 de enero de 2027 a las 16:00 se marca la 3.ª visita del mes: el aviso sale esa tarde.
  const marked = at("18:00", "2027-01-28");
  const turno = { personName: "Juan Pérez", start: at("16:00", "2027-01-28") };
  const mes = { kind: "nth_in_month", n: 4, percent: 10 } as const;
  const cinco = { kind: "every_nth", n: 5, percent: 5 } as const;
  const diez = { kind: "every_nth", n: 10, percent: 15 } as const;
  type Benefits = NonNullable<NoticeData["benefits"]>;
  const render = (kind: "benefit_next_cut" | "birthday_week", data: NoticeData) => renderNotice(kind, "customer", data, marked);

  describe("benefit_next_cut: tu próximo corte tiene descuento", () => {
    it("un beneficio del mes, con el mes del turno marcado", () => {
      expect(render("benefit_next_cut", { ...turno, percent: 10, benefits: [mes] })).toEqual({
        title: "Tu próximo corte tiene 10 % de descuento",
        body: "Por tu 4.º corte de enero (10 %). Tocá para reservar.",
      });
    });

    it("un beneficio por cantidad de cortes", () => {
      expect(render("benefit_next_cut", { ...turno, percent: 15, benefits: [diez] })).toEqual({
        title: "Tu próximo corte tiene 15 % de descuento",
        body: "Por tu corte n.º 10 (15 %). Tocá para reservar.",
      });
    });

    it("caso 26: con los dos a la vez el título dice el total y el texto el motivo de cada uno", () => {
      expect(render("benefit_next_cut", { ...turno, percent: 25, benefits: [mes, diez] })).toEqual({
        title: "Tu próximo corte tiene 25 % de descuento",
        body: "Por tu 4.º corte de enero (10 %) y tu corte n.º 10 (15 %). Tocá para reservar.",
      });
    });

    it("con tres o más, separa con comas y cierra con 'y'", () => {
      expect(render("benefit_next_cut", { ...turno, percent: 30, benefits: [mes, cinco, diez] }).body).toBe(
        "Por tu 4.º corte de enero (10 %), tu corte n.º 5 (5 %) y tu corte n.º 10 (15 %). Tocá para reservar.",
      );
    });

    it("persona a cargo (P-16): el aviso va al titular nombrando a la persona, con 'su'", () => {
      const tomi = { ...turno, personName: "Tomi Pérez", forName: "tomi Pérez" };
      expect(render("benefit_next_cut", { ...tomi, percent: 25, benefits: [mes, diez] })).toEqual({
        title: "El próximo corte de tomi tiene 25 % de descuento",
        body: "Por su 4.º corte de enero (10 %) y su corte n.º 10 (15 %). Tocá para reservar.",
      });
      expect(render("benefit_next_cut", { ...tomi, forName: "Tomi Pérez (demo)", percent: 15, benefits: [diez] }).title).toBe(
        "El próximo corte de Tomi tiene 15 % de descuento",
      );
    });

    it("el mes sale del día local del turno marcado, no de UTC (caso 7: 23:30 del 31/1 es enero)", () => {
      const lateJanuary = { percent: 10, benefits: [mes], start: at("23:30", "2027-01-31") }; // 02:30 del 1/2 en UTC
      expect(render("benefit_next_cut", lateJanuary).body).toBe("Por tu 4.º corte de enero (10 %). Tocá para reservar.");
      const earlyFebruary = { ...lateJanuary, start: at("00:00", "2027-02-01") };
      expect(render("benefit_next_cut", earlyFebruary).body).toBe("Por tu 4.º corte de febrero (10 %). Tocá para reservar.");
    });

    it("un beneficio por cantidad de cortes no necesita el turno (no nombra el mes)", () => {
      expect(render("benefit_next_cut", { percent: 15, benefits: [diez] }).body).toBe("Por tu corte n.º 10 (15 %). Tocá para reservar.");
    });

    it("un cumpleaños en la lista (hoy no lo manda nadie) se nombra igual", () => {
      expect(render("benefit_next_cut", { percent: 15, benefits: [{ kind: "birthday", n: null, percent: 15 }] }).body).toBe(
        "Por tu cumpleaños (15 %). Tocá para reservar.",
      );
    });

    it("si falta un dato que el texto necesita, falla", () => {
      expect(() => render("benefit_next_cut", { benefits: [diez] })).toThrow("Aviso benefit_next_cut sin percent");
      expect(() => render("benefit_next_cut", { percent: 15 })).toThrow("Aviso benefit_next_cut sin benefits");
      expect(() => render("benefit_next_cut", { percent: 15, benefits: [] })).toThrow("Aviso benefit_next_cut sin benefits");
      expect(() => render("benefit_next_cut", { percent: 10, benefits: [mes] })).toThrow("Aviso benefit_next_cut sin start");
      expect(() => render("benefit_next_cut", { percent: 10, benefits: [{ kind: "every_nth", n: null, percent: 10 }] })).toThrow(
        "Aviso benefit_next_cut con un beneficio sin n",
      );
    });
  });

  describe("birthday_week: tu cumpleaños tiene descuento", () => {
    // Cumpleaños el miércoles 6/1/2027 con margen 3: la ventana termina el sábado 9 (último día, inclusive).
    const windowEnd = localDate("2027-01-09");

    it("el texto dice hasta qué día vale, con el día de la semana (RF-35)", () => {
      expect(render("birthday_week", { personName: "Juan Pérez", percent: 15, windowEnd })).toEqual({
        title: "Tu cumpleaños tiene descuento",
        body: "Tu corte tiene 15 % de descuento hasta el sábado 9. Tocá para reservar.",
      });
    });

    it("persona a cargo: el aviso va al titular nombrando a la persona", () => {
      expect(render("birthday_week", { personName: "Tomi Pérez", forName: "Tomi Pérez", percent: 15, windowEnd })).toEqual({
        title: "El cumpleaños de Tomi tiene descuento",
        body: "El corte de Tomi tiene 15 % de descuento hasta el sábado 9. Tocá para reservar.",
      });
    });

    it("el día sale de `windowEnd` (un LocalDate): no cambia con la hora ni con el día en que se arma el texto", () => {
      const days = ["2027-01-02", "2027-01-08", "2027-01-09", "2027-01-10"] as const;
      for (const day of days) {
        for (const hhmm of ["00:00", "10:00", "23:30"]) {
          const body = renderNotice("birthday_week", "customer", { percent: 15, windowEnd }, at(hhmm, day)).body;
          expect(body, `${day} ${hhmm}`).toBe("Tu corte tiene 15 % de descuento hasta el sábado 9. Tocá para reservar.");
        }
      }
    });

    it("una ventana que cruza de mes dice el día y su número, sin el mes", () => {
      expect(render("birthday_week", { percent: 10, windowEnd: localDate("2027-02-03") }).body).toBe(
        "Tu corte tiene 10 % de descuento hasta el miércoles 3. Tocá para reservar.",
      );
      expect(render("birthday_week", { percent: 10, windowEnd: localDate("2027-01-01") }).body).toBe(
        "Tu corte tiene 10 % de descuento hasta el viernes 1. Tocá para reservar.",
      );
    });

    it("si falta un dato que el texto necesita, falla", () => {
      expect(() => render("birthday_week", { windowEnd })).toThrow("Aviso birthday_week sin percent");
      expect(() => render("birthday_week", { percent: 15 })).toThrow("Aviso birthday_week sin windowEnd");
    });
  });

  describe("peor caso contra los límites de 80 y 240 caracteres (los check de la base)", () => {
    const len = (text: string) => Array.from(text).length;
    const septiembre = { start: at("16:00", "2026-09-28") };
    const worstBenefits: Benefits = [
      { kind: "nth_in_month", n: 20, percent: 100 },
      { kind: "every_nth", n: 20, percent: 100 },
      { kind: "every_nth", n: 10, percent: 100 },
    ];
    const name = (chars: number) => "Á".repeat(chars);

    it("tres beneficios, 100 % y un nombre de 30 letras caben sin recortarse", () => {
      const next = render("benefit_next_cut", { ...septiembre, forName: name(30), percent: 100, benefits: worstBenefits });
      expect(len(next.title)).toBeLessThanOrEqual(NOTICE_LIMITS.title);
      expect(len(next.body)).toBeLessThanOrEqual(NOTICE_LIMITS.body);
      expect(next.title.endsWith("…")).toBe(false);
      expect(next.body.endsWith("…")).toBe(false);
      const birthday = render("birthday_week", { forName: name(30), percent: 100, windowEnd: localDate("2026-09-30") });
      expect(len(birthday.title)).toBeLessThanOrEqual(NOTICE_LIMITS.title);
      expect(len(birthday.body)).toBeLessThanOrEqual(NOTICE_LIMITS.body);
      expect(birthday.title.endsWith("…")).toBe(false);
      expect(birthday.body.endsWith("…")).toBe(false);
    });

    it("un nombre de 80 caracteres (el máximo de la base) o 300 se recorta al límite con '…'", () => {
      for (const chars of [80, 300]) {
        const next = render("benefit_next_cut", { ...septiembre, forName: name(chars), percent: 100, benefits: worstBenefits });
        expect(len(next.title)).toBe(NOTICE_LIMITS.title);
        expect(next.title.endsWith("Á…")).toBe(true);
        const birthday = render("birthday_week", { forName: name(chars), percent: 100, windowEnd: localDate("2026-09-30") });
        expect(len(birthday.title)).toBe(NOTICE_LIMITS.title);
        expect(len(birthday.body)).toBeLessThanOrEqual(NOTICE_LIMITS.body);
      }
    });

    it("una lista de beneficios larguísima se recorta a 240 sin romper el texto", () => {
      const many: Benefits = Array.from({ length: 12 }, (_, i) => ({ kind: "every_nth", n: i + 1, percent: 1 }));
      const next = render("benefit_next_cut", { ...septiembre, percent: 12, benefits: many });
      expect(len(next.body)).toBe(NOTICE_LIMITS.body);
      expect(next.body.endsWith("…")).toBe(true);
      expect(next.body.startsWith("Por tu corte n.º 1 (1 %), tu corte n.º 2 (1 %)")).toBe(true);
    });
  });
});
