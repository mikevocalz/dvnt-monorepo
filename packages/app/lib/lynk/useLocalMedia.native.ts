/**
 * Local camera and microphone without a conference: the prejoin preview and
 * the solo practice space. Uses the Fishjam SDK's device hooks inside
 * `LynkConferenceProvider`; with no peer token the provider never connects, so
 * nothing is published (react-client `useTrackManager`: a started device is
 * published only when connected or on `joined`).
 */

import { useCallback, useEffect, useRef } from "react";
import { useCamera, useMicrophone, type MediaStream } from "@fishjam-cloud/react-native-client";

const isFrontLabel = (label: string | undefined) => !/back|rear|environment/i.test(label ?? "");

export function useLocalCameraPreview(enabled: boolean): {
  stream: MediaStream | null;
  isFront: boolean;
  flip: () => Promise<void>;
} {
  const camera = useCamera();
  const sdk = useRef(camera);
  sdk.current = camera;
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void sdk.current.startCamera().then(() => {
      // Released while starting: the cleanup below ran first.
      if (!active) sdk.current.stopCamera();
    }, () => {});
    return () => {
      active = false;
      sdk.current.stopCamera();
    };
  }, [enabled]);
  const flip = useCallback(async () => {
    const { cameraDevices, currentCamera, selectCamera } = sdk.current;
    const wantFront = !isFrontLabel(currentCamera?.label);
    const target = cameraDevices.find((device) => isFrontLabel(device.label) === wantFront);
    if (!target) throw new Error("No other camera on this device");
    const error = await selectCamera(target.deviceId);
    if (error) throw new Error("Couldn't switch camera");
  }, []);
  return {
    stream: enabled ? camera.cameraStream : null,
    isFront: isFrontLabel(camera.currentCamera?.label),
    flip,
  };
}

export function useLocalMicrophone(enabled: boolean): { isOn: boolean } {
  const microphone = useMicrophone();
  const sdk = useRef(microphone);
  sdk.current = microphone;
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void sdk.current.startMicrophone().then(() => {
      if (!active) sdk.current.stopMicrophone();
    }, () => {});
    return () => {
      active = false;
      sdk.current.stopMicrophone();
    };
  }, [enabled]);
  return { isOn: enabled && microphone.isMicrophoneOn };
}
