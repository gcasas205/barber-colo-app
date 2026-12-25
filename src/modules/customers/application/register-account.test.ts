import { describe, expect, it } from "vitest";
import { memoryStore } from "./memory-store";

// Spec 011, RF-3 y RF-13: el cliente de una cuenta nueva (la copia en memoria imita el índice único del titular).

describe("registerAccount", () => {
  it("crea el titular de la cuenta: sin celular, que no es de prueba, con su email", async () => {
    const m = memoryStore();
    const c = await m.tx.registerAccount("u1", { fullName: "Juan Pérez", email: "juan@gmail.com" });
    expect(c).toMatchObject({ role: "holder", accountUserId: "u1", fullName: "Juan Pérez", phone: null, birthday: null, isDemo: false, linkedTo: null });
    expect(m.customers.size).toBe(1);
    expect(m.customers.get(c.id)).toMatchObject({ email: "juan@gmail.com" });
  });

  it("si la cuenta ya tiene titular, devuelve ese y no duplica ni pisa lo que ya cargó", async () => {
    const m = memoryStore();
    const first = await m.tx.registerAccount("u1", { fullName: "Juan Pérez", email: "juan@gmail.com" });
    Object.assign(m.customers.get(first.id)!, { fullName: "Juancho", phone: "+5491122334455" });
    const again = await m.tx.registerAccount("u1", { fullName: "Otro Nombre", email: "otro@gmail.com" });
    expect(again.id).toBe(first.id);
    expect(again).toMatchObject({ fullName: "Juancho", phone: "+5491122334455" });
    expect(m.customers.size).toBe(1);
  });

  it("dos cuentas distintas son dos clientes", async () => {
    const m = memoryStore();
    const a = await m.tx.registerAccount("u1", { fullName: "Ana", email: "ana@gmail.com" });
    const b = await m.tx.registerAccount("u2", { fullName: "Beto", email: "beto@gmail.com" });
    expect(a.id).not.toBe(b.id);
    expect(m.customers.size).toBe(2);
  });

  it("dos pedidos a la vez dejan un solo titular", async () => {
    const m = memoryStore();
    const [a, b] = await Promise.all([
      m.tx.registerAccount("u1", { fullName: "Ana", email: "ana@gmail.com" }),
      m.tx.registerAccount("u1", { fullName: "Ana", email: "ana@gmail.com" }),
    ]);
    expect(a.id).toBe(b.id);
    expect(m.customers.size).toBe(1);
  });
});
