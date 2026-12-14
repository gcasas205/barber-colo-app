import { describe, expect, it } from "vitest";
import { actionDeadline } from "./action-token";

const a = new Date("2026-12-17T15:30:00-03:00");
const b = new Date("2026-12-17T16:00:00-03:00");

describe("actionDeadline (RF-40)", () => {
  it("el menor entre el vencimiento del aviso y el inicio del turno", () => {
    expect(actionDeadline(a, b)).toEqual(a);
    expect(actionDeadline(b, a)).toEqual(a);
    expect(actionDeadline(a, a)).toEqual(a);
  });

  it("si falta uno, el otro; sin ninguno, null", () => {
    expect(actionDeadline(null, b)).toEqual(b);
    expect(actionDeadline(a, null)).toEqual(a);
    expect(actionDeadline(null, null)).toBeNull();
  });
});
