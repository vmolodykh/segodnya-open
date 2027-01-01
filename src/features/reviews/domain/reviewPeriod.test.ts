import { describe, expect, it } from "vitest";
import { dateIsInReviewPeriod, reviewPeriod } from "./reviewPeriod";

describe("review period boundaries", () => {
  it("uses Monday through Sunday across a year boundary", () => {
    const range = reviewPeriod("weekly", "2026-01-04");
    expect(range).toMatchObject({ key: "2025-12-29", from: "2025-12-29", through: "2026-01-04" });
    expect(dateIsInReviewPeriod("2026-01-04", range)).toBe(true);
    expect(dateIsInReviewPeriod("2026-01-05", range)).toBe(false);
  });
  it("includes the last day of a leap-year month", () => {
    expect(reviewPeriod("monthly", "2024-02-12")).toMatchObject({ key: "2024-02", from: "2024-02-01", through: "2024-02-29" });
  });
  it("keeps a Monday-to-Sunday review range correct across spring DST", () => {
    expect(reviewPeriod("weekly", "2026-03-08")).toMatchObject({ key: "2026-03-02", from: "2026-03-02", through: "2026-03-08" });
  });
});
