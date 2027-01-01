import { describe, expect, it } from "vitest";
import { focusElapsedSeconds, focusHasNaturallyEnded, focusRemainingSeconds, focusSessionLocalDate, type FocusSession } from "./focusSession";

const session: FocusSession = { id: "f", phase: "focus", taskId: null, habitId: null, mode: "pomodoro25", plannedSeconds: 1500, focusedSeconds: 0, pausedSeconds: 0, startedAt: "2026-01-01T00:00:00.000Z", endedAt: null, completedNaturally: false, pausedAt: null, userId: null, deviceId: null, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", deletedAt: null, version: 1 };

describe("focus timestamp clock", () => {
  it("derives elapsed and remaining from timestamps", () => {
    expect(focusElapsedSeconds(session, Date.parse("2026-01-01T00:10:00.000Z"))).toBe(600);
    expect(focusRemainingSeconds(session, Date.parse("2026-01-01T00:10:00.000Z"))).toBe(900);
  });
  it("works across midnight", () => {
    expect(focusElapsedSeconds(session, Date.parse("2026-01-02T00:00:01.000Z"))).toBe(86401);
  });
  it("assigns sessions to the local calendar date, not the UTC date", () => {
    const localMidnight = new Date(2026, 0, 2, 0, 15);
    expect(focusSessionLocalDate({ ...session, startedAt: localMidnight.toISOString() })).toBe("2026-01-02");
  });
  it("recognizes a timer that elapsed while the app was backgrounded", () => {
    expect(focusHasNaturallyEnded(session, Date.parse("2026-01-01T00:25:00.000Z"))).toBe(true);
    expect(focusHasNaturallyEnded({ ...session, pausedAt: "2026-01-01T00:10:00.000Z" }, Date.parse("2026-01-01T00:25:00.000Z"))).toBe(false);
    expect(focusHasNaturallyEnded({ ...session, plannedSeconds: null }, Date.parse("2026-01-01T00:25:00.000Z"))).toBe(false);
  });
});
