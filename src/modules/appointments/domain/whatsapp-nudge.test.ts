import { describe, expect, it } from "vitest";
import { whatsappNudgeText } from "./whatsapp-nudge";

const at = (hhmm: string, day = "2026-12-03") => new Date(`${day}T${hhmm}:00-03:00`);
// Turno de Juan: Corte, jueves 3 de diciembre de 2026 a las 16:00, $ 18.000.
const base = { customerName: "Juan Pérez", forName: null, serviceName: "Corte", start: at("16:00"), priceCents: 1_800_000 };
const LINK = "https://colo.example/t#abc";

describe("whatsappNudgeText: Recordar (RF-6, I-13)", () => {
  it("sin app: con la fecha completa, el precio y el enlace", () => {
    expect(whatsappNudgeText("reminder", { ...base, link: LINK }, at("20:00", "2026-12-02"))).toBe(
      "Hola Juan! Te recuerdo tu turno con Colo: Corte, mañana jueves 3 de diciembre a las 16:00. Precio: $ 18.000.\n" +
        `Si no podés venir, cancelalo desde acá: ${LINK}`,
    );
  });

  it("caso 32: con cuenta y sin avisos, sin enlace", () => {
    expect(whatsappNudgeText("reminder", { ...base, link: null }, at("20:00", "2026-12-02"))).toBe(
      "Hola Juan! Te recuerdo tu turno con Colo: Corte, mañana jueves 3 de diciembre a las 16:00. Precio: $ 18.000.\n" +
        "Si no podés venir, cancelalo desde la app.",
    );
  });

  it("hoy, y más adelante con el día", () => {
    expect(whatsappNudgeText("reminder", { ...base, link: null }, at("09:00"))).toContain("Corte, hoy jueves 3 de diciembre a las 16:00.");
    expect(whatsappNudgeText("reminder", { ...base, link: null }, at("09:00", "2026-12-01"))).toContain(
      "Corte, el jueves 3 de diciembre a las 16:00.",
    );
  });

  it("persona a cargo: se le escribe al titular nombrándola (P-16)", () => {
    expect(whatsappNudgeText("reminder", { ...base, forName: "Tomi Pérez", link: null }, at("20:00", "2026-12-02"))).toBe(
      "Hola Juan! Te recuerdo el turno de Tomi con Colo: Corte, mañana jueves 3 de diciembre a las 16:00. Precio: $ 18.000.\n" +
        "Si no podés venir, cancelalo desde la app.",
    );
  });

  it("caso 23: turnos a las 23:30 y a las 00:00 con su día local; y el 1 de enero visto el 31 de diciembre", () => {
    expect(whatsappNudgeText("reminder", { ...base, start: at("23:30"), link: null }, at("20:00", "2026-12-02"))).toContain(
      "mañana jueves 3 de diciembre a las 23:30",
    );
    expect(whatsappNudgeText("reminder", { ...base, start: at("00:00", "2026-12-04"), link: null }, at("20:00"))).toContain(
      "mañana viernes 4 de diciembre a las 00:00",
    );
    expect(whatsappNudgeText("reminder", { ...base, start: at("10:00", "2027-01-01"), link: null }, at("20:00", "2026-12-31"))).toContain(
      "mañana viernes 1 de enero a las 10:00",
    );
  });
});

describe("whatsappNudgeText: Pedir confirmación (RF-10)", () => {
  it("sin app: con el enlace", () => {
    expect(whatsappNudgeText("confirm", { ...base, link: LINK }, at("15:05"))).toBe(
      "Hola Juan! ¿Confirmás tu turno de hoy jueves 3 de diciembre a las 16:00 con Colo?\n" +
        `Confirmalo o cancelalo desde acá: ${LINK}`,
    );
  });

  it("con cuenta: en la app", () => {
    expect(whatsappNudgeText("confirm", { ...base, link: null }, at("15:05"))).toBe(
      "Hola Juan! ¿Confirmás tu turno de hoy jueves 3 de diciembre a las 16:00 con Colo?\nConfirmalo en la app.",
    );
  });

  it("persona a cargo y cliente de prueba (solo el nombre de pila, sin la marca demo)", () => {
    expect(
      whatsappNudgeText("confirm", { ...base, customerName: "Cliente 1 (demo)", forName: "Tomi", link: null }, at("15:05")),
    ).toBe("Hola Cliente! ¿Confirmás el turno de Tomi de hoy jueves 3 de diciembre a las 16:00 con Colo?\nConfirmalo en la app.");
  });

  it("turno a las 00:15: el pedido de las 23:15 lo nombra mañana", () => {
    expect(whatsappNudgeText("confirm", { ...base, start: at("00:15", "2026-12-04"), link: null }, at("23:15"))).toContain(
      "tu turno de mañana viernes 4 de diciembre a las 00:15",
    );
  });
});
