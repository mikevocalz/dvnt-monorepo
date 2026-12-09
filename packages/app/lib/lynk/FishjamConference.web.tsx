"use client";

import { FishjamProvider, useCamera, useConnection, useMicrophone, usePeers } from "@fishjam-cloud/react-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UseLynkBroadcastResult } from "./useLynkBroadcast.web";
import type { AudioOutputRouter } from "./audio-output-router";
import type { LynkState } from "./lynkState";

export type ConferenceGrant = {
  appId: string;
  roomId: string;
  peerId: string;
  token: string;
};
export type ConferenceStreams = ReadonlyMap<string, { video: MediaStream | null; audio: MediaStream | null }>;
export interface ConferenceMedia extends UseLynkBroadcastResult {
  remote: ConferenceStreams;
}
const noop = () => {};
const noopAsync = async () => {};
const reconnect = { maxAttempts: 2, initialDelay: 600, delay: 1200, addTracksOnReconnect: true };
export const pendingConference: ConferenceMedia = {
  state: "connecting", error: null, isLive: false, cameraEnabled: false, micEnabled: false,
  cameraError: null, microphoneError: null, captureError: null, cameraActive: false, microphoneActive: false,
  localStream: null, localAudioStream: null, coPublishers: [], remote: new Map(), viewerCount: 0,
  goLive: noopAsync, end: noop, retryCapture: noop, retryMedia: noop, attachCanvas: noop,
  registerLocalPresentation: () => noop, setCameraEnabled: noop, setMicEnabled: noop,
};

type Props = {
  grant: ConferenceGrant;
  authorizedPeerIds: string;
  canPublish: boolean;
  hostMuteLocked: boolean;
  cameraDeviceId?: string;
  microphoneDeviceId?: string;
  audioOutput: AudioOutputRouter;
  refreshGrant: () => void;
  onMedia: (media: ConferenceMedia) => void;
};
type CaptureResult = [MediaStreamTrack | null, unknown];
type CaptureApi = { start: (id?: string) => Promise<CaptureResult>; stop: () => void };

function useDeviceCapture(run: boolean, device: string | undefined, retry: number, api: CaptureApi, label: string) {
  const current = useRef(api);
  current.current = api;
  const lane = useRef<Promise<void>>(Promise.resolve());
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    setError(null);
    if (!run) {
      current.current.stop();
      return;
    }
    // A pending permission prompt cannot be canceled by the browser. Serialize
    // replacements and clean up any track that arrives after mute, leave or hiding.
    lane.current = lane.current.then(async () => {
      if (stale) return;
      let capture: MediaStreamTrack | null = null;
      try {
        const [track, issue] = await current.current.start(device || undefined);
        capture = track;
        if (!stale && (!track || issue)) setError(`${label} unavailable. Check browser permissions and try again.`);
      } catch {
        if (!stale) setError(`${label} unavailable. Check browser permissions and try again.`);
      } finally {
        if (stale) {
          capture?.stop();
          current.current.stop();
        }
      }
    });
    return () => { stale = true; current.current.stop(); };
  }, [run, device, retry, label]);
  return error;
}

type SdkPeer = ReturnType<typeof usePeers>["remotePeers"][number];
function useConferenceStreams(peers: SdkPeer[], allowed: string, self: string, enabled: boolean) {
  const cache = useRef(new WeakMap<MediaStreamTrack, MediaStream>());
  const stable = useRef<ConferenceStreams>(new Map());
  const [, setRevision] = useState(0);
  const allowedIds = useMemo(() => new Set(allowed.split("\n").filter(Boolean)), [allowed]);
  const asStream = (track: MediaStreamTrack | null | undefined) => {
    if (!track || track.readyState !== "live" || track.muted) return null;
    let stream = cache.current.get(track);
    if (!stream) { stream = new MediaStream([track]); cache.current.set(track, stream); }
    return stream;
  };
  const observed = new Set<MediaStreamTrack>();
  const next = new Map<string, { video: MediaStream | null; audio: MediaStream | null }>();
  for (const peer of enabled ? peers : []) {
    if (peer.id === self || !allowedIds.has(peer.id)) continue;
    const camera = peer.cameraTrack;
    const mic = peer.microphoneTrack;
    const videoTrack = camera?.track ?? camera?.stream?.getVideoTracks()[0];
    const audioTrack = mic?.track ?? mic?.stream?.getAudioTracks()[0];
    if (videoTrack) observed.add(videoTrack);
    if (audioTrack) observed.add(audioTrack);
    const video = camera?.metadata?.paused ? null : asStream(videoTrack);
    const audio = mic?.metadata?.paused ? null : asStream(audioTrack);
    if (audio || video) next.set(peer.id, { video, audio });
  }
  // The SDK creates a fresh peers array on every render. Snapshot only when
  // the actual tracks/status change, to avoid a bridge→parent render loop.
  const previous = stable.current;
  if (next.size !== previous.size || [...next].some(([id, peer]) =>
    previous.get(id)?.video !== peer.video || previous.get(id)?.audio !== peer.audio)) stable.current = next;
  const observedKey = [...observed].map((track) => track.id).sort().join("\n");
  useEffect(() => {
    const sync = () => setRevision((n) => n + 1);
    for (const track of observed) {
      for (const event of ["mute", "unmute", "ended"]) track.addEventListener(event, sync);
    }
    return () => {
      for (const track of observed) {
        for (const event of ["mute", "unmute", "ended"]) track.removeEventListener(event, sync);
      }
    };
    // The WebRTC track ids are unique within the lifetime of this connection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [observedKey]);
  return stable.current;
}

function RemoteAudio({ stream, output, reportBlocked }: {
  stream: MediaStream; output: AudioOutputRouter; reportBlocked: (element: HTMLAudioElement, blocked: boolean) => void;
}) {
  const bind = useCallback((element: HTMLAudioElement | null) => {
    if (!element) return;
    let active = true;
    element.srcObject = stream;
    element.muted = true;
    const unregister = output.register(element, (ready) => {
      if (!active) return;
      element.muted = !ready;
      if (ready) void element.play().then(
        () => { if (active) reportBlocked(element, false); },
        () => { if (active) reportBlocked(element, true); },
      );
    });
    return () => {
      active = false;
      unregister();
      reportBlocked(element, false);
      element.pause();
      if (element.srcObject === stream) element.srcObject = null;
    };
  }, [stream, output, reportBlocked]);
  return <audio ref={bind} autoPlay />;
}

function ConferenceRuntime(props: Props) {
  const { grant, canPublish, hostMuteLocked, cameraDeviceId, microphoneDeviceId, authorizedPeerIds, audioOutput, onMedia, refreshGrant } = props;
  const camera = useCamera();
  const microphone = useMicrophone();
  const connection = useConnection();
  const { localPeer, remotePeers } = usePeers();
  const sdk = useRef({ camera, microphone, connection });
  sdk.current = { camera, microphone, connection };
  const alive = useRef(false);
  const terminated = useRef(false);
  const everConnected = useRef(false);
  const setupTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [visible, setVisible] = useState(() => typeof document === "undefined" || !document.hidden);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [micEnabled, setMicEnabled] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const [cameraRetry, setCameraRetry] = useState(0);
  const [micRetry, setMicRetry] = useState(0);
  const blocked = useRef(new Set<HTMLAudioElement>());
  const [audioBlocked, setAudioBlocked] = useState(false);
  const reportBlocked = useCallback((element: HTMLAudioElement, value: boolean) => {
    if (value) blocked.current.add(element); else blocked.current.delete(element);
    if (alive.current) setAudioBlocked(blocked.current.size > 0);
  }, []);
  const stopCapture = useCallback(() => {
    sdk.current.camera.stopCamera();
    sdk.current.microphone.stopMicrophone();
  }, []);
  const close = useCallback(() => {
    clearTimeout(setupTimer.current);
    stopCapture();
    sdk.current.connection.leaveRoom();
  }, [stopCapture]);
  const end = useCallback(() => {
    if (terminated.current) return;
    terminated.current = true;
    close();
    setEnded(true);
  }, [close]);

  useEffect(() => {
    alive.current = true;
    terminated.current = false;
    everConnected.current = false;
    setEnded(false);
    setConnectionError(null);
    let current = true;
    const fail = () => {
      if (!current || terminated.current) return;
      close();
      setConnectionError("Video connection unavailable. Try reconnecting.");
    };
    const visibility = () => {
      if (document.hidden) stopCapture();
      setVisible(!document.hidden);
    };
    const hide = () => { stopCapture(); setVisible(false); };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", visibility);
    document.addEventListener("visibilitychange", visibility);
    setupTimer.current = setTimeout(fail, 12_000);
    // StrictMode's temporary cleanup must not place a second provider session.
    queueMicrotask(() => {
      if (!current || terminated.current) return;
      void Promise.resolve().then(() => {
        if (current && !terminated.current) return sdk.current.connection.joinRoom({ peerToken: grant.token });
      }).catch(fail);
    });
    return () => {
      current = false;
      alive.current = false;
      close();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", visibility);
    };
  }, [grant.token, close, stopCapture]);

  const reconnecting = connection.reconnectionStatus === "reconnecting";
  // Fishjam publishes a local endpoint with id="" when the socket opens.
  // That placeholder is not a provider-assigned identity and must not abort
  // authentication. A nonempty ID must still match the admission grant.
  const assignedPeerId = localPeer?.id || null;
  const identityMatches = assignedPeerId === grant.peerId;
  const joined = connection.peerStatus === "connected" && identityMatches;
  useEffect(() => {
    if (terminated.current) return;
    if (assignedPeerId && !identityMatches) {
      close();
      setConnectionError("The video connection did not match this room. Try reconnecting.");
    } else if (joined && !reconnecting) {
      everConnected.current = true;
      clearTimeout(setupTimer.current);
      setConnectionError(null);
    } else if (connection.reconnectionStatus === "error" || (!reconnecting && connection.peerStatus === "error")) {
      close();
      setConnectionError("Video connection unavailable. Try reconnecting.");
    }
  }, [assignedPeerId, identityMatches, joined, reconnecting, connection.reconnectionStatus, connection.peerStatus, close]);
  const canCapture = canPublish && visible && !ended && !connectionError && joined;
  const cameraError = useDeviceCapture(canCapture && cameraEnabled, cameraDeviceId, cameraRetry,
    { start: camera.startCamera, stop: camera.stopCamera }, "Camera");
  const microphoneError = useDeviceCapture(canCapture && !hostMuteLocked && micEnabled, microphoneDeviceId, micRetry,
    { start: microphone.startMicrophone, stop: microphone.stopMicrophone }, "Microphone");
  const retryCapture = useCallback(() => {
    if (cameraError) setCameraRetry((value) => value + 1);
    if (microphoneError) setMicRetry((value) => value + 1);
  }, [cameraError, microphoneError]);
  const remote = useConferenceStreams(remotePeers, authorizedPeerIds, grant.peerId, identityMatches && !ended && !connectionError);
  const state: LynkState = ended ? "ended" : connectionError ? "error" : reconnecting ? "reconnecting" :
    joined ? "live" : everConnected.current ? "reconnecting" : "connecting";
  const localStream = canCapture && camera.isCameraOn ? camera.cameraStream : null;
  const localAudioStream = canCapture && !hostMuteLocked && microphone.isMicrophoneOn ? microphone.microphoneStream : null;
  const applyCameraIntent = useCallback((enabled: boolean) => {
    if (!enabled) sdk.current.camera.stopCamera();
    setCameraEnabled(enabled);
  }, []);
  const applyMicIntent = useCallback((enabled: boolean) => {
    if (!enabled) sdk.current.microphone.stopMicrophone();
    setMicEnabled(enabled);
  }, []);
  const retryMedia = useCallback(() => {
    if (!alive.current || terminated.current) return;
    close();
    setConnectionError("Reconnecting video…");
    refreshGrant();
  }, [close, refreshGrant]);
  const media = useMemo<ConferenceMedia>(() => ({
    ...pendingConference, state, error: connectionError, isLive: state === "live", cameraEnabled, micEnabled,
    cameraError, microphoneError, localStream, localAudioStream, remote,
    captureError: cameraError ?? microphoneError, cameraActive: !!localStream, microphoneActive: !!localAudioStream,
    end, retryMedia, retryCapture, setCameraEnabled: applyCameraIntent, setMicEnabled: applyMicIntent,
  }), [state, connectionError, cameraEnabled, micEnabled, cameraError, microphoneError, localStream, localAudioStream, remote, end, retryMedia, retryCapture, applyCameraIntent, applyMicIntent]);
  useEffect(() => { onMedia(media); }, [onMedia, media]);
  return <>
    {[...remote].map(([peerId, value]) => value.audio ? <RemoteAudio key={peerId} stream={value.audio} output={audioOutput} reportBlocked={reportBlocked} /> : null)}
    {audioBlocked ? <button type="button" className="mx-auto my-1 min-h-10 shrink-0 rounded-lg bg-white/10 px-3 text-xs font-semibold text-white"
      onClick={() => {
        for (const element of blocked.current) void element.play().then(
          () => reportBlocked(element, false), () => reportBlocked(element, true),
        );
      }}>Turn on room sound</button> : null}
  </>;
}

export function FishjamConference(props: Props) {
  return <FishjamProvider fishjamId={props.grant.appId} reconnect={reconnect} persistLastDevice={false}>
    <ConferenceRuntime {...props} />
  </FishjamProvider>;
}
