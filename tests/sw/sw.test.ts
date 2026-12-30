import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Spec 006, T6: public/sw.js en un `vm`, con `self`, `registration` y `clients` falsos (plan §10).
const SOURCE = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
const ORIGIN = "https://barber-colo.example";

type Handler = (e: unknown) => void;

function load(fetchImpl: (url: string, init: RequestInit) => Promise<{ ok: boolean; json(): Promise<unknown> }> = async () => ({ ok: false, json: async () => ({}) })) {
  const handlers: Record<string, Handler> = {};
  const windows: { url: string; focus: ReturnType<typeof vi.fn>; navigate: ReturnType<typeof vi.fn>; postMessage: ReturnType<typeof vi.fn> }[] = [];
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (name: string, h: Handler) => (handlers[name] = h),
    skipWaiting: vi.fn(),
    registration: {
      showNotification: vi.fn(async () => {}),
      pushManager: { getSubscription: vi.fn(async () => ({ endpoint: "https://push.example/e1" })), subscribe: vi.fn(async () => ({})) },
    },
    clients: {
      matchAll: vi.fn(async () => windows),
      openWindow: vi.fn(async () => null),
      claim: vi.fn(async () => {}),
    },
  };
  const fetchMock = vi.fn(fetchImpl);
  runInNewContext(SOURCE, { self, fetch: fetchMock, URL, JSON, Promise, console });
  const waits: Promise<unknown>[] = [];
  const fire = async (name: string, e: Record<string, unknown>) => {
    handlers[name]({ ...e, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  };
  return { self, windows, fire, fetchMock };
}

const notification = (data: unknown) => ({ data, close: vi.fn() });

let sw: ReturnType<typeof load>;
beforeEach(() => {
  sw = load();
});

describe("service worker: push (RF-16, RF-37)", () => {
  it("muestra el aviso con tag = id, botones y datos, y avisa a las pestañas abiertas", async () => {
    sw.windows.push({ url: `${ORIGIN}/turnos`, focus: vi.fn(), navigate: vi.fn(), postMessage: vi.fn() });
    const payload = {
      id: "7",
      tag: "7",
      title: "Nuevo turno",
      body: "Juan reservó Corte.",
      url: "/colo?dia=2026-12-18",
      actions: [{ action: "cancel", title: "Cancelar turno", mode: "open", url: "/turnos?cancelar=a1" }],
    };
    await sw.fire("push", { data: { json: () => payload } });
    expect(sw.self.registration.showNotification).toHaveBeenCalledWith(
      "Nuevo turno",
      expect.objectContaining({
        body: "Juan reservó Corte.",
        tag: "7",
        actions: [{ action: "cancel", title: "Cancelar turno" }],
        data: { url: "/colo?dia=2026-12-18", actions: payload.actions },
      }),
    );
    expect(sw.windows[0].postMessage).toHaveBeenCalledWith({ type: "notice" });
  });

  it("un push sin datos o ilegible no muestra nada", async () => {
    await sw.fire("push", { data: null });
    await sw.fire("push", { data: { json: () => { throw new Error("x"); } } });
    expect(sw.self.registration.showNotification).not.toHaveBeenCalled();
  });
});

describe("service worker: clic (RF-37 a RF-41)", () => {
  const data = {
    url: "/turnos",
    actions: [
      { action: "confirm", title: "Confirmar", mode: "direct", token: "tok" },
      { action: "cancel", title: "Cancelar turno", mode: "open", url: "/turnos?cancelar=a1" },
    ],
  };

  it("sin acción: abre la url del aviso (enfoca una ventana abierta y la lleva ahí)", async () => {
    await sw.fire("notificationclick", { notification: notification(data), action: "" });
    expect(sw.self.clients.openWindow).toHaveBeenCalledWith(`${ORIGIN}/turnos`);
    const w = { url: `${ORIGIN}/perfil`, focus: vi.fn(async () => w), navigate: vi.fn(async () => w), postMessage: vi.fn() };
    sw.windows.push(w);
    await sw.fire("notificationclick", { notification: notification(data), action: "" });
    expect(w.navigate).toHaveBeenCalledWith(`${ORIGIN}/turnos`);
    expect(w.focus).toHaveBeenCalled();
  });

  it("acción open: abre su url sin llamar al servidor (RF-38)", async () => {
    await sw.fire("notificationclick", { notification: notification(data), action: "cancel" });
    expect(sw.self.clients.openWindow).toHaveBeenCalledWith(`${ORIGIN}/turnos?cancelar=a1`);
    expect(sw.fetchMock).not.toHaveBeenCalled();
  });

  it("acción direct que vale: llama a la ruta con token y endpoint y muestra el resultado (RF-39)", async () => {
    sw = load(async () => ({ ok: true, json: async () => ({ done: true, title: "Listo", body: "Confirmaste tu turno.", url: "/turnos" }) }));
    await sw.fire("notificationclick", { notification: notification(data), action: "confirm" });
    expect(sw.fetchMock).toHaveBeenCalledWith(
      "/api/notifications/action",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ token: "tok", endpoint: "https://push.example/e1" }) }),
    );
    expect(sw.self.registration.showNotification).toHaveBeenCalledWith("Listo", expect.objectContaining({ body: "Confirmaste tu turno.", data: { url: "/turnos", actions: [] } }));
    expect(sw.self.clients.openWindow).not.toHaveBeenCalled();
  });

  it("acción direct que ya no vale: abre la app donde dice el servidor (RF-39)", async () => {
    sw = load(async () => ({ ok: true, json: async () => ({ done: false, url: "/turnos" }) }));
    await sw.fire("notificationclick", { notification: notification(data), action: "confirm" });
    expect(sw.self.clients.openWindow).toHaveBeenCalledWith(`${ORIGIN}/turnos`);
    expect(sw.self.registration.showNotification).not.toHaveBeenCalled();
  });

  it("acción direct sin red: abre la url del aviso", async () => {
    sw = load(async () => { throw new Error("offline"); });
    await sw.fire("notificationclick", { notification: notification(data), action: "confirm" });
    expect(sw.self.clients.openWindow).toHaveBeenCalledWith(`${ORIGIN}/turnos`);
  });

  // B-01: el navegador trata `\` como `/` en una url `https://`, así que `/\evil.com` es otro sitio. Se compara el origen que
  // resulta de armar la url, no cómo empieza el texto.
  it("B-01: nunca sale del sitio, sea cual sea el truco con las barras (la principal en su lugar)", async () => {
    const urls = [
      "/\\evil.com",
      "/\\/evil.com",
      "\\\\evil.com",
      "//evil.com",
      "///evil.com",
      "https://evil.com",
      "https://evil.com/turnos",
      "http://barber-colo.example/turnos", // mismo dominio con otro protocolo: otro origen
      "https://barber-colo.example.evil.com/turnos",
      "https://barber-colo.example@evil.com/turnos",
      "/\t/evil.com", // el navegador se come las tabulaciones y los saltos de línea de una url
      "/\n/evil.com",
      "\t//evil.com",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "",
      42,
      null,
      undefined,
    ];
    for (const url of urls) await sw.fire("notificationclick", { notification: notification({ url, actions: [] }), action: "" });
    expect(sw.self.clients.openWindow.mock.calls).toEqual(urls.map(() => [`${ORIGIN}/`]));
  });

  it("B-01: las rutas de la app siguen andando, con su búsqueda y su fragmento", async () => {
    const urls = ["/turnos", "/t#abc", "/colo?dia=2026-12-18", "/turnos?cancelar=a1#x", "/", `${ORIGIN}/perfil`];
    for (const url of urls) await sw.fire("notificationclick", { notification: notification({ url, actions: [] }), action: "" });
    expect(sw.self.clients.openWindow.mock.calls).toEqual([
      [`${ORIGIN}/turnos`],
      [`${ORIGIN}/t#abc`],
      [`${ORIGIN}/colo?dia=2026-12-18`],
      [`${ORIGIN}/turnos?cancelar=a1#x`],
      [`${ORIGIN}/`],
      [`${ORIGIN}/perfil`],
    ]);
  });

  it("B-01: la url de una acción `open` y la que devuelve el servidor pasan por el mismo filtro", async () => {
    const evil = { url: "/turnos", actions: [{ action: "cancel", title: "Cancelar", mode: "open", url: "/\\evil.com" }] };
    await sw.fire("notificationclick", { notification: notification(evil), action: "cancel" });
    sw = load(async () => ({ ok: true, json: async () => ({ done: false, url: "/\\evil.com" }) }));
    const direct = { url: "/turnos", actions: [{ action: "confirm", title: "Confirmar", mode: "direct", token: "tok" }] };
    await sw.fire("notificationclick", { notification: notification(direct), action: "confirm" });
    expect(sw.self.clients.openWindow.mock.calls).toEqual([[`${ORIGIN}/`]]);
  });

  it("nunca abre otro sitio: una url externa o `//` lleva a la principal", async () => {
    await sw.fire("notificationclick", { notification: notification({ url: "//malo.example/x", actions: [] }), action: "" });
    await sw.fire("notificationclick", { notification: notification({ url: "https://malo.example/x", actions: [] }), action: "" });
    expect(sw.self.clients.openWindow.mock.calls).toEqual([[`${ORIGIN}/`], [`${ORIGIN}/`]]);
  });
});
