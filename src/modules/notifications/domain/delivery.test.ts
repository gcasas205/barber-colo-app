import { describe, expect, it } from "vitest";
import { isExpired, nextAttempt, pushOutcome, pushTtlSeconds, RETRY_MINUTES } from "./delivery";

const now = new Date("2026-12-17T16:00:00-03:00");
const plus = (min: number, sec = 0) => new Date(now.getTime() + min * 60_000 + sec * 1000);

describe("nextAttempt (RF-19)", () => {
  it("reintenta a los 1, 2, 5, 15 y 60 minutos y después no más", () => {
    expect(RETRY_MINUTES).toEqual([1, 2, 5, 15, 60]);
    expect(nextAttempt(0, now)).toEqual(plus(1));
    expect(nextAttempt(1, now)).toEqual(plus(2));
    expect(nextAttempt(2, now)).toEqual(plus(5));
    expect(nextAttempt(3, now)).toEqual(plus(15));
    expect(nextAttempt(4, now)).toEqual(plus(60));
    expect(nextAttempt(5, now)).toBeNull();
    expect(nextAttempt(6, now)).toBeNull();
  });

  it("un número de intentos inválido no reintenta", () => {
    expect(nextAttempt(-1, now)).toBeNull();
    expect(nextAttempt(1.5, now)).toBeNull();
  });
});

describe("pushOutcome (RF-19, RF-20)", () => {
  it("2xx enviado", () => {
    expect(pushOutcome(201)).toBe("sent");
    expect(pushOutcome(200)).toBe("sent");
    expect(pushOutcome(299)).toBe("sent");
  });

  it("404 y 410: la suscripción ya no existe", () => {
    expect(pushOutcome(404)).toBe("gone");
    expect(pushOutcome(410)).toBe("gone");
  });

  it("429, 5xx y error de red: reintentar", () => {
    expect(pushOutcome(429)).toBe("retry");
    expect(pushOutcome(500)).toBe("retry");
    expect(pushOutcome(503)).toBe("retry");
    expect(pushOutcome(599)).toBe("retry");
    expect(pushOutcome("network")).toBe("retry");
  });

  it("el resto no se reintenta", () => {
    for (const s of [199, 300, 400, 401, 403, 413, 499, 600]) expect(pushOutcome(s)).toBe("drop");
  });
});

describe("isExpired (RF-21, caso 12)", () => {
  it("sin vencimiento nunca vence", () => {
    expect(isExpired(null, now)).toBe(false);
  });

  it("a la hora exacta ya venció; un milisegundo antes, no", () => {
    expect(isExpired(now, now)).toBe(true);
    expect(isExpired(new Date(now.getTime() + 1), now)).toBe(false);
    expect(isExpired(new Date(now.getTime() - 1), now)).toBe(true);
  });
});

describe("pushTtlSeconds", () => {
  it("sin vencimiento, 24 h", () => {
    expect(pushTtlSeconds(null, now)).toBe(86_400);
  });

  it("con vencimiento, los segundos que faltan (redondeado para abajo, nunca negativo)", () => {
    expect(pushTtlSeconds(plus(30), now)).toBe(1800);
    expect(pushTtlSeconds(plus(0, 1.9), now)).toBe(1);
    expect(pushTtlSeconds(now, now)).toBe(0);
    expect(pushTtlSeconds(plus(-5), now)).toBe(0);
  });
});
