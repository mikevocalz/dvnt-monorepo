/**
 * PLATFORM BEHAVIOR: Web-only, local video preview. A pending browser capture
 * request cannot be aborted, so every obsolete result has all tracks stopped.
 * The camera is held only while the tab is visible: a hidden tab releases the
 * stream (the device light goes off) and a visible one asks for it again, if
 * the member still has the camera turned on.
 * NOT in this hook: microphone testing, room admission, publishing, native
 * capture, or guarantees about real browser permission/device behavior.
 * STOP-THE-LINE CHECKS: useCameraPreview.web.test.ts runs this hook against
 * synthetic media for the hidden/visible lifecycle; scripts/test-lynk-prejoin-dom.cjs
 * renders the production pre-join screen for StrictMode, toggle/Join/unmount
 * races, interrupted tracks and retries. Keep stop before accepted admission;
 * never acquire a device for audio-only rooms. Physical-device QA remains
 * required before release.
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { createCameraPreviewStore, type CameraPreviewState } from "../stores/camera-preview-store";

function subscribeTabVisibility(notify: () => void): () => void {
  document.addEventListener("visibilitychange", notify);
  return () => document.removeEventListener("visibilitychange", notify);
}
const tabIsVisible = (): boolean => document.visibilityState !== "hidden";
const assumeVisible = (): boolean => true;

export type PreviewState = "off" | "requesting" | "ready" | "error";

export function cameraPreviewMessage(error: unknown): string {
  const name = error && typeof error === "object" && "name" in error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Camera access is blocked. Allow it in your browser's site settings, then retry.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") {
    return "That camera is unavailable. Connect it or choose another camera, then retry.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Your camera may be in use by another app. Close it there, then retry.";
  }
  return "Your camera couldn't start. Check your camera and browser permissions, then retry.";
}

/** Own exactly one preview request/stream, including requests that resolve after
 * Join, Back, a toggle, or StrictMode cleanup. Nothing here publishes media. */
export function useCameraPreview(enabled: boolean, deviceId = "") {
  const storeRef = useRef<StoreApi<CameraPreviewState> | null>(null);
  if (storeRef.current === null) storeRef.current = createCameraPreviewStore(enabled);
  const store = storeRef.current;
  const preview = useStore(store, (s) => s.preview);
  const revision = useStore(store, (s) => s.revision);
  const { setPreview, bumpRevision } = store.getState();
  const visible = useSyncExternalStore(subscribeTabVisibility, tabIsVisible, assumeVisible);
  const ownedDeviceRef = useRef<string | null>(null);
  const cancelRef = useRef<() => void>(() => {});
  const readyRef = useRef<() => boolean>(() => false);
  const isReady = useCallback(() => ownedDeviceRef.current === deviceId && readyRef.current(), [deviceId]);
  const stop = useCallback(() => {
    cancelRef.current();
    setPreview({ state: "off", stream: null, message: null });
  }, [setPreview]);
  const retry = useCallback(() => {
    cancelRef.current();
    bumpRevision();
  }, [bumpRevision]);

  useEffect(() => {
    let cancelled = false;
    let owned: MediaStream | null = null;
    let removeTrackListeners = () => {};
    const cancel = () => {
      cancelled = true;
      removeTrackListeners();
      owned?.getTracks().forEach(track => track.stop());
      owned = null;
      ownedDeviceRef.current = null;
    };
    cancelRef.current = cancel;
    readyRef.current = () => {
      const track = owned?.getVideoTracks()[0];
      return !cancelled && !!track && track.readyState === "live" && !track.muted;
    };
    if (!visible && enabled) {
      setPreview({ state: "requesting", stream: null, message: null });
      return cancel;
    }
    if (!enabled) {
      setPreview({ state: "off", stream: null, message: null });
      return cancel;
    }
    setPreview({ state: "requesting", stream: null, message: null });
    // Let a discarded mount or superseded effect clean up before asking
    // the browser to open a device (including StrictMode effect replay).
    void Promise.resolve().then(async () => {
      if (cancelled) return;
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("Capture unavailable");
        const stream = await navigator.mediaDevices.getUserMedia({ video: deviceId ? { deviceId: { exact: deviceId } } : true, audio: false });
        if (cancelled) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        owned = stream;
        ownedDeviceRef.current = deviceId;
        const track = stream.getVideoTracks()[0];
        const update = () => {
          if (cancelled) return;
          const usable = track?.readyState === "live" && !track.muted;
          setPreview(usable
            ? { state: "ready", stream, message: null }
            : { state: "error", stream: null, message: "Your camera stopped sending video. Check your device, then retry." });
        };
        track?.addEventListener("ended", update);
        track?.addEventListener("mute", update);
        track?.addEventListener("unmute", update);
        removeTrackListeners = () => {
          track?.removeEventListener("ended", update);
          track?.removeEventListener("mute", update);
          track?.removeEventListener("unmute", update);
        };
        update();
      } catch (error) {
        if (!cancelled) setPreview({ state: "error", stream: null, message: cameraPreviewMessage(error) });
      }
    });
    return cancel;
  }, [enabled, deviceId, revision, setPreview, visible]);

  return { ...preview, state: preview.state === "ready" && ownedDeviceRef.current !== deviceId ? "requesting" as const : preview.state, stop, retry, isReady };
}
