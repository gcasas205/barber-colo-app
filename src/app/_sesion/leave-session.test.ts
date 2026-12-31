import { redirect } from "next/navigation";
import { describe, expect, it, vi } from "vitest";
import { NO_CONNECTION } from "./attempt";
import { leaveSession, type LeaveDeps } from "./leave-session";
import { createGuard, type GuardedError } from "./useGuardedAction";

// Salir de la sesión sin red (S-07): el corte tiene que quedar como un aviso en el lugar, no como la pantalla de error.
// Sin DOM: se corre `leaveSession` dentro del mismo controlador que usa el hook, con una "transición" falsa.
function setup(overrides: Partial<LeaveDeps> = {}) {
  const errors: (GuardedError | null)[] = [];
  let finished: Promise<void> = Promise.resolve();
  const guard = createGuard(
    (e) => errors.push(e),
    (fn) => {
      finished = fn();
    },
  );
  const sub = { endpoint: "https://push.example.com/e", unsubscribe: vi.fn(async () => true) };
  const deps: LeaveDeps = {
    everywhere: false,
    online: () => true,
    subscription: async () => sub,
    signOut: vi.fn(async () => {}),
    signOutEverywhere: vi.fn(async () => {}),
    ...overrides,
  };
  const leave = (form = new FormData()) => guard.run((call) => leaveSession(form, deps, call));
  return { leave, deps, sub, errors, done: () => finished, last: () => errors.at(-1) };
}

const offline = async (): Promise<never> => {
  throw new TypeError("Failed to fetch");
};

describe("salir con red (RF-5, RF-11 de la 006)", () => {
  it("este navegador deja de recibir avisos y el servidor recibe su endpoint para borrar la suscripción", async () => {
    const t = setup();
    const form = new FormData();
    t.leave(form);
    await t.done();
    expect(t.sub.unsubscribe).toHaveBeenCalledOnce();
    expect(form.get("endpoint")).toBe("https://push.example.com/e");
    expect(t.deps.signOut).toHaveBeenCalledWith(form);
    expect(t.deps.signOutEverywhere).not.toHaveBeenCalled();
    expect(t.errors.filter(Boolean)).toEqual([]);
  });

  it("sin suscripción (o si no se puede leer) sale igual", async () => {
    for (const subscription of [async () => null, offline]) {
      const t = setup({ subscription });
      t.leave();
      await t.done();
      expect(t.deps.signOut).toHaveBeenCalledOnce();
    }
  });

  it("Colo sale de todos los dispositivos: llama a la otra acción", async () => {
    const t = setup({ everywhere: true });
    t.leave();
    await t.done();
    expect(t.deps.signOutEverywhere).toHaveBeenCalledOnce();
    expect(t.deps.signOut).not.toHaveBeenCalled();
  });

  it("si desuscribir falla, sale igual", async () => {
    const t = setup({ subscription: async () => ({ endpoint: "e", unsubscribe: offline }) });
    t.leave();
    await t.done();
    expect(t.deps.signOut).toHaveBeenCalledOnce();
  });
});

describe("salir y se corta la red", () => {
  it.each([
    ["salir de este dispositivo", false],
    ["salir de todos los dispositivos", true],
  ])("%s: no llega al error boundary, avisa que no hay conexión (es seguro repetir) y termina de cargar", async (_name, everywhere) => {
    const t = setup({ everywhere, signOut: offline, signOutEverywhere: offline });
    t.leave();
    await expect(t.done()).resolves.toBeUndefined();
    expect(t.last()).toEqual({ kind: "read", title: "No se pudo", message: NO_CONNECTION });
  });

  it("sin conexión del todo no toca la suscripción del celular: seguiría con sesión y sin avisos", async () => {
    const t = setup({ online: () => false, signOut: offline });
    t.leave();
    await t.done();
    expect(t.sub.unsubscribe).not.toHaveBeenCalled();
    expect(t.last()?.message).toBe(NO_CONNECTION);
  });

  it("volver a tocar Salir con red anda y borra el aviso", async () => {
    const t = setup();
    const failing = setup({ signOut: offline });
    failing.leave();
    await failing.done();
    expect(failing.last()).not.toBeNull();
    t.leave();
    await t.done();
    expect(t.last()).toBeNull();
  });
});

describe("lo que no es un corte de red", () => {
  it("la redirección del servidor (salió bien) se propaga: Next navega al ingreso", async () => {
    const t = setup({ signOut: async () => redirect("/") });
    t.leave();
    await expect(t.done()).rejects.toThrow();
    expect(t.errors.filter(Boolean)).toEqual([]);
  });
});
