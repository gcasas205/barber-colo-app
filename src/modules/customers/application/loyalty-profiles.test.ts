import { describe, expect, it } from "vitest";
import type { PhoneE164 } from "../domain/phone";
import { memoryStore } from "./memory-store";

// Spec 009, T3b (RF-8, RF-9, S-7): lo que Precios necesita saber de cada persona para calcular sus beneficios.
async function seeded() {
  const m = memoryStore();
  const holder = await m.tx.createDemoHolder("u1", "Lucas Pérez");
  await m.tx.updateProfile(holder, { fullName: "Lucas Pérez", phone: "+5491138163491" as PhoneE164, birthday: { day: 8, month: 1 } });
  const dependent = await m.tx.createDependent({ accountUserId: "u1", fullName: "Tomi", birthday: { day: 29, month: 2 }, isDemo: false });
  const selfGuest = await m.tx.createGuest({ fullName: "Invitado solo", phone: "+5491100000001" as PhoneE164 });
  const byColo = await m.tx.createManualCustomer({ fullName: "Ana Núñez", phone: "+5491100000002" as PhoneE164, isDemo: false });
  return { m, holder, dependent, selfGuest, byColo };
}

describe("loyaltyProfiles (RF-8, S-7)", () => {
  it("el titular y la persona a cargo acumulan y traen su cumpleaños", async () => {
    const { m, holder, dependent } = await seeded();
    expect(await m.tx.loyaltyProfiles([dependent, holder])).toEqual(
      expect.arrayContaining([
        { customerId: holder, earns: true, birthday: { day: 8, month: 1 } },
        { customerId: dependent, earns: true, birthday: { day: 29, month: 2 } },
      ]),
    );
  });

  it("el invitado que se registró solo no acumula; el que cargó Colo, sí (sin cumpleaños: no se le pide a un cliente sin cuenta)", async () => {
    const { m, selfGuest, byColo } = await seeded();
    expect(await m.tx.loyaltyProfiles([selfGuest, byColo])).toEqual(
      expect.arrayContaining([
        { customerId: selfGuest, earns: false, birthday: null },
        { customerId: byColo, earns: true, birthday: null },
      ]),
    );
  });

  it("solo trae a las personas pedidas y a quienes existen (quien falta no acumula)", async () => {
    const { m, holder, dependent } = await seeded();
    expect((await m.tx.loyaltyProfiles([holder])).map((p) => p.customerId)).toEqual([holder]);
    expect((await m.tx.loyaltyProfiles([dependent, "no-existe", ""])).map((p) => p.customerId)).toEqual([dependent]);
    expect(await m.tx.loyaltyProfiles([])).toEqual([]);
    // Un id repetido da una sola fila.
    expect((await m.tx.loyaltyProfiles([holder, holder])).map((p) => p.customerId)).toEqual([holder]);
  });

  it("una persona dada de baja existe, pero sin cumpleaños (RF-38)", async () => {
    const { m, dependent } = await seeded();
    await m.tx.anonymize(dependent);
    expect(await m.tx.loyaltyProfiles([dependent])).toEqual([{ customerId: dependent, earns: true, birthday: null }]);
  });
});
