import { describe, expect, it } from "vitest";
import type { Actor } from "@/modules/identity";
import { blockCustomer, unblockCustomer } from "./blocks";
import { memoryConduct } from "./memory-store";

// Spec 008, T5: bloquear y desbloquear (RF-18, RF-31).
const colo: Actor = { kind: "barber", userId: "colo", demo: true };
const lucas: Actor = { kind: "customer", userId: "u1", customerId: "c1", profileComplete: true, demo: true };
const at = (hhmm: string) => new Date(`2026-11-25T${hhmm}:00-03:00`);

describe("bloquear y desbloquear (RF-18)", () => {
  it("bloquea con nota opcional y desbloquea; la historia queda", async () => {
    const m = memoryConduct(["c1", "c2"]);
    expect(await blockCustomer(m.deps, colo, "c1", "  No avisa   nunca ", at("10:00"))).toEqual({ ok: true, value: undefined });
    expect(await blockCustomer(m.deps, colo, "c2", "", at("10:00"))).toEqual({ ok: true, value: undefined });
    expect(m.blocks).toEqual([
      { customerId: "c1", by: "colo", note: "No avisa nunca", blockedAt: at("10:00"), unblockedAt: null },
      { customerId: "c2", by: "colo", note: null, blockedAt: at("10:00"), unblockedAt: null },
    ]);
    expect(await unblockCustomer(m.deps, colo, "c1", at("11:00"))).toEqual({ ok: true, value: undefined });
    expect(m.blocks[0]!.unblockedAt).toEqual(at("11:00"));
    expect(await blockCustomer(m.deps, colo, "c1", "", at("12:00"))).toEqual({ ok: true, value: undefined });
    expect(m.blocks).toHaveLength(3);
  });

  it("nota de 2 caracteres, cliente que no existe, bloquear dos veces o desbloquear sin bloqueo", async () => {
    const m = memoryConduct(["c1"]);
    expect(await blockCustomer(m.deps, colo, "c1", "ok", at("10:00"))).toEqual({ ok: false, error: "NOTE_LENGTH" });
    expect(await blockCustomer(m.deps, colo, "c9", "", at("10:00"))).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await unblockCustomer(m.deps, colo, "c1", at("10:00"))).toEqual({ ok: false, error: "NOT_BLOCKED" });
    await blockCustomer(m.deps, colo, "c1", "", at("10:00"));
    expect(await blockCustomer(m.deps, colo, "c1", "", at("10:01"))).toEqual({ ok: false, error: "ALREADY_BLOCKED" });
    expect(m.blocks).toHaveLength(1);
  });

  it("RF-31: solo Colo bloquea y desbloquea", async () => {
    const m = memoryConduct(["c1"]);
    expect(await blockCustomer(m.deps, lucas, "c1", "", at("10:00"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(await unblockCustomer(m.deps, lucas, "c1", at("10:00"))).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect(m.blocks).toEqual([]);
  });
});
