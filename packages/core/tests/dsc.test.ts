import { describe, expect, test } from "bun:test";
import { dscStatus } from "../src/dsc";

describe("DSC certificate expiry (T17)", () => {
  const now = new Date("2026-12-14T00:00:00Z");
  test("expired, within 30 days, or fine", () => {
    expect(dscStatus("2026-12-13T00:00:00Z", now).state).toBe("expired");
    expect(dscStatus("2026-12-24T00:00:00Z", now)).toEqual({
      state: "soon",
      days: 10,
    });
    expect(dscStatus("2027-12-14T00:00:00Z", now).state).toBe("ok");
  });
});
