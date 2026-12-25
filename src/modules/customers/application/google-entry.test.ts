import { describe, expect, it } from "vitest";
import { enterWithGoogle, type GoogleIdentity } from "./google-entry";
import { memoryStore } from "./memory-store";

// Spec 011, RF-3, RF-5, RF-7 a RF-10 y RF-13: qué hace la app cuando Google devuelve a una persona.

const COLO = "colo.barbero@gmail.com";
const juan: GoogleIdentity = { userId: "u1", email: "juan@gmail.com", emailVerified: true, name: "Juan Pérez" };

function setup(barberEmail: string | null = COLO) {
  const m = memoryStore();
  return { m, enter: (who: GoogleIdentity, barber: string | null = barberEmail) => enterWithGoogle({ store: m.store, barberEmail: barber }, who) };
}

describe("enterWithGoogle: quién no entra (RF-5)", () => {
  it("sin email, no entra y no se crea nada", async () => {
    const { m, enter } = setup();
    expect(await enter({ ...juan, email: null })).toEqual({ kind: "denied" });
    expect(await enter({ ...juan, email: "   " })).toEqual({ kind: "denied" });
    expect(m.customers.size).toBe(0);
  });

  it("con el email sin verificar, no entra y no se crea nada", async () => {
    const { m, enter } = setup();
    expect(await enter({ ...juan, emailVerified: false })).toEqual({ kind: "denied" });
    expect(m.customers.size).toBe(0);
  });

  it("el email de Colo SIN verificar es denegado: no entra ni como cliente con ese email", async () => {
    const { m, enter } = setup();
    expect(await enter({ ...juan, userId: "falso", email: COLO, emailVerified: false })).toEqual({ kind: "denied" });
    expect(m.customers.size).toBe(0);
  });

  it("un email más largo de lo que guarda la base (254) se deniega en vez de romper", async () => {
    const { m, enter } = setup();
    expect(await enter({ ...juan, email: `${"a".repeat(250)}@gmail.com` })).toEqual({ kind: "denied" });
    expect(m.customers.size).toBe(0);
  });
});

describe("enterWithGoogle: Colo (RF-7, RF-8, RF-9)", () => {
  it("con el email de Colo verificado es barbero, va a la agenda y no se le crea cliente", async () => {
    const { m, enter } = setup();
    expect(await enter({ ...juan, userId: "colo", email: COLO })).toEqual({ kind: "barber", destination: "/colo" });
    expect(m.customers.size).toBe(0);
  });

  it("el email de Colo en mayúsculas y con espacios, en la configuración o en Google, igual es Colo", async () => {
    const a = setup("  Colo.Barbero@Gmail.com ");
    expect(await a.enter({ ...juan, email: "colo.barbero@gmail.com" })).toMatchObject({ kind: "barber" });
    const b = setup();
    expect(await b.enter({ ...juan, email: " COLO.BARBERO@GMAIL.COM " })).toMatchObject({ kind: "barber" });
    expect(a.m.customers.size + b.m.customers.size).toBe(0);
  });

  it("sin BARBER_EMAIL configurado, la cuenta de Colo es un cliente más (RF-8)", async () => {
    const { m, enter } = setup(null);
    expect(await enter({ ...juan, userId: "colo", email: COLO })).toMatchObject({ kind: "customer", profileComplete: false, destination: "/perfil" });
    expect(m.customers.size).toBe(1);
  });

  it("con BARBER_EMAIL vacío tampoco hay barbero", async () => {
    const { enter } = setup("");
    expect(await enter({ ...juan, email: "" })).toEqual({ kind: "denied" });
    expect(await enter(juan)).toMatchObject({ kind: "customer" });
  });

  it("otro email distinto (aunque se parezca) es cliente", async () => {
    const { enter } = setup();
    expect(await enter({ ...juan, email: "colo.barbero@gmail.com.ar" })).toMatchObject({ kind: "customer" });
  });
});

describe("enterWithGoogle: clientes (RF-3, RF-10, RF-13)", () => {
  it("la primera vez crea el cliente con el nombre de Google y el email, y va a completar el perfil", async () => {
    const { m, enter } = setup();
    const r = await enter(juan);
    expect(r).toMatchObject({ kind: "customer", profileComplete: false, destination: "/perfil" });
    if (r.kind !== "customer") throw new Error("cliente");
    expect(m.customers.get(r.customerId)).toMatchObject({ role: "holder", accountUserId: "u1", fullName: "Juan Pérez", email: "juan@gmail.com", phone: null, isDemo: false });
  });

  it("guarda el email sin espacios y en minúsculas", async () => {
    const { m, enter } = setup();
    const r = await enter({ ...juan, email: "  Juan@Gmail.COM " });
    if (r.kind !== "customer") throw new Error("cliente");
    expect(m.customers.get(r.customerId)).toMatchObject({ email: "juan@gmail.com" });
  });

  it("la segunda vez reconoce la cuenta: el mismo cliente, sin duplicar ni pisar lo que cargó", async () => {
    const { m, enter } = setup();
    const first = await enter(juan);
    if (first.kind !== "customer") throw new Error("cliente");
    Object.assign(m.customers.get(first.customerId)!, { fullName: "Juancho" });
    const again = await enter({ ...juan, name: "Otro Nombre" });
    expect(again).toMatchObject({ kind: "customer", customerId: first.customerId });
    expect(m.customers.size).toBe(1);
    expect(m.customers.get(first.customerId)).toMatchObject({ fullName: "Juancho" });
  });

  it("con el perfil completo (ya tiene celular) va a sus turnos", async () => {
    const { m, enter } = setup();
    const first = await enter(juan);
    if (first.kind !== "customer") throw new Error("cliente");
    Object.assign(m.customers.get(first.customerId)!, { phone: "+5491122334455" });
    expect(await enter(juan)).toEqual({ kind: "customer", customerId: first.customerId, profileComplete: true, destination: "/turnos" });
  });

  it("con un nombre de más de 40 letras guarda uno válido recortado", async () => {
    const { m, enter } = setup();
    const r = await enter({ ...juan, name: "A".repeat(60) });
    if (r.kind !== "customer") throw new Error("cliente");
    expect(Array.from(m.customers.get(r.customerId)!.fullName)).toHaveLength(40);
  });

  it("si Google no informa nombre, usa la parte del email antes de la @ (DT-6)", async () => {
    const { m, enter } = setup();
    for (const name of [null, "", "  ", "\n"]) {
      const r = await enter({ ...juan, userId: `u-${String(name)}`, email: "juan.perez@gmail.com", name });
      if (r.kind !== "customer") throw new Error("cliente");
      expect(m.customers.get(r.customerId)!.fullName).toBe("juan.perez");
    }
  });

  it("dos personas distintas son dos clientes", async () => {
    const { m, enter } = setup();
    await enter(juan);
    await enter({ ...juan, userId: "u2", email: "ana@gmail.com", name: "Ana" });
    expect(m.customers.size).toBe(2);
  });

  it("dos ingresos a la vez de la misma cuenta dejan un solo cliente", async () => {
    const { m, enter } = setup();
    const [a, b] = await Promise.all([enter(juan), enter(juan)]);
    expect(a).toEqual(b);
    expect(m.customers.size).toBe(1);
  });
});
