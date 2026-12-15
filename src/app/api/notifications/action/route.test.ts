import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@/server/notice-actions", () => ({ runNoticeAction: m.run, REJECTED: { done: false } }));

const route = await import("./route");
const post = (body: string) => route.POST(new Request("http://localhost/api/notifications/action", { method: "POST", body, headers: { "content-type": "application/json" } }));

beforeEach(() => vi.clearAllMocks());

describe("POST /api/notifications/action (spec 006, RF-39, RF-40)", () => {
  it("pasa token y endpoint y responde lo que dice la acción", async () => {
    m.run.mockResolvedValue({ done: true, title: "Listo", body: "Hecho.", url: "/turnos" });
    const r = await post(JSON.stringify({ token: "t", endpoint: "https://push.example.com/e" }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ done: true, title: "Listo", body: "Hecho.", url: "/turnos" });
    expect(m.run).toHaveBeenCalledWith({ token: "t", endpoint: "https://push.example.com/e" }, expect.any(Date));
  });

  it("un cuerpo que no es JSON o le faltan datos: el mismo rechazo, sin tocar nada", async () => {
    for (const body of ["{", JSON.stringify({ token: "t" }), JSON.stringify({ token: 1, endpoint: "x" }), JSON.stringify({ token: "t".repeat(2000), endpoint: "x" })]) {
      const r = await post(body);
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ done: false });
    }
    expect(m.run).not.toHaveBeenCalled();
  });

  it("solo POST", () => {
    expect(Object.keys(route)).toEqual(["POST"]);
  });
});
