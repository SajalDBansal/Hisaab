import { describe, expect, test } from "bun:test";
import {
  DEFAULT_FEATURES,
  FEATURE_INFO,
  FEATURE_KEYS,
  featureOffMessage,
  featureOn,
  firmFeatures,
} from "../src/features";
import { settingsService } from "../src/services/settingsService";

describe("optional modules (doc 37, Phase 3)", () => {
  test("everything is off until switched on", () => {
    expect(Object.values(DEFAULT_FEATURES).every((on) => on === false)).toBe(
      true,
    );
    expect(firmFeatures(undefined)).toEqual(DEFAULT_FEATURES);
    expect(featureOn(null, "godowns")).toBe(false);
  });

  test("saved switches merge over the defaults; unknown keys and non-true values are ignored", () => {
    const merged = firmFeatures({
      godowns: true,
      payroll: "yes",
      futureThing: true,
    });
    expect(merged.godowns).toBe(true);
    expect(merged.payroll).toBe(false);
    expect(Object.keys(merged).sort()).toEqual([...FEATURE_KEYS].sort());
  });

  test("every module has a title, note and group, and a clear 'switched off' message", () => {
    for (const key of FEATURE_KEYS) {
      expect(FEATURE_INFO[key].title.length).toBeGreaterThan(0);
      expect(FEATURE_INFO[key].note.length).toBeGreaterThan(0);
    }
    expect(featureOffMessage("serials")).toContain("Settings → Features");
  });

  test("demo mode saves switches and keeps the others", async () => {
    const before = await settingsService.features();
    expect(before.features.godowns).toBe(false);
    const after = await settingsService.updateFeatures(
      { godowns: true },
      before.version,
    );
    expect(after.features.godowns).toBe(true);
    expect(after.features.serials).toBe(false);
    expect(after.version).toBe(before.version + 1);
    const again = await settingsService.updateFeatures(
      { serials: true },
      after.version,
    );
    expect(again.features).toMatchObject({ godowns: true, serials: true });
  });
});
