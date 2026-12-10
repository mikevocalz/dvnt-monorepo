/**
 * Whether the door scanner's camera session should be running.
 *
 * PLATFORM BEHAVIOR: a native stack keeps a covered screen mounted, so a
 * camera that is always active keeps capturing (and holding the torch and the
 * battery) underneath whatever was pushed on top, and after the app is sent to
 * the background until the OS suspends it. iOS reports "inactive" while a
 * system sheet or the app switcher covers the app; that also stops the camera.
 *
 * NOT here (honest scope): permission. A camera that may not run for lack of
 * permission is never rendered in the first place.
 */
export function shouldRunScannerCamera(input: {
  screenFocused: boolean;
  /** react-native AppState status: "active" | "background" | "inactive" | ... */
  appState: string;
}): boolean {
  return input.screenFocused && input.appState === "active";
}
