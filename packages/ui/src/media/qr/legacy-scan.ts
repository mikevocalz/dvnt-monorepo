/**
 * Starting the legacy (html5-qrcode) engine, with its two error channels kept
 * apart.
 *
 * html5-qrcode reports "no code in this frame" through the same kind of
 * callback it would use for a failure, around ten times a second for as long
 * as nothing is held up to the camera. That is the normal idle state of a door
 * scanner, not an error. Forwarded, it put a permanent alert on the screen and
 * re-rendered the host ten times a second.
 *
 * Only a camera that fails to START is an error a person can act on.
 */

export interface LegacyScanEngine {
  start(
    camera: { facingMode: string },
    config: { fps: number; qrbox: { width: number; height: number } },
    onDecoded: (text: string) => void,
    onFrameWithoutCode: undefined,
  ): Promise<unknown>;
}

export interface LegacyScanHandlers {
  onDecoded: (text: string) => void;
  onStartFailed: (message: string) => void;
}

export function startLegacyScan(engine: LegacyScanEngine, handlers: LegacyScanHandlers): Promise<boolean> {
  return engine
    .start(
      { facingMode: "environment" },
      { fps: 10, qrbox: { width: 240, height: 240 } },
      handlers.onDecoded,
      // Deliberately no per-frame callback: a frame without a code is not news.
      undefined,
    )
    .then(() => true, (error: unknown) => {
      handlers.onStartFailed(error instanceof Error ? error.message : String(error));
      return false;
    });
}
