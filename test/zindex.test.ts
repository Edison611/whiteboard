import { describe, expect, it } from "vitest";
import { generateKeyBetween, generateNKeysBetween, isValidOrderKey } from "../src/model/zindex.js";

describe("fractional z-index", () => {
  it("starts at a0 and appends in order", () => {
    expect(generateKeyBetween(null, null)).toBe("a0");
    let k = "a0";
    for (let i = 0; i < 1000; i++) {
      const next = generateKeyBetween(k, null);
      expect(next > k).toBe(true);
      k = next;
    }
    // Integer-part growth keeps appended keys short.
    expect(k.length).toBeLessThanOrEqual(4);
  });

  it("inserts between two keys", () => {
    const a = "a0";
    const b = "a1";
    const m = generateKeyBetween(a, b);
    expect(m > a && m < b).toBe(true);
    const m2 = generateKeyBetween(a, m);
    expect(m2 > a && m2 < m).toBe(true);
    const m3 = generateKeyBetween(m, b);
    expect(m3 > m && m3 < b).toBe(true);
  });

  it("handles repeated inserts at the front", () => {
    let first = "a0";
    const keys = [first];
    for (let i = 0; i < 500; i++) {
      const k = generateKeyBetween(null, first);
      expect(k < first).toBe(true);
      expect(isValidOrderKey(k)).toBe(true);
      keys.unshift(k);
      first = k;
    }
    const sorted = [...keys].sort();
    expect(sorted).toEqual(keys);
    expect(first.length).toBeLessThanOrEqual(4);
  });

  it("repeated inserts between neighbours stay ordered", () => {
    let lo = "a0";
    const hi = "a1";
    for (let i = 0; i < 100; i++) {
      const k = generateKeyBetween(lo, hi);
      expect(k > lo && k < hi).toBe(true);
      lo = k;
    }
  });

  it("generates n ordered keys", () => {
    const keys = generateNKeysBetween("a5", null, 10);
    expect(keys).toHaveLength(10);
    expect([...keys].sort()).toEqual(keys);
    expect(keys[0] > "a5").toBe(true);
  });

  it("rejects invalid keys", () => {
    for (const k of ["", "a", "a00", "!", "zz", 3, null, "a0" + "x".repeat(200)]) {
      expect(isValidOrderKey(k)).toBe(false);
    }
    expect(() => generateKeyBetween("a1", "a0")).toThrow();
  });
});
