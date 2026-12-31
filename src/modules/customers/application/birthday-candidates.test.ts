import { describe, expect, it } from "vitest";
import type { PhoneE164 } from "../domain/phone";
import { memoryStore } from "./memory-store";

// Spec 009, T8 (RF-35, RF-36, RF-37): a quién mira el reloj para el aviso de cumpleaños.
async function seeded() {
  const m = memoryStore();
  const holder = await m.tx.createDemoHolder("u1", "Lucas Pérez");
  await m.tx.updateProfile(holder, { fullName: "Lucas Pérez", phone: "+5491138163491" as PhoneE164, birthday: { day: 8, month: 1 } });
  const child = await m.tx.createDependent({ accountUserId: "u1", fullName: "Tomi Pérez", birthday: { day: 29, month: 2 }, isDemo: false });
  const noBirthday = await m.tx.createDependent({ accountUserId: "u1", fullName: "Sin fecha", birthday: null, isDemo: false });
  const guest = await m.tx.createGuest({ fullName: "Invitado solo", phone: "+5491100000001" as PhoneE164 });
  const byColo = await m.tx.createManualCustomer({ fullName: "Ana Núñez", phone: "+5491100000002" as PhoneE164, isDemo: false });
  return { m, holder, child, noBirthday, guest, byColo };
}

describe("birthdayCandidates", () => {
  it("trae al titular y a la persona a cargo con su cumpleaños en los pares pedidos, con nombre completo", async () => {
    const { m, holder, child } = await seeded();
    const found = await m.tx.birthdayCandidates([
      { day: 8, month: 1 },
      { day: 29, month: 2 },
    ]);
    expect(found).toHaveLength(2);
    expect(found).toEqual(
      expect.arrayContaining([
        { customerId: holder, fullName: "Lucas Pérez", birthday: { day: 8, month: 1 } },
        { customerId: child, fullName: "Tomi Pérez", birthday: { day: 29, month: 2 } },
      ]),
    );
  });

  it("solo los pares pedidos (mes y día juntos, no cualquiera de los dos)", async () => {
    const { m, holder } = await seeded();
    expect((await m.tx.birthdayCandidates([{ day: 8, month: 1 }])).map((c) => c.customerId)).toEqual([holder]);
    expect(await m.tx.birthdayCandidates([{ day: 8, month: 2 }])).toEqual([]);
    expect(await m.tx.birthdayCandidates([{ day: 29, month: 1 }])).toEqual([]);
    expect(await m.tx.birthdayCandidates([])).toEqual([]);
  });

  it("RF-37: un cliente sin cuenta (invitado o cargado por Colo) no es candidato, aunque tenga cumpleaños", async () => {
    const { m, guest, byColo } = await seeded();
    // La aplicación no se lo deja cargar, pero la base sí lo admitiría (SQL a mano): igual no se le avisa.
    (m.customers.get(guest)!).birthday = { day: 8, month: 1 };
    (m.customers.get(byColo)!).birthday = { day: 8, month: 1 };
    const ids = (await m.tx.birthdayCandidates([{ day: 8, month: 1 }])).map((c) => c.customerId);
    expect(ids).not.toContain(guest);
    expect(ids).not.toContain(byColo);
  });

  it("RF-36: sin cumpleaños cargado no es candidato", async () => {
    const { m, noBirthday } = await seeded();
    const everyDay = Array.from({ length: 31 }, (_, i) => ({ day: i + 1, month: 1 }));
    expect((await m.tx.birthdayCandidates(everyDay)).map((c) => c.customerId)).not.toContain(noBirthday);
  });

  it("RF-38: una persona dada de baja no es candidata y un cliente vinculado tampoco", async () => {
    const { m, child, holder } = await seeded();
    await m.tx.anonymize(child);
    expect(await m.tx.birthdayCandidates([{ day: 29, month: 2 }])).toEqual([]);
    m.customers.get(holder)!.linkedTo = "otro";
    expect(await m.tx.birthdayCandidates([{ day: 8, month: 1 }])).toEqual([]);
  });
});
