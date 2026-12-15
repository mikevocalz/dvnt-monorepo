"use client";

// The web-only package name pins the patched React SDK and its own client.
// The native SDK has a different version and may occupy the workspace root.
import { FishjamClient, FishjamProvider, useConnection, usePeers, useVAD, Variant, type PeerId } from "@dvnt/fishjam-web-sdk";
import { decodeQualityPlan, variantForPeer } from "../../features/sneaky-lynk/ui/web/stage-wiring";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { createStore, useStore } from "zustand";
import { createCaptureStore, createConferenceRuntimeStore } from "./fishjam-conference-store";
import type { AudioOutputRouter } from "./audio-output-router";
import type { LynkState } from "./lynkState";
import { configuredLynkRtcIngress, lynkConnectBase } from "./rtc-ingress";

export type ConferenceGrant = {
  appId: string;
  roomId: string;
  peerId: string;
  token: string;
};
export type ConferenceStreams = ReadonlyMap<string, { video: MediaStream | null; audio: MediaStream | null }>;
export interface ConferenceMedia {
  state: LynkState;
  error: string | null;
  isLive: boolean;
  cameraEnabled: boolean;
  micEnabled: boolean;
  /** Recoverable local capture failures; never a reason to tear down reception. */
  cameraError: string | null;
  microphoneError: string | null;
  captureError: string | null;
  /** Usable capture, separate from the user's camera intent. */
  cameraActive: boolean;
  /** Usable microphone track, not merely an unmuted intent. */
  microphoneActive: boolean;
  /** Local camera preview for the user's own tile. */
  localStream: MediaStream | null;
  localAudioStream: MediaStream | null;
  /** Hands the local preview to capture. The conference needs none, so this returns a no-op unregister. */
  registerLocalPresentation: (track: MediaStreamTrack, preview: HTMLVideoElement) => () => void;
  goLive: () => Promise<void>;
  end: () => void;
  /** Explicit retry of failed devices only, preserving current media intent. */
  retryCapture: () => void;
  retryMedia: () => void;
  setCameraEnabled: (on: boolean) => void;
  setMicEnabled: (on: boolean) => void;
  remote: ConferenceStreams;
  /** Immediately stop microphone capture for a moderator lock, retaining
   * the participant's own mic choice. Only lifting the lock can resume it. */
  pauseMicForHost: () => void;
  /** Remote Fishjam peer ids with voice activity now (server VAD), sorted. */
  speakingPeerIds?: readonly string[];
}
const noop = () => {};
const noopAsync = async () => {};
const reconnect = { maxAttempts: 2, initialDelay: 600, delay: 1200, addTracksOnReconnect: false };
export const pendingConference: ConferenceMedia = {
  state: "connecting", error: null, isLive: false, cameraEnabled: false, micEnabled: false,
  cameraError: null, microphoneError: null, captureError: null, cameraActive: false, microphoneActive: false,
  localStream: null, localAudioStream: null, remote: new Map(),
  goLive: noopAsync, end: noop, retryCapture: noop, retryMedia: noop,
  registerLocalPresentation: () => noop, setCameraEnabled: noop, setMicEnabled: noop, pauseMicForHost: noop,
};

type Props = {
  grant: ConferenceGrant;
  authorizedPeerIds: string;
  canPublish: boolean;
  audioOnly?: boolean;
  hostMuteLocked: boolean;
  cameraDeviceId?: string;
  microphoneDeviceId?: string;
  audioOutput: AudioOutputRouter;
  refreshGrant: () => void | Promise<unknown>;
  onMedia: (media: ConferenceMedia) => void;
  /**
   * Simulcast layer per remote peer, "peerId=VARIANT_HIGH" lines
   * (ui/web/stage-wiring.ts). Peers left out are asked for the low layer.
   */
  receiveQualities?: string;
};
const videoSimulcast = {
  enabled: true,
  enabledVariants: [Variant.VARIANT_LOW, Variant.VARIANT_MEDIUM, Variant.VARIANT_HIGH],
  disabledVariants: [],
};
type CaptureKind = "camera" | "microphone";

function stopTracks(stream: MediaStream | null) {
  for (const track of stream?.getTracks() ?? []) {
    track.enabled = false;
    track.stop();
  }
}

// Fishjam React 0.31's startCamera/startMicrophone only acquire a device.
// Own the devices here and publish with the same SDK client that joined the room.
// Capture and publication are separate: the user sees their own camera as soon
// as it opens (Fishjam's own preview pattern), whether or not the provider
// connection is up yet. `stream` is only set once the SDK confirms publication.
function usePublishedDevice(
  run: boolean, publish: boolean, device: string | undefined, retry: number, kind: CaptureKind, client: FishjamClient,
) {
  const cancel = useRef(noop);
  // Don't overlap a new permission request with one that hasn't settled yet.
  // Negotiation does not block subsequent permission requests or release.
  const acquisition = useRef<Promise<void>>(Promise.resolve());
  const browserMicPrompt = useRef(false);
  const capture = useMemo(() => createCaptureStore(), []);
  const preview = useStore(capture, (s) => s.preview);
  const published = useStore(capture, (s) => s.published);
  const error = useStore(capture, (s) => s.error);
  const { setPreview, setPublished, setError } = capture.getState();
  const label = kind === "camera" ? "Camera" : "Microphone";
  const stop = useCallback(() => {
    cancel.current();
    setPreview(null);
  }, []);
  useEffect(() => {
    setError(null);
    setPreview(null);
    if (!run) return;
    if (kind === "microphone" && browserMicPrompt.current) {
      // getUserMedia cannot dismiss a browser-owned prompt. Don't queue a
      // hidden second capture that could start when the first sheet closes.
      setError("Finish the browser’s open microphone prompt, then try again.");
      return;
    }
    let current = true;
    let captured: MediaStream | null = null;
    let track: MediaStreamTrack | undefined;
    const dispose = () => {
      if (!current) return;
      current = false;
      track?.removeEventListener("ended", ended);
      stopTracks(captured);
    };
    function ended() {
      if (!current) return;
      dispose();
      setPreview(null);
      setError(`${label} stopped. Try turning it on again.`);
    }
    cancel.current = dispose;
    let ownsMicRequest = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const acquire = acquisition.current.then(async () => {
      if (!current) return null;
      if (kind === "microphone") {
        ownsMicRequest = true;
        browserMicPrompt.current = true;
        timeout = setTimeout(() => {
          if (!current || captured) return;
          dispose();
          setError("Microphone permission didn’t respond. Check the browser prompt, then try again.");
        }, 15_000);
      }
      const selected = device ? { deviceId: { exact: device } } : {};
      const constraints: MediaStreamConstraints = kind === "camera"
        ? { video: { width: { max: 1280, ideal: 1280 }, height: { max: 720, ideal: 720 },
          frameRate: { max: 30, ideal: 24 }, ...selected } }
        : { audio: device ? selected : true };
      return navigator.mediaDevices.getUserMedia(constraints);
    });
    const settle = () => {
      clearTimeout(timeout);
      if (ownsMicRequest) browserMicPrompt.current = false;
    };
    acquisition.current = acquire.then(settle, settle);
    void acquire.then((result) => {
      if (!current) { stopTracks(result); return; }
      captured = result;
      track = (kind === "camera" ? captured?.getVideoTracks() : captured?.getAudioTracks())?.[0];
      if (!track || track.readyState !== "live") throw new Error("Selected device did not return a live track");
      track.addEventListener("ended", ended);
      setPreview(captured);
    }).catch(() => {
      if (!current) return;
      dispose();
      setError(`${label} unavailable. Check browser permissions and try again.`);
    });
    return () => { clearTimeout(timeout); dispose(); };
  }, [run, device, retry, kind, label]);

  useEffect(() => {
    setPublished(false);
    const track = (kind === "camera" ? preview?.getVideoTracks() : preview?.getAudioTracks())?.[0];
    if (!publish || !track) return;
    let current = true;
    let publishedId: string | undefined;
    const cannotPublish = () => {
      if (!current) return;
      current = false;
      cancel.current();
      setPreview(null);
      setError(`${label} couldn’t be sent. Try again.`);
    };
    const timer = setTimeout(cannotPublish, 12_000);
    // The SDK can throw synchronously if the connection closes between the
    // render and publication. Treat that as a capture failure, not a room crash.
    void Promise.resolve().then(() => current
      ? client.addTrack(track, { type: kind, paused: false }, kind === "camera" ? videoSimulcast : undefined)
      : undefined).then((id) => {
      if (!id) return;
      // A closed socket already drops all its tracks. Local privacy never waits
      // for this signaling request, nor for a delayed addTrack response.
      if (!current) { void Promise.resolve().then(() => client.removeTrack(id)).catch(noop); return; }
      clearTimeout(timer);
      publishedId = id;
      setPublished(true);
    }, cannotPublish);
    return () => {
      current = false;
      clearTimeout(timer);
      const id = publishedId;
      if (id) void Promise.resolve().then(() => client.removeTrack(id)).catch(noop);
    };
  }, [publish, preview, kind, label, client]);
  return { preview, stream: publish && published ? preview : null, error, stop };
}

type SdkPeer = ReturnType<typeof usePeers>["remotePeers"][number];
function useConferenceStreams(peers: SdkPeer[], allowed: string, self: string, enabled: boolean, audioOnly: boolean) {
  const cache = useRef(new WeakMap<MediaStreamTrack, MediaStream>());
  const stable = useRef<ConferenceStreams>(new Map());
  const revisionStore = useMemo(() => createStore<{ revision: number }>()(() => ({ revision: 0 })), []);
  useStore(revisionStore, (s) => s.revision);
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
    const camera = audioOnly ? undefined : peer.cameraTrack;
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
    const sync = () => revisionStore.setState((s) => ({ revision: s.revision + 1 }));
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

function ConferenceRuntime(props: Props & { client: FishjamClient }) {
  const { grant, canPublish, audioOnly = false, hostMuteLocked, cameraDeviceId, microphoneDeviceId, authorizedPeerIds, audioOutput, onMedia, refreshGrant } = props;
  const mediaName = audioOnly ? "Audio" : "Video";
  const connection = useConnection();
  const { localPeer, remotePeers } = usePeers();
  const sdk = useRef(connection);
  sdk.current = connection;
  const stopDevices = useRef({ camera: noop, microphone: noop });
  const alive = useRef(false);
  const terminated = useRef(false);
  const everConnected = useRef(false);
  const openingRecoveryUsed = useRef(false);
  const previouslyLive = useRef(false);
  const identityRejected = useRef(false);
  const reauth = useRef(false);
  const setupTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const runtime = useMemo(
    () => createConferenceRuntimeStore(typeof document === "undefined" || !document.hidden),
    [],
  );
  const visible = useStore(runtime, (s) => s.visible);
  const cameraEnabled = useStore(runtime, (s) => s.cameraEnabled);
  const micEnabled = useStore(runtime, (s) => s.micEnabled);
  const connectionError = useStore(runtime, (s) => s.connectionError);
  const refreshingGrant = useStore(runtime, (s) => s.refreshingGrant);
  const ended = useStore(runtime, (s) => s.ended);
  const cameraRetry = useStore(runtime, (s) => s.cameraRetry);
  const micRetry = useStore(runtime, (s) => s.micRetry);
  const audioBlocked = useStore(runtime, (s) => s.audioBlocked);
  const {
    setVisible,
    setCameraEnabled,
    setMicEnabled,
    setConnectionError,
    setRefreshingGrant,
    setEnded,
    retryCamera,
    retryMic,
    setAudioBlocked,
  } = runtime.getState();
  const blocked = useRef(new Set<HTMLAudioElement>());
  const reportBlocked = useCallback((element: HTMLAudioElement, value: boolean) => {
    if (value) blocked.current.add(element); else blocked.current.delete(element);
    if (alive.current) setAudioBlocked(blocked.current.size > 0);
  }, []);
  const stopCapture = useCallback(() => {
    stopDevices.current.camera();
    stopDevices.current.microphone();
  }, []);
  // Leaving the provider session does not close the user's self-view: the
  // capture effects own device lifetime and release it on OFF, hide or end.
  const close = useCallback(() => {
    clearTimeout(setupTimer.current);
    sdk.current.leaveRoom();
  }, []);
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
      setConnectionError(`${mediaName} connection unavailable. Try reconnecting.`);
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
        if (current && !terminated.current) return sdk.current.joinRoom({ peerToken: grant.token });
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
  }, [grant.token, close, stopCapture, mediaName]);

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
      identityRejected.current = true;
      close();
      setConnectionError(`The ${mediaName.toLowerCase()} connection did not match this room. Try reconnecting.`);
    } else if (joined && !reconnecting) {
      everConnected.current = true;
      previouslyLive.current = true;
      clearTimeout(setupTimer.current);
      setConnectionError(null);
    } else if (connection.reconnectionStatus === "error" || (!reconnecting && connection.peerStatus === "error")) {
      close();
      setConnectionError(`${mediaName} connection unavailable. Try reconnecting.`);
    }
  }, [assignedPeerId, identityMatches, joined, reconnecting, connection.reconnectionStatus, connection.peerStatus, close, mediaName]);
  const canPreview = canPublish && visible && !ended;
  const canCapture = canPreview && !connectionError && joined && !reconnecting;
  const camera = usePublishedDevice(!audioOnly && canPreview && cameraEnabled, canCapture, cameraDeviceId, cameraRetry, "camera", props.client);
  const sendMic = canCapture && !hostMuteLocked && micEnabled;
  const microphone = usePublishedDevice(sendMic, sendMic, microphoneDeviceId, micRetry, "microphone", props.client);
  const cameraError = camera.error;
  const microphoneError = microphone.error;
  stopDevices.current = { camera: camera.stop, microphone: microphone.stop };
  const retryCapture = useCallback(() => {
    if (cameraError) retryCamera();
    if (microphoneError) retryMic();
  }, [cameraError, microphoneError]);
  const remote = useConferenceStreams(remotePeers, authorizedPeerIds, grant.peerId, identityMatches && !ended && !connectionError, audioOnly);
  const state: LynkState = ended ? "ended" : (refreshingGrant && !joined) ? "reconnecting" : connectionError ? "error" : reconnecting ? "reconnecting" :
    joined ? "live" : everConnected.current ? "reconnecting" : "connecting";
  // Self-view follows capture; `cameraActive` below still means "published".
  const localStream = canPreview ? camera.preview : null;
  const localAudioStream = canCapture && !hostMuteLocked ? microphone.stream : null;
  const applyCameraIntent = useCallback((enabled: boolean) => {
    if (!enabled) stopDevices.current.camera();
    setCameraEnabled(enabled && !audioOnly);
  }, [audioOnly]);
  const applyMicIntent = useCallback((enabled: boolean) => {
    if (!enabled) stopDevices.current.microphone();
    setMicEnabled(enabled);
  }, []);
  const pauseMicForHost = useCallback(() => {
    stopDevices.current.microphone();
    // Even if mute and release are batched in one render, reacquire instead
    // of trying to reuse the track we just stopped. The lock gates capture.
    // A mic the guest left off has no track to replace.
    if (micEnabled) retryMic();
  }, [micEnabled]);
  const offlineRecovery = useRef<{ sawInterruption: boolean; onlineAt: number | null } | null>(null);
  const retryMedia = useCallback(() => {
    if (!alive.current || terminated.current || reauth.current) return;
    reauth.current = true;
    offlineRecovery.current = null;
    close();
    setConnectionError(`${mediaName} connection unavailable. Try reconnecting.`);
    setRefreshingGrant(true);
    void Promise.resolve().then(() => refreshGrant()).catch(noop).finally(() => {
      reauth.current = false;
      if (alive.current) setRefreshingGrant(false);
    });
  }, [close, mediaName, refreshGrant]);

  // Audio listeners can't be rescued by turning their mic on. Once the SDK
  // gives up on the first connection, replace the provider grant once for the
  // same seat. Don't reacquire media while offline, hidden, or unverified.
  // A mismatched provider identity is a hard failure, not a recovery signal.
  useEffect(() => {
    if (!audioOnly || !connectionError || reconnecting || previouslyLive.current ||
      identityRejected.current || openingRecoveryUsed.current) return;
    const restore = () => {
      if (!alive.current || terminated.current || openingRecoveryUsed.current ||
        identityRejected.current || reauth.current || !navigator.onLine || document.hidden) return;
      openingRecoveryUsed.current = true;
      retryMedia();
    };
    restore();
    window.addEventListener("online", restore);
    document.addEventListener("visibilitychange", restore);
    return () => {
      window.removeEventListener("online", restore);
      document.removeEventListener("visibilitychange", restore);
    };
  }, [audioOnly, connectionError, reconnecting, retryMedia]);

  // The SDK retries briefly. If retries expire while the browser is offline,
  // allow one fresh admission after recovery. Keep the outage pending if
  // online arrives before terminal failure or while the room is hidden.
  useEffect(() => {
    const healthy = joined && !reconnecting && !connectionError;
    const offline = () => {
      if (!offlineRecovery.current || offlineRecovery.current.onlineAt !== null) {
        offlineRecovery.current = { sawInterruption: !healthy, onlineAt: null };
      }
    };
    const recover = () => {
      const outage = offlineRecovery.current;
      if (!outage) return;
      if (!navigator.onLine) {
        if (!healthy) outage.sawInterruption = true;
        return;
      }
      const now = Date.now();
      outage.onlineAt ??= now;
      // A browser notice can leave transport healthy. Don't retry a later
      // unrelated provider failure as part of an old, uneventful outage.
      if (!outage.sawInterruption && now - outage.onlineAt > 15_000) {
        offlineRecovery.current = null;
        return;
      }
      if (healthy) {
        if (outage.sawInterruption) offlineRecovery.current = null;
        return;
      }
      outage.sawInterruption = true;
      if (connectionError && !reconnecting && !document.hidden) retryMedia();
    };
    if (!navigator.onLine) offline();
    recover();
    window.addEventListener("offline", offline);
    window.addEventListener("online", recover);
    document.addEventListener("visibilitychange", recover);
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", recover);
      document.removeEventListener("visibilitychange", recover);
    };
  }, [connectionError, joined, reconnecting, retryMedia]);
  // Server-driven voice activity for the remote peers this room admits.
  const vadPeerIds = useMemo(() => authorizedPeerIds.split("\n").filter((id) => id && id !== grant.peerId) as PeerId[],
    [authorizedPeerIds, grant.peerId]);
  const vad: Readonly<Record<string, boolean>> = useVAD({ peerIds: vadPeerIds });
  const speakingKey = vadPeerIds.filter((id) => vad[id]).sort().join("\n");
  const speakingPeerIds = useMemo(() => speakingKey ? speakingKey.split("\n") : [], [speakingKey]);
  // Ask each remote camera for the layer the stage wants. The SDK has no
  // per-track unsubscribe; tiles not drawn get the low layer instead.
  const peersRef = useRef(remotePeers);
  peersRef.current = remotePeers;
  const cameraTracksKey = remotePeers.map((peer) => `${peer.id}:${peer.cameraTrack?.trackId ?? ""}`).sort().join("\n");
  const receiveQualities = props.receiveQualities ?? "";
  useEffect(() => {
    const plan = decodeQualityPlan(receiveQualities);
    for (const peer of peersRef.current) {
      const track = peer.cameraTrack;
      if (!track) continue;
      try { track.setReceivedQuality(Variant[variantForPeer(plan, peer.id)]); } catch { /* track left mid-update */ }
    }
  }, [receiveQualities, cameraTracksKey]);
  const media = useMemo<ConferenceMedia>(() => ({
    ...pendingConference, state, error: connectionError, isLive: state === "live", cameraEnabled, micEnabled,
    cameraError, microphoneError, localStream, localAudioStream, remote, speakingPeerIds,
    captureError: cameraError ?? microphoneError, cameraActive: !!camera.stream, microphoneActive: !!localAudioStream,
    end, retryMedia, retryCapture, setCameraEnabled: applyCameraIntent, setMicEnabled: applyMicIntent, pauseMicForHost,
  }), [state, connectionError, cameraEnabled, micEnabled, cameraError, microphoneError, localStream, camera.stream, localAudioStream, remote, speakingPeerIds, end, retryMedia, retryCapture, applyCameraIntent, applyMicIntent, pauseMicForHost]);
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

// Signalling goes through the DVNT ingress (infra/lynk-rtc-ingress) when one is
// configured, for networks whose DNS filters block fishjam.io.
const connectBase = (appId: string) => lynkConnectBase(appId, configuredLynkRtcIngress());

export function FishjamConference(props: Props) {
  // One client per mounted conference; a rebuilt client would drop the room.
  const clientRef = useRef<FishjamClient | null>(null);
  if (clientRef.current === null) clientRef.current = new FishjamClient({ reconnect });
  const client = clientRef.current;
  return <FishjamProvider fishjamId={connectBase(props.grant.appId)} fishjamClient={client} persistLastDevice={false}>
    <ConferenceRuntime {...props} client={client} />
  </FishjamProvider>;
}

