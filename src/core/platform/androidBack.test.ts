import { describe, expect, it } from "vitest";
import { androidBackAction } from "./androidBack";

describe("Android system back", () => {
  it("closes an overlay before navigating", () => {
    expect(androidBackAction({ hasOverlay: true, canGoBack: true, isHome: false })).toBe("close-overlay");
  });
  it("returns through the in-app route history", () => {
    expect(androidBackAction({ hasOverlay: false, canGoBack: true, isHome: true })).toBe("history");
  });
  it("falls back to Today when a section has no browser history", () => {
    expect(androidBackAction({ hasOverlay: false, canGoBack: false, isHome: false })).toBe("home");
  });
  it("exits only from Today when there is no route history", () => {
    expect(androidBackAction({ hasOverlay: false, canGoBack: false, isHome: true })).toBe("exit");
  });
});
