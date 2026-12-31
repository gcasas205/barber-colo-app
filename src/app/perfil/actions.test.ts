import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ saveProfile: vi.fn(), actor: { current: null as unknown }, redirect: vi.fn() }));
vi.mock("@/modules/customers", () => ({ saveProfile: m.saveProfile, addDependent: vi.fn(), removeDependent: vi.fn(), updateDependent: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    m.redirect(to);
    throw new Error(`NEXT_REDIRECT ${to}`);
  },
}));
vi.mock("@/server/auth/actor", () => ({ getActor: async () => m.actor.current }));
vi.mock("@/server/customers", () => ({ customersStore: () => "store" }));

const { saveProfileAction } = await import("./actions");

const customer = (profileComplete: boolean) => ({ kind: "customer", customerId: "c1", userId: "u1", profileComplete, demo: false });
const form = (values: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
};

beforeEach(() => {
  vi.clearAllMocks();
  m.actor.current = customer(true);
});

// Defecto de la spec 004 que la 009 (cumpleaños) vuelve visible: React 19 vacía los campos no controlados al terminar la
// acción y volvían a los valores viejos de la página. Tras guardar, el estado tiene que traer lo guardado.
describe("guardar el perfil conserva lo guardado en el formulario", () => {
  it("al guardar con éxito devuelve `typed` con nombre, celular, día y mes", async () => {
    m.saveProfile.mockResolvedValue({ ok: true, value: { merged: false } });
    const r = await saveProfileAction({}, form({ name: "  Gonzalo ", phone: "11 3816-3491", birthDay: "7", birthMonth: "3" }));
    expect(r).toEqual({ saved: true, typed: { name: "Gonzalo", phone: "11 3816-3491", birthDay: 7, birthMonth: 3 } });
  });

  it("sin cumpleaños, día y mes quedan en null (no 0)", async () => {
    m.saveProfile.mockResolvedValue({ ok: true, value: { merged: false } });
    const r = await saveProfileAction({}, form({ name: "Gonzalo", phone: "1138163491", birthDay: "", birthMonth: "" }));
    expect(r).toEqual({ saved: true, typed: { name: "Gonzalo", phone: "1138163491", birthDay: null, birthMonth: null } });
  });

  it("un error de validación devuelve los campos con error y lo escrito, sin `saved` (no se pierde lo tipeado)", async () => {
    m.saveProfile.mockResolvedValue({ ok: false, error: { fields: { phone: "PHONE_TAKEN" } } });
    expect(await saveProfileAction({}, form({ name: "G", phone: "1", birthDay: "", birthMonth: "" }))).toEqual({
      fields: { phone: "PHONE_TAKEN" },
      typed: { name: "G", phone: "1", birthDay: null, birthMonth: null },
    });
  });

  it("un cumpleaños incompleto conserva lo escrito, incluido el día elegido", async () => {
    m.saveProfile.mockResolvedValue({ ok: false, error: { fields: { birthday: "BIRTHDAY_INCOMPLETE" } } });
    const r = await saveProfileAction({}, form({ name: "G", phone: "1138163491", birthDay: "7", birthMonth: "" }));
    expect(r.saved).toBeUndefined();
    expect(r.typed).toEqual({ name: "G", phone: "1138163491", birthDay: 7, birthMonth: null });
  });

  it("si no se pudo guardar (NOT_ALLOWED) también conserva lo escrito", async () => {
    m.saveProfile.mockResolvedValue({ ok: false, error: "NOT_ALLOWED" });
    expect(await saveProfileAction({}, form({ name: "G", phone: "1138163491" }))).toEqual({
      form: "TRY_AGAIN",
      typed: { name: "G", phone: "1138163491", birthDay: null, birthMonth: null },
    });
  });

  it("la primera vez (perfil incompleto) sigue redirigiendo a /turnos", async () => {
    m.actor.current = customer(false);
    m.saveProfile.mockResolvedValue({ ok: true, value: { merged: false } });
    await expect(saveProfileAction({}, form({ name: "G", phone: "1138163491" }))).rejects.toThrow("NEXT_REDIRECT /turnos");
  });
});
