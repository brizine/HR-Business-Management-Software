import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { pinCheckHash, sha256Hex } from "../src/sha256";

const node = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

describe("sha256Hex (the phone app's offline PIN check)", () => {
  it("matches Node's SHA-256 for empty, short, block-edge, long and non-ASCII text", () => {
    for (const s of ["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(64), "x".repeat(1000), "café ✓ 🚚", "2580"]) {
      expect(sha256Hex(s)).toBe(node(s));
    }
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("hashes a PIN with its salt many times over: same input same answer, any change a different one", () => {
    const a = pinCheckHash("salt1", "2580", 50);
    expect(a).toBe(pinCheckHash("salt1", "2580", 50));
    expect(a).not.toBe(pinCheckHash("salt2", "2580", 50));
    expect(a).not.toBe(pinCheckHash("salt1", "2581", 50));
    expect(a).not.toContain("2580");
  });
});
