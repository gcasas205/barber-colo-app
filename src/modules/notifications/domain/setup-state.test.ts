import { describe, expect, it } from "vitest";
import { pushSetupState } from "./setup-state";

type Env = Parameters<typeof pushSetupState>[0];
const android: Env = {
  hasServiceWorker: true,
  hasPushManager: true,
  isIos: false,
  standalone: false,
  permission: "default",
  subscribed: false,
  keysConfigured: true,
};
const state = (over: Partial<Env>) => pushSetupState({ ...android, ...over });

describe("pushSetupState (RF-2 a RF-8, caso 14, 15 y 18)", () => {
  it("Android con permiso sin pedir: se puede activar (RF-4)", () => {
    expect(state({})).toBe("can_activate");
  });

  it("con permiso dado pero sin suscripción en este celular, se puede activar", () => {
    expect(state({ permission: "granted" })).toBe("can_activate");
  });

  it("con permiso y suscripción: activos (RF-6)", () => {
    expect(state({ permission: "granted", subscribed: true })).toBe("active");
  });

  it("una suscripción sin permiso (lo sacó en los ajustes) no cuenta como activa", () => {
    expect(state({ permission: "default", subscribed: true })).toBe("can_activate");
    expect(state({ permission: "denied", subscribed: true })).toBe("denied");
  });

  it("permiso bloqueado (RF-7, caso 15)", () => {
    expect(state({ permission: "denied" })).toBe("denied");
  });

  it("iPhone en Safari sin instalar: instrucciones de instalación (RF-2, caso 14)", () => {
    expect(state({ isIos: true, hasPushManager: false })).toBe("install_ios");
    expect(state({ isIos: true, hasPushManager: true })).toBe("install_ios");
  });

  it("iPhone instalada: como cualquiera, sin instrucciones (RF-3)", () => {
    expect(state({ isIos: true, standalone: true })).toBe("can_activate");
    expect(state({ isIos: true, standalone: true, permission: "granted", subscribed: true })).toBe("active");
    expect(state({ isIos: true, standalone: true, hasPushManager: false })).toBe("unsupported");
  });

  it("sin service worker o sin push: no soportado (RF-8)", () => {
    expect(state({ hasServiceWorker: false })).toBe("unsupported");
    expect(state({ hasPushManager: false })).toBe("unsupported");
    expect(state({ hasPushManager: false, permission: "denied" })).toBe("unsupported");
  });

  it("instalada en Android no cambia nada", () => {
    expect(state({ standalone: true })).toBe("can_activate");
  });

  it("sin claves de push: apagado, en cualquier celular (caso 18)", () => {
    expect(state({ keysConfigured: false })).toBe("off");
    expect(state({ keysConfigured: false, isIos: true })).toBe("off");
    expect(state({ keysConfigured: false, permission: "granted", subscribed: true })).toBe("off");
    expect(state({ keysConfigured: false, hasPushManager: false })).toBe("off");
  });
});
