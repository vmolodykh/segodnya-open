import { describe, expect, it } from "vitest";
import { readAlertPolicy } from "./alertPolicy";

describe("reminder alert policy", () => {
  it("preserves one-shot delivery for existing records", () => {
    expect(readAlertPolicy(undefined).mode).toBe("normal");
  });

  it("applies the default timings to an opted-in policy", () => {
    expect(readAlertPolicy({ mode: "persistent" })).toMatchObject({
      mode: "persistent",
      repeatMinutes: 15,
      snoozeMinutes: 10,
    });
  });

  it("disables repetition when stored timings are invalid", () => {
    expect(readAlertPolicy({ mode: "alarm", repeatMinutes: 1 }).mode).toBe("normal");
  });
});
