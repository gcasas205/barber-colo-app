import { notFound, redirect } from "next/navigation";
import { describe, expect, it } from "vitest";
import { attempt, guarded, guardedForm, NO_CONNECTION, NO_CONNECTION_SAVE } from "./attempt";

const offline = async (): Promise<never> => {
  throw new TypeError("Failed to fetch");
};

describe("acciones que pueden fallar por la red", () => {
  it("devuelve lo que devolvió la acción", async () => {
    expect(await attempt(async () => ({ ok: true }))).toEqual({ ok: true });
    expect(await attempt(async () => 0)).toBe(0); // un resultado "vacío" no es un fallo
  });

  it("si la acción lanza (se cortó la red), devuelve null en vez de tirar la pantalla", async () => {
    expect(await attempt(offline)).toBeNull();
  });

  it("el texto para la persona no es técnico", () => {
    expect(NO_CONNECTION).toBe("No hay conexión. Revisá tu internet y probá de nuevo.");
  });

  it("al guardar, el texto manda a mirar si quedó guardado antes de repetir (el pedido pudo llegar)", () => {
    expect(NO_CONNECTION_SAVE).toContain("No hay conexión");
    expect(NO_CONNECTION_SAVE).toMatch(/mirá si quedó guardado antes de volver a intentarlo/);
    expect(NO_CONNECTION_SAVE).not.toMatch(/Failed|TypeError|fetch/i);
  });
});

describe("guarded: distingue un fallo de un resultado vacío", () => {
  it("devuelve el valor, aunque sea null, undefined o 0 (acciones que no devuelven nada)", async () => {
    expect(await guarded(async () => ({ ok: true }))).toEqual({ ok: true, value: { ok: true } });
    expect(await guarded(async () => null)).toEqual({ ok: true, value: null });
    expect(await guarded(async () => undefined)).toEqual({ ok: true, value: undefined });
    expect(await guarded(async () => 0)).toEqual({ ok: true, value: 0 });
  });

  it("si la acción lanza, devuelve ok: false sin propagar el error", async () => {
    expect(await guarded(offline)).toEqual({ ok: false });
  });
});

describe("una redirección o un 404 del servidor no son un corte de red", () => {
  it("guarded y attempt la dejan pasar (Next navega; no se muestra 'No hay conexión')", async () => {
    await expect(guarded(async () => redirect("/"))).rejects.toThrow();
    await expect(attempt(async () => redirect("/turnos"))).rejects.toThrow();
    await expect(guarded(async () => notFound())).rejects.toThrow();
  });
});

describe("guardedForm: formularios con useActionState", () => {
  type State = { form?: string; saved?: boolean };
  const form = new FormData();

  it("pasa el estado que devuelve la acción", async () => {
    const wrapped = guardedForm(async (): Promise<State> => ({ saved: true }), () => ({ form: "NO_CONNECTION" }));
    expect(await wrapped({}, form)).toEqual({ saved: true });
  });

  it("si se corta la red, devuelve el estado de error en vez de tirar la pantalla", async () => {
    const wrapped = guardedForm<State>(offline, () => ({ form: "NO_CONNECTION" }));
    expect(await wrapped({}, form)).toEqual({ form: "NO_CONNECTION" });
  });

  it("le pasa al estado de error lo anterior y lo escrito (para no perderlo)", async () => {
    const typed = new FormData();
    typed.set("name", "Lucas");
    const wrapped = guardedForm<State>(offline, (prev, f) => ({ ...prev, form: String(f.get("name")) }));
    expect(await wrapped({ saved: false }, typed)).toEqual({ saved: false, form: "Lucas" });
  });

  it("deja pasar la redirección (ej.: la primera vez el perfil lleva a los turnos)", async () => {
    const wrapped = guardedForm<State>(async () => redirect("/turnos"), () => ({ form: "NO_CONNECTION" }));
    await expect(wrapped({}, form)).rejects.toThrow();
  });
});
