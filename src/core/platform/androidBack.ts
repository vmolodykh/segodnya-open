export type AndroidBackAction = "close-overlay" | "history" | "home" | "exit";

export function androidBackAction(state: {
  hasOverlay: boolean;
  canGoBack: boolean;
  isHome: boolean;
}): AndroidBackAction {
  if (state.hasOverlay) return "close-overlay";
  if (state.canGoBack) return "history";
  if (!state.isHome) return "home";
  return "exit";
}
