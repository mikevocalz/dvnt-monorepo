/**
 * The app's Sneaky Lynk conference on Fishjam WebRTC
 * (`@fishjam-cloud/react-native-client` 0.29.0). Must run inside the
 * FishjamProvider from `LynkConferenceProvider.native.tsx`.
 *
 * The web room does the same job in `FishjamConference.web.tsx`. Two rules are
 * shared with it: a remote peer is shown only when the room roster lists it
 * as an active publisher (`rtc_peer_id`), and the peer the provider assigns to
 * us must be the one `video_join_room` granted.
 *
 * Publishing uses the SDK's device managers (react-client 0.29
 * `useTrackManager`): `toggleCamera`/`toggleMicrophone` start a device and
 * publish it while connected, or stop it and mark the track paused; a device
 * that is already on when the room is joined is published at that point. The
 * provider publishes the camera with three simulcast layers and the
 * microphone as one stream (`LynkConferenceProvider`).
 */

import { useCallback, useEffect, useMemo, useRef } from "react";
import { create } from "zustand";
import {
  useCamera,
  useConnection,
  useMicrophone,
  usePeers,
  useVAD,
  Variant,
  type MediaStream,
  type PeerId,
} from "@fishjam-cloud/react-native-client";
import type { LynkState } from "./lynkState";
import type { LynkConferenceGrant } from "./conference-grant";
import { snapshotConferenceMedia, type ConferenceMedia } from "./conference-media";

export type { LynkConferenceGrant };

export interface UseLynkConferenceResult {
  state: LynkState;
  error: string | null;
  isLive: boolean;
  cameraEnabled: boolean;
  micEnabled: boolean;
  cameraError: string | null;
  microphoneError: string | null;
  captureError: string | null;
  retryCapture: () => void;
  setCameraEnabled: (on: boolean) => void;
  setMicEnabled: (on: boolean) => void;
  /** Leave the conference and release both devices. */
  end: () => void;
  /** Own camera, for the self tile. */
  localStream: MediaStream | null;
  isFrontCamera: boolean;
  /** Switch between the front and back camera. */
  flip: () => Promise<void>;
  /** Remote media by Fishjam peer id, roster-authorized peers only. */
  remote: ConferenceMedia<MediaStream>;
}

interface ConferenceIntent {
  camera: boolean;
  microphone: boolean;
  cameraError: string | null;
  microphoneError: string | null;
  connectionError: string | null;
  ended: boolean;
  /** Bumped when a device toggle settles, so reconciliation looks again. */
  settled: number;
  /**
   * Simulcast layer wanted per remote Fishjam peer id, from the stage's
   * decode list (room-layout.ts). Null until the stage first lays out, so
   * nothing is downgraded before then. Peers missing from a non-null map
   * are not drawn and get the low layer.
   */
  videoLayers: Readonly<Record<string, "low" | "medium" | "high">> | null;
}

const initialIntent: ConferenceIntent = {
  camera: false, microphone: false, cameraError: null, microphoneError: null,
  connectionError: null, ended: false, settled: 0, videoLayers: null,
};

const VARIANT_FOR = {
  low: Variant.VARIANT_LOW,
  medium: Variant.VARIANT_MEDIUM,
  high: Variant.VARIANT_HIGH,
} as const;

/** One conference per app process: the provider owns a single peer. */
export const useLynkConferenceStore = create<ConferenceIntent & {
  patch: (next: Partial<ConferenceIntent>) => void;
  reset: () => void;
}>((set) => ({
  ...initialIntent,
  patch: (next) => set(next),
  reset: () => set(initialIntent),
}));

const CONNECTION_COPY = "Video connection unavailable. Try reconnecting.";
const isFrontLabel = (label: string | undefined) => !/back|rear|environment/i.test(label ?? "");

export function useLynkConference({
  grant,
  canPublish,
  authorizedPeerIds,
}: {
  /** Null until video_join_room admits us to a fishjam-webrtc room. */
  grant: LynkConferenceGrant | null;
  canPublish: boolean;
  /** Roster `rtcPeerId`s of active publishers other than us, newline-joined. */
  authorizedPeerIds: string;
}): UseLynkConferenceResult {
  const connection = useConnection();
  const { localPeer, remotePeers } = usePeers();
  const camera = useCamera();
  const microphone = useMicrophone();
  const intent = useLynkConferenceStore();
  const patch = useLynkConferenceStore.getState().patch;

  // SDK callbacks change identity on every provider render.
  const sdk = useRef({ connection, camera, microphone });
  sdk.current = { connection, camera, microphone };
  const busy = useRef({ camera: false, microphone: false });

  const grantToken = grant?.token ?? null;
  const grantPeerId = grant?.peerId ?? "";

  useEffect(() => {
    if (!grantToken) return;
    useLynkConferenceStore.getState().patch({ ended: false, connectionError: null });
    let current = true;
    // A StrictMode remount runs cleanup before this microtask, so it never
    // places a second session on the provider.
    queueMicrotask(() => {
      if (!current) return;
      Promise.resolve(sdk.current.connection.joinRoom({ peerToken: grantToken })).catch(() => {
        if (current) useLynkConferenceStore.getState().patch({ connectionError: CONNECTION_COPY });
      });
    });
    return () => {
      current = false;
      sdk.current.connection.leaveRoom();
    };
  }, [grantToken]);

  const assignedPeerId = localPeer?.id || null;
  const identityMatches = !!grant && assignedPeerId === grantPeerId;
  const joined = connection.peerStatus === "connected" && identityMatches;
  const reconnecting = connection.reconnectionStatus === "reconnecting";

  useEffect(() => {
    if (!grant || intent.ended) return;
    if (assignedPeerId && !identityMatches) {
      // Fishjam briefly reports id "" while the socket opens; a different
      // nonempty id means this provider session is not the granted peer.
      sdk.current.connection.leaveRoom();
      patch({ connectionError: "The video connection did not match this room. Try reconnecting." });
    } else if (connection.reconnectionStatus === "error" || (!reconnecting && connection.peerStatus === "error")) {
      patch({ connectionError: CONNECTION_COPY });
    } else if (joined && intent.connectionError) {
      patch({ connectionError: null });
    }
  }, [grant, intent.ended, intent.connectionError, assignedPeerId, identityMatches, joined, reconnecting,
    connection.reconnectionStatus, connection.peerStatus, patch]);

  const live = !!grant && canPublish && !intent.ended && !intent.connectionError;
  const wantCamera = live && intent.camera && !intent.cameraError;
  const wantMicrophone = live && intent.microphone && !intent.microphoneError;

  // toggleCamera/toggleMicrophone flip a device, so act only on a mismatch and
  // never while a toggle is in flight. `settled` re-runs this after each one.
  useEffect(() => {
    if (busy.current.camera || wantCamera === camera.isCameraOn) return;
    busy.current.camera = true;
    void sdk.current.camera.toggleCamera().then((error) => {
      if (error && wantCamera) patch({ camera: false, cameraError: "Camera unavailable. Check camera access and try again." });
    }, () => {
      patch({ camera: false, cameraError: "Camera unavailable. Check camera access and try again." });
    }).finally(() => {
      busy.current.camera = false;
      patch({ settled: useLynkConferenceStore.getState().settled + 1 });
    });
  }, [wantCamera, camera.isCameraOn, intent.settled, patch]);

  useEffect(() => {
    if (busy.current.microphone || wantMicrophone === microphone.isMicrophoneOn) return;
    busy.current.microphone = true;
    void sdk.current.microphone.toggleMicrophone().then((error) => {
      if (error && wantMicrophone) patch({ microphone: false, microphoneError: "Microphone unavailable. Check microphone access and try again." });
    }, () => {
      patch({ microphone: false, microphoneError: "Microphone unavailable. Check microphone access and try again." });
    }).finally(() => {
      busy.current.microphone = false;
      patch({ settled: useLynkConferenceStore.getState().settled + 1 });
    });
  }, [wantMicrophone, microphone.isMicrophoneOn, intent.settled, patch]);

  const end = useCallback(() => {
    patch({ ended: true, camera: false, microphone: false });
    sdk.current.connection.leaveRoom();
    sdk.current.camera.stopCamera();
    sdk.current.microphone.stopMicrophone();
  }, [patch]);

  // Release devices when the room unmounts, then clear intent for the next room.
  useEffect(() => () => {
    sdk.current.camera.stopCamera();
    sdk.current.microphone.stopMicrophone();
    useLynkConferenceStore.getState().reset();
  }, []);

  const setCameraEnabled = useCallback((on: boolean) => patch({ camera: on, ...(on ? {} : { cameraError: null }) }), [patch]);
  const setMicEnabled = useCallback((on: boolean) => patch({ microphone: on, ...(on ? {} : { microphoneError: null }) }), [patch]);
  const retryCapture = useCallback(() => {
    const { cameraError, microphoneError } = useLynkConferenceStore.getState();
    patch({
      ...(cameraError ? { camera: true, cameraError: null } : {}),
      ...(microphoneError ? { microphone: true, microphoneError: null } : {}),
    });
  }, [patch]);

  const isFrontCamera = isFrontLabel(camera.currentCamera?.label);
  const flip = useCallback(async () => {
    const { cameraDevices, currentCamera, selectCamera } = sdk.current.camera;
    const wantFront = !isFrontLabel(currentCamera?.label);
    const target = cameraDevices.find((device) => isFrontLabel(device.label) === wantFront);
    if (!target) throw new Error("No other camera on this device");
    const error = await selectCamera(target.deviceId);
    if (error) throw new Error("Couldn't switch camera");
  }, []);

  const authorizedList = useMemo(() => authorizedPeerIds.split("\n").filter(Boolean) as PeerId[], [authorizedPeerIds]);
  const authorized = useMemo(() => new Set<string>(authorizedList), [authorizedList]);
  // Remote voice activity comes from the server's vadNotification
  // (react-client useVAD.d.ts); the record changes only when someone starts
  // or stops talking.
  const vad = useVAD({ peerIds: authorizedList }) as Record<PeerId, boolean> | null | undefined;
  const speaking = useMemo(
    () => new Set<string>(Object.entries(vad ?? {}).flatMap(([peerId, on]) => (on ? [peerId] : []))),
    [vad],
  );
  const remoteRef = useRef<ConferenceMedia<MediaStream>>(new Map());
  remoteRef.current = snapshotConferenceMedia(
    identityMatches && !intent.ended && !intent.connectionError ? remotePeers : [],
    authorized, grantPeerId, remoteRef.current, speaking,
  );

  // Decode budget (07-handoff section 12): ask Fishjam for the layer each
  // drawn tile needs and the low layer for every camera the stage does not
  // draw. The client SDK has no per-track unsubscribe; RemoteTrack
  // .setReceivedQuality is the receive control it exposes.
  const requestedRef = useRef(new Map<string, string>());
  useEffect(() => {
    const layers = intent.videoLayers;
    if (!layers) return;
    for (const peer of remotePeers) {
      const track = peer.cameraTrack;
      if (!track || !authorized.has(peer.id)) continue;
      const layer = layers[peer.id] ?? "low";
      const key = `${track.trackId}:${layer}`;
      if (requestedRef.current.get(peer.id) === key) continue;
      requestedRef.current.set(peer.id, key);
      track.setReceivedQuality?.(VARIANT_FOR[layer]);
    }
  }, [intent.videoLayers, remotePeers, authorized]);

  const state: LynkState = !grant ? "idle" : intent.ended ? "ended" : intent.connectionError ? "error"
    : reconnecting ? "reconnecting" : joined ? "live" : "connecting";
  const captureError = intent.cameraError ?? intent.microphoneError;

  return {
    state,
    error: intent.connectionError,
    isLive: state === "live",
    cameraEnabled: intent.camera,
    micEnabled: intent.microphone,
    cameraError: intent.cameraError,
    microphoneError: intent.microphoneError,
    captureError,
    retryCapture,
    setCameraEnabled,
    setMicEnabled,
    end,
    localStream: wantCamera ? camera.cameraStream : null,
    isFrontCamera,
    flip,
    remote: remoteRef.current,
  };
}
