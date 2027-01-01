import { describe, expect, it, vi } from "vitest";
import { handleOrganizerAndroidBack } from "./androidBack";

describe("Android organizer back routing", () => {
  it("consumes Back for an open form, including when discarding is declined", () => {
    const requestClose = vi.fn(() => true);
    const goBack = vi.fn();
    handleOrganizerAndroidBack(true, requestClose, goBack);
    expect(requestClose).toHaveBeenCalledTimes(1);
    expect(goBack).not.toHaveBeenCalled();
  });

  it("preserves native history fallback without an open editor", () => {
    const goBack = vi.fn();
    handleOrganizerAndroidBack(false, () => false, goBack);
    expect(goBack).not.toHaveBeenCalled();
    handleOrganizerAndroidBack(true, () => false, goBack);
    expect(goBack).toHaveBeenCalledTimes(1);
  });
});
