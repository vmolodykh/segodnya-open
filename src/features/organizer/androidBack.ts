import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";

export function handleOrganizerAndroidBack(
  canGoBack: boolean,
  requestClose: () => boolean,
  goBack: () => void,
): void {
  if (requestClose()) return;
  if (canGoBack) goBack();
}

/** True consumes Back even when the user declines to discard the draft. */
export function installOrganizerAndroidBack(requestClose: () => boolean): () => void {
  if (Capacitor.getPlatform() !== "android" || !Capacitor.isNativePlatform()) return () => {};
  let active = true;
  const listener = App.addListener("backButton", ({ canGoBack }) => {
    if (active) handleOrganizerAndroidBack(canGoBack, requestClose, () => window.history.back());
  });
  void listener.catch(() => undefined);
  return () => {
    active = false;
    void listener.then((handle) => handle.remove()).catch(() => undefined);
  };
}
