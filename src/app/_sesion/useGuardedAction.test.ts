import { redirect } from "next/navigation";
import { describe, expect, it, vi } from "vitest";
import { NO_CONNECTION, NO_CONNECTION_SAVE } from "./attempt";
import { createGuard, type GuardedError } from "./useGuardedAction";

// No hay DOM en los tests (solo se dibuja con renderToStaticMarkup): se prueba el controlador que usa el hook,
// con una "transición" falsa que deja esperar el final de lo que corre (la `pending` de verdad termina ahí).
function setup() {
  const errors: (GuardedError | null)[] = [];
  let finished: Promise<void> = Promise.resolve();
  const guard = createGuard(
    (e) => errors.push(e),
    (fn) => {
      finished = fn();
    },
  );
  return { run: guard.run, errors, done: () => finished, last: () => errors.at(-1) };
}

const offline = async (): Promise<never> => {
  throw new TypeError("Failed to fetch");
};

describe("acción que guarda y se corta la red (RF de S-07)", () => {
  it("no se propaga (no llega al error boundary), avisa que se mire si quedó guardado y termina de cargar", async () => {
    const t = setup();
    const after = vi.fn();
    t.run(async (call) => {
      await call(offline);
      after(); // lo que sigue a la acción no corre: no hay resultado
    });
    await expect(t.done()).resolves.toBeUndefined(); // la transición termina: no queda "Guardando…" para siempre
    expect(after).not.toHaveBeenCalled();
    expect(t.last()).toEqual({ kind: "save", title: "No sabemos si se guardó", message: NO_CONNECTION_SAVE });
  });

  it("lo escrito queda: el controlador no toca nada de la pantalla, solo marca el error", async () => {
    const t = setup();
    const typed = { name: "Lucas", phone: "11 3816 3491" }; // el estado del formulario, fuera del controlador
    t.run(async (call) => {
      await call(offline);
    });
    await t.done();
    expect(typed).toEqual({ name: "Lucas", phone: "11 3816 3491" });
    expect(t.errors.filter(Boolean)).toHaveLength(1);
  });

  it("al reintentar y andar, el aviso se borra al empezar", async () => {
    const t = setup();
    t.run(async (call) => void (await call(offline)));
    await t.done();
    expect(t.last()?.kind).toBe("save");
    t.run(async (call) => void (await call(async () => ({ ok: true }))));
    await t.done();
    expect(t.last()).toBeNull();
  });
});

describe("acción de lectura que se corta", () => {
  it("dice 'No hay conexión. Probá de nuevo' (no hay nada que revisar)", async () => {
    const t = setup();
    t.run(async (call) => void (await call(offline, "read")));
    await t.done();
    expect(t.last()).toEqual({ kind: "read", title: "No se pudo", message: NO_CONNECTION });
  });
});

describe("el resultado de la acción", () => {
  it("call devuelve el valor tal cual (también null y undefined)", async () => {
    const t = setup();
    const got: unknown[] = [];
    t.run(async (call) => {
      got.push(await call(async () => ({ ok: true })), await call(async () => null), await call(async () => undefined));
    });
    await t.done();
    expect(got).toEqual([{ ok: true }, null, undefined]);
    expect(t.last()).toBeNull();
  });
});

describe("lo que no es un corte de red", () => {
  it("una redirección del servidor se propaga (Next navega; no se pisa con un aviso)", async () => {
    const t = setup();
    t.run(async (call) => void (await call(async () => redirect("/turnos"))));
    await expect(t.done()).rejects.toThrow();
    expect(t.errors.filter(Boolean)).toEqual([]);
  });

  it("un error del propio código de la pantalla no se esconde", async () => {
    const t = setup();
    t.run(async () => {
      throw new RangeError("bug de la pantalla");
    });
    await expect(t.done()).rejects.toThrow("bug de la pantalla");
  });
});
