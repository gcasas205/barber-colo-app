import { describe, expect, it } from "vitest";
import { keyBytes } from "./push-client";

describe("keyBytes", () => {
  it("pasa base64url (sin relleno) a bytes", () => {
    expect([...keyBytes("AQID_-8")]).toEqual([1, 2, 3, 255, 239]);
  });
});
