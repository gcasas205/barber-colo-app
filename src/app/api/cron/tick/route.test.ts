import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ runTick: vi.fn() }));
vi.mock("@/server/tick", () => ({ runTick: m.runTick }));

const route = await import("./route");
const SECRET = "c".repeat(40);
const post = (secret?: string) =>
  route.POST(new Request("http://localhost/api/cron/tick", { method: "POST", headers: secret === undefined ? {} : { "x-cron-secret": secret } }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CRON_SECRET", SECRET);
  m.runTick.mockResolvedValue({ deliverPending: { sent: 1 } });
});

describe("POST /api/cron/tick (spec 006, RF-46)", () => {
  it("sin secreto → 401 sin cuerpo y sin correr nada", async () => {
    const r = await post();
    expect(r.status).toBe(401);
    expect(await r.text()).toBe("");
    expect(m.runTick).not.toHaveBeenCalled();
  });

  it("secreto incorrecto → 401", async () => {
    expect((await post("x".repeat(40))).status).toBe(401);
    expect(m.runTick).not.toHaveBeenCalled();
  });

  it("sin CRON_SECRET configurado → 401 a todo", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await post("")).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "corto");
    expect((await post("corto")).status).toBe(401);
    expect(m.runTick).not.toHaveBeenCalled();
  });

  it("con el secreto corre los pasos y responde solo contadores", async () => {
    const r = await post(SECRET);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ deliverPending: { sent: 1 } });
    expect(m.runTick).toHaveBeenCalledOnce();
  });

  it("solo POST: no hay GET (Next responde 405)", () => {
    expect(Object.keys(route)).not.toContain("GET");
  });
});
