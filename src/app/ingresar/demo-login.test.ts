import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({
  demoEnabled: false,
  signInWithPassword: vi.fn(),
  signOut: vi.fn(async () => ({})),
  enterAsDemo: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
}));
vi.mock("next/navigation", () => ({ redirect: m.redirect }));
vi.mock("@/modules/customers", () => ({ enterAsDemo: m.enterAsDemo, enterAsGuest: vi.fn() }));
vi.mock("@/modules/notifications", () => ({ unsubscribe: vi.fn(), forgetUser: vi.fn() }));
vi.mock("@/server/customers", () => ({ customersStore: () => "store", ipHash: async () => "hash" }));
vi.mock("@/server/notifications", () => ({ notificationsDeps: () => ({}) }));
vi.mock("@/server/auth/actor", () => ({ getActor: async () => ({ kind: "none" }) }));
vi.mock("@/shared/config/env", () => ({ authEnv: () => ({ DEMO_ENABLED: m.demoEnabled }) }));
vi.mock("@/server/auth/supabase", () => ({
  supabaseServer: async () => ({ auth: { signInWithPassword: m.signInWithPassword, signOut: m.signOut } }),
}));

const actions = await import("./actions");
const { signInAsDemo } = actions;

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

beforeEach(() => {
  vi.clearAllMocks();
  m.demoEnabled = true;
  m.signInWithPassword.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
  m.enterAsDemo.mockResolvedValue({ ok: true, value: { kind: "barber" } });
});

describe("ingreso con una cuenta de prueba (S-01)", () => {
  it("con la demo activa y una clave válida, resuelve las credenciales en el servidor y entra como Colo", async () => {
    await expect(signInAsDemo({}, form({ key: "colo" }))).rejects.toThrow("REDIRECT /colo");
    expect(m.signInWithPassword).toHaveBeenCalledWith({ email: "colo@example.com", password: "colo1234" });
    expect(m.enterAsDemo).toHaveBeenCalledWith(
      { store: "store", demoEnabled: true },
      { authUserId: "u1", email: "colo@example.com" },
    );
  });

  it("un cliente de prueba va a sus turnos", async () => {
    m.enterAsDemo.mockResolvedValue({ ok: true, value: { kind: "customer", customerId: "c1" } });
    await expect(signInAsDemo({}, form({ key: "cliente2" }))).rejects.toThrow("REDIRECT /turnos");
    expect(m.signInWithPassword).toHaveBeenCalledWith({ email: "cliente2@example.com", password: "cliente1234" });
  });

  it("con la demo apagada rechaza sin llegar a Supabase ni a la base (cerrado por defecto)", async () => {
    m.demoEnabled = false;
    const out = await signInAsDemo({}, form({ key: "colo" }));
    expect(out).toEqual({ error: "DEMO_UNAVAILABLE" });
    expect(m.signInWithPassword).not.toHaveBeenCalled();
    expect(m.enterAsDemo).not.toHaveBeenCalled();
    expect(m.redirect).not.toHaveBeenCalled();
  });

  it("una clave desconocida, vacía o ausente se rechaza sin llegar a Supabase", async () => {
    for (const fields of [{ key: "admin" }, { key: "" }, { key: "__proto__" }, {}] as Record<string, string>[]) {
      expect(await signInAsDemo({}, form(fields))).toEqual({ error: "DEMO_UNAVAILABLE" });
    }
    expect(m.signInWithPassword).not.toHaveBeenCalled();
  });

  it("no hay forma de ingresar con un correo y una contraseña que mande el navegador", async () => {
    // Un pedido armado a mano, con credenciales propias o con las de Colo y sin clave, no entra.
    const own = await signInAsDemo({}, form({ email: "otra@persona.com", password: "mi-clave" }));
    const colo = await signInAsDemo({}, form({ email: "colo@example.com", password: "colo1234" }));
    expect([own, colo]).toEqual([{ error: "DEMO_UNAVAILABLE" }, { error: "DEMO_UNAVAILABLE" }]);
    // Y con clave, las credenciales son siempre las del servidor, no las que viajan en el formulario.
    await expect(signInAsDemo({}, form({ key: "cliente1", email: "otra@persona.com", password: "mi-clave" }))).rejects.toThrow("REDIRECT");
    expect(m.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(m.signInWithPassword).toHaveBeenCalledWith({ email: "cliente1@example.com", password: "cliente1234" });
    expect("signInWithPassword" in actions).toBe(false);
  });

  it("si la cuenta de prueba no existe en Supabase (o la contraseña no coincide), falla con el mismo aviso", async () => {
    m.signInWithPassword.mockResolvedValue({ data: { user: null }, error: { message: "Invalid login credentials" } });
    expect(await signInAsDemo({}, form({ key: "colo" }))).toEqual({ error: "DEMO_UNAVAILABLE" });
    expect(m.enterAsDemo).not.toHaveBeenCalled();
  });

  it("si el caso de uso no la deja entrar, cierra la sesión recién abierta y falla con el mismo aviso", async () => {
    m.enterAsDemo.mockResolvedValue({ ok: false, error: "NOT_ALLOWED" });
    expect(await signInAsDemo({}, form({ key: "colo" }))).toEqual({ error: "DEMO_UNAVAILABLE" });
    expect(m.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(m.redirect).not.toHaveBeenCalled();
  });
});
