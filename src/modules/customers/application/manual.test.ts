import { describe, expect, it } from "vitest";
import type { Actor } from "@/modules/identity";
import type { PhoneE164 } from "../domain/phone";
import { createManualCustomer, searchCustomers, searchQuery } from "./manual";
import { memoryStore } from "./memory-store";

// Spec 005, T4: Colo busca clientes y carga uno sin cuenta (RF-2 a RF-4, RF-23).
const colo: Actor = { kind: "barber", userId: "colo", demo: false };
const coloDemo: Actor = { kind: "barber", userId: "colo-demo", demo: true };
const lucasPhone = "+5491138163491" as PhoneE164;

/** Lucas (titular, con celular), Tomi (a cargo de Lucas) y Ana (sin cuenta). */
async function seeded() {
  const m = memoryStore();
  const lucas = await m.tx.createDemoHolder("u1", "Lucas Pérez");
  await m.tx.updateProfile(lucas, { fullName: "Lucas Pérez", phone: lucasPhone, birthday: null });
  const tomi = await m.tx.createDependent({ accountUserId: "u1", fullName: "Tomi", birthday: null, isDemo: false });
  const ana = await m.tx.createGuest({ fullName: "Ana Núñez", phone: "+5491100000000" as PhoneE164 });
  return { m, deps: { store: m.store }, lucas, tomi, ana };
}

describe("buscar clientes (spec 005, RF-2)", () => {
  it("por nombre, sin tildes ni mayúsculas", async () => {
    const { deps, ana } = await seeded();
    expect(await searchCustomers(deps, colo, "NUÑ")).toEqual([
      { id: ana, kind: "guest", name: "Ana Núñez", nickname: null, phone: "+5491100000000", holderName: null },
    ]);
  });

  it("por parte del celular: el titular y sus personas a cargo (con el celular del titular)", async () => {
    const { deps, lucas, tomi } = await seeded();
    const found = await searchCustomers(deps, colo, "3816-3491");
    expect(found.map((c) => [c.id, c.phone, c.holderName])).toEqual(
      expect.arrayContaining([
        [lucas, lucasPhone, null],
        [tomi, lucasPhone, "Lucas Pérez"],
      ]),
    );
    expect(found).toHaveLength(2);
  });

  it("no encuentra dados de baja ni vinculados; con menos de 2 letras o 4 dígitos, no busca", async () => {
    const { m, deps, ana, tomi } = await seeded();
    await m.tx.anonymize(tomi);
    await m.tx.linkGuest(ana, "otro");
    expect(await searchCustomers(deps, colo, "tomi")).toEqual([]);
    expect(await searchCustomers(deps, colo, "ana")).toEqual([]);
    expect(await searchCustomers(deps, colo, "a")).toEqual([]);
    expect(await searchCustomers(deps, colo, "349")).toEqual([]);
  });

  it("desde 2 letras o 4 dígitos", async () => {
    const { deps, ana, lucas } = await seeded();
    expect((await searchCustomers(deps, colo, "an")).map((c) => c.id)).toContain(ana);
    expect((await searchCustomers(deps, colo, "3491")).map((c) => c.id)).toContain(lucas);
  });

  it("hasta 10", async () => {
    const m = memoryStore();
    for (let i = 0; i < 12; i++) await m.tx.createGuest({ fullName: `Juan ${i}`, phone: `+54911000000${String(i).padStart(2, "0")}` as PhoneE164 });
    expect(await searchCustomers({ store: m.store }, colo, "juan")).toHaveLength(10);
  });

  it("solo cuentas (para vincular): el tope de 10 se aplica después de sacar a los sin cuenta", async () => {
    const m = memoryStore();
    for (let i = 0; i < 12; i++) await m.tx.createGuest({ fullName: `Juan Sin Cuenta ${i}`, phone: `+54911000000${String(i).padStart(2, "0")}` as PhoneE164 });
    const lucas = await m.tx.createDemoHolder("u1", "Zzz Juan Titular"); // ordena después de los 12 sin cuenta
    const tomi = await m.tx.createDependent({ accountUserId: "u1", fullName: "Zzz Juan Hijo", birthday: null, isDemo: false });
    const found = await searchCustomers({ store: m.store }, colo, "juan", { accountsOnly: true });
    expect(found.map((c) => c.id).sort()).toEqual([lucas, tomi].sort());
    expect(await searchCustomers({ store: m.store }, colo, "juan")).toHaveLength(10); // sin el filtro, los sin cuenta llenan el tope
  });

  it("RF-23: solo Colo", async () => {
    const { deps } = await seeded();
    const lucasActor: Actor = { kind: "customer", userId: "u1", customerId: "c1", profileComplete: true, demo: true };
    expect(await searchCustomers(deps, lucasActor, "ana")).toEqual([]);
  });

  it("searchQuery: letras → nombre normalizado; dígitos → parte del celular; los comodines no cuentan", () => {
    expect(searchQuery("  José  María ")).toEqual({ name: "jose maria", digits: null });
    expect(searchQuery("11 3816")).toEqual({ name: null, digits: "113816" });
    expect(searchQuery("%_")).toBeNull();
    expect(searchQuery("")).toBeNull();
  });
});

describe("cliente nuevo (spec 005, RF-3, RF-4)", () => {
  it("RF-3: crea un cliente sin cuenta, cargado por Colo", async () => {
    const { m, deps } = await seeded();
    const r = await createManualCustomer(deps, colo, { name: " Juan  Gómez ", phone: "11 5555-1234" });
    expect(r).toEqual({ ok: true, value: { id: expect.any(String) } });
    const id = r.ok ? r.value.id : "";
    expect(m.customers.get(id)).toMatchObject({ role: "guest", fullName: "Juan Gómez", phone: "+5491155551234", isDemo: false, registeredBy: "barber" });
  });

  it("Colo de prueba: el cliente queda de prueba, con la marca (demo)", async () => {
    const { m, deps } = await seeded();
    const r = await createManualCustomer(deps, coloDemo, { name: "Juan", phone: "11 5555-1234" });
    expect(m.customers.get(r.ok ? r.value.id : "")).toMatchObject({ fullName: "Juan (demo)", isDemo: true });
  });

  it("caso 1 (RF-4): con el celular de un titular no crea otro; devuelve el que existe", async () => {
    const { m, deps, lucas } = await seeded();
    const before = m.customers.size;
    expect(await createManualCustomer(deps, colo, { name: "Juan", phone: "11 3816-3491" })).toEqual({
      ok: false,
      error: { existing: { id: lucas, kind: "holder", name: "Lucas Pérez", nickname: null, phone: lucasPhone, holderName: null } },
    });
    expect(m.customers.size).toBe(before);
  });

  it("RF-4: si otro carga el mismo celular a la vez (la base lo frena), devuelve el que quedó", async () => {
    const { m, deps } = await seeded();
    const create = m.tx.createManualCustomer;
    let first = true;
    m.tx.createManualCustomer = async (c) => {
      if (first) {
        first = false;
        await m.tx.createGuest({ fullName: "Ganó Otro", phone: c.phone }); // el otro pedido entró antes
      }
      return create(c);
    };
    const r = await createManualCustomer(deps, colo, { name: "Juan", phone: "11 5555-1234" });
    expect(r).toMatchObject({ ok: false, error: { existing: { name: "Ganó Otro", kind: "guest" } } });
  });

  it("valida nombre y celular por campo", async () => {
    const { deps } = await seeded();
    expect(await createManualCustomer(deps, colo, { name: "J", phone: "123" })).toEqual({
      ok: false,
      error: { fields: { name: "NAME_LENGTH", phone: "PHONE_INVALID" } },
    });
  });

  it("un campo bien y otro mal: solo el error del que está mal", async () => {
    const { deps } = await seeded();
    expect(await createManualCustomer(deps, colo, { name: "Juan", phone: "123" })).toEqual({ ok: false, error: { fields: { phone: "PHONE_INVALID" } } });
    expect(await createManualCustomer(deps, colo, { name: "J", phone: "11 5555-1234" })).toEqual({ ok: false, error: { fields: { name: "NAME_LENGTH" } } });
  });

  it("RF-23: solo Colo", async () => {
    const { deps } = await seeded();
    const guest: Actor = { kind: "guest", userId: "g1", customerId: null };
    expect(await createManualCustomer(deps, guest, { name: "Juan", phone: "11 5555-1234" })).toEqual({ ok: false, error: "NOT_ALLOWED" });
  });
});
