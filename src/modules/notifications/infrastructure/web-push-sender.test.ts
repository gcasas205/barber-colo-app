import webpush from "web-push";
import { describe, expect, it, vi } from "vitest";
import { createWebPushSender } from "./web-push-sender";

// Spec 006, T4: adaptador de `web-push` (VAPID y cifrado RFC 8291).
const keys = { publicKey: "B".repeat(87), privateKey: "p".repeat(43), subject: "mailto:colo@example.com" };
const sub = { userId: "u", endpoint: "https://push.example.com/1", p256dh: "clave", authSecret: "secreto" };

describe("createWebPushSender", () => {
  it("manda con VAPID, aes128gcm, TTL, urgencia y un tiempo máximo; devuelve el código HTTP", async () => {
    const send = vi.fn().mockResolvedValue({ statusCode: 201, body: "", headers: {} });
    const sender = createWebPushSender(keys, send);
    expect(await sender.send(sub, '{"id":"1"}', { ttl: 60, urgency: "high", topic: "t1" })).toBe(201);
    expect(send).toHaveBeenCalledWith({ endpoint: sub.endpoint, keys: { p256dh: "clave", auth: "secreto" } }, '{"id":"1"}', {
      vapidDetails: keys,
      TTL: 60,
      urgency: "high",
      topic: "t1",
      contentEncoding: "aes128gcm",
      timeout: 5000,
    });
  });

  it("un rechazo del servicio de push devuelve su código; cualquier otro error, 'network'", async () => {
    const gone = Object.assign(new Error("Received unexpected response code"), { statusCode: 410 });
    expect(await createWebPushSender(keys, vi.fn().mockRejectedValue(gone)).send(sub, "{}", { ttl: 1, urgency: "normal" })).toBe(410);
    expect(await createWebPushSender(keys, vi.fn().mockRejectedValue(new Error("ECONNRESET"))).send(sub, "{}", { ttl: 1, urgency: "normal" })).toBe("network");
    expect(await createWebPushSender(keys, vi.fn().mockRejectedValue("raro")).send(sub, "{}", { ttl: 1, urgency: "normal" })).toBe("network");
  });

  it("sin topic no lo manda", async () => {
    const send = vi.fn().mockResolvedValue({ statusCode: 201 });
    await createWebPushSender(keys, send).send(sub, "{}", { ttl: 1, urgency: "normal" });
    expect(send.mock.calls[0]?.[2]).not.toHaveProperty("topic");
  });

  it("con la librería real, una clave de navegador inválida no sale a la red: 'network'", async () => {
    const real = createWebPushSender({ ...webpush.generateVAPIDKeys(), subject: keys.subject });
    expect(await real.send(sub, "{}", { ttl: 1, urgency: "normal" })).toBe("network");
  });
});
