import { describe, expect, it } from "vitest";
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
    expect(renderNotice("customer_linked", "barber", { personName: "Juan Pérez" }, now)).toEqual({
      title: "Cliente vinculado",
      body: "Juan creó su cuenta y quedó vinculado.",
    });
  });

  it("usa solo el nombre de pila, sin la marca de los clientes de prueba (RNF-3)", () => {
    expect(renderNotice("customer_linked", "barber", { personName: "  Cliente 1 (demo) " }, now).body).toBe(
      "Cliente creó su cuenta y quedó vinculado.",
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
