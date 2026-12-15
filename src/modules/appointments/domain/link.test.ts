import { describe, expect, it } from "vitest";
import { LINK_POLICY, firstName, linkIsValid, whatsappText } from "./link";

const at = (hhmm: string, day = "2026-12-03") => new Date(`${day}T${hhmm}:00-03:00`);
const appt = (over: Partial<Parameters<typeof linkIsValid>[0]> = {}) => ({ status: "reserved" as const, end: at("16:30"), linked: false, ...over });

describe("linkIsValid (RF-14)", () => {
  it("caso 15: un turno de 16:00 a 16:30 vale a las 16:29 y no a las 16:30", () => {
    expect(linkIsValid(appt(), at("16:29"))).toBe(true);
    expect(linkIsValid(appt(), at("16:30"))).toBe(false);
  });

  it("caso 3 y 5: cancelado, cancelado tarde o vinculado no vale, aunque falte para la hora", () => {
    expect(linkIsValid(appt({ status: "cancelled" }), at("10:00"))).toBe(false);
    expect(linkIsValid(appt({ status: "cancelled_late" }), at("10:00"))).toBe(false);
    expect(linkIsValid(appt({ linked: true }), at("10:00"))).toBe(false);
    expect(linkIsValid(appt({ status: "confirmed" }), at("10:00"))).toBe(true);
  });

  it("un turno que termina a las 00:00 vale hasta las 23:59 del día anterior", () => {
    const end = at("00:00", "2026-12-04");
    expect(linkIsValid(appt({ end }), at("23:59"))).toBe(true);
    expect(linkIsValid(appt({ end }), end)).toBe(false);
  });
});

describe("LINK_POLICY (RF-15)", () => {
  it("20 fallos en 10 minutos", () => {
    expect(LINK_POLICY).toEqual({ failuresPerWindow: 20, windowMinutes: 10 });
  });
});

describe("firstName", () => {
  it("toma la primera palabra y saca la marca de prueba", () => {
    expect(firstName("Juan Pérez")).toBe("Juan");
    expect(firstName("  María   José ")).toBe("María");
    expect(firstName("Cliente 1 (demo)")).toBe("Cliente");
  });
});

describe("whatsappText (RF-8, RF-10)", () => {
  const base = { customerName: "Juan Pérez", forName: null, serviceName: "Corte", start: at("16:00"), priceCents: 1_800_000 };

  it("con enlace: día, hora, servicio, precio y enlace, con mayúscula solo al inicio", () => {
    expect(whatsappText({ ...base, link: "https://colo.example/t#abc" })).toBe(
      "Hola Juan! Te anoté el turno con Colo: Corte, el jueves 3 de diciembre a las 16:00. Precio: $ 18.000.\n" +
        "Desde acá lo podés ver, cambiar o cancelar: https://colo.example/t#abc",
    );
  });

  it("sin enlace (cliente con cuenta): lo ve en la app", () => {
    expect(whatsappText({ ...base, link: null })).toBe(
      "Hola Juan! Te anoté el turno con Colo: Corte, el jueves 3 de diciembre a las 16:00. Precio: $ 18.000.\nLo ves en la app.",
    );
  });

  it("persona a cargo: le escribe al titular nombrando a quién es el turno", () => {
    expect(whatsappText({ ...base, forName: "Tomi Pérez", link: null })).toBe(
      "Hola Juan! Te anoté el turno de Tomi con Colo: Corte, el jueves 3 de diciembre a las 16:00. Precio: $ 18.000.\nLo ves en la app.",
    );
  });

  it("el día es el de Buenos Aires: 23:30 sigue siendo el mismo día y 00:00 ya es el siguiente", () => {
    expect(whatsappText({ ...base, start: at("23:30"), link: null })).toContain("el jueves 3 de diciembre a las 23:30");
    expect(whatsappText({ ...base, start: at("00:00", "2026-12-01"), link: null })).toContain("el martes 1 de diciembre a las 00:00");
  });
});
