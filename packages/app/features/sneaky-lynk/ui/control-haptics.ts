/**
 * One haptic per control press. ControlButton fires it; the press handlers it
 * wraps must not add their own, or a single tap buzzes twice.
 *
 * The Haptics module is passed in so this stays importable under node --test.
 */
export type ControlHaptic = "light" | "warning" | "none";

export interface ControlHapticsApi {
  impactAsync(style: unknown): Promise<unknown>;
  notificationAsync(type: unknown): Promise<unknown>;
  ImpactFeedbackStyle: { Light: unknown };
  NotificationFeedbackType: { Warning: unknown };
}

export function fireControlHaptic(kind: ControlHaptic, haptics: ControlHapticsApi): void {
  const pending =
    kind === "light"
      ? haptics.impactAsync(haptics.ImpactFeedbackStyle.Light)
      : kind === "warning"
        ? haptics.notificationAsync(haptics.NotificationFeedbackType.Warning)
        : null;
  // Haptics are a courtesy; a device without them must not surface an error.
  void pending?.catch(() => {});
}
