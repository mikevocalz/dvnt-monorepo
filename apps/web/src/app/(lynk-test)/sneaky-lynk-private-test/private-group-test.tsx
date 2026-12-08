"use client";

import { FishjamProvider, useCamera, useConnection, useMicrophone, usePeers } from "@fishjam-cloud/react-client";
import { Mic, MicOff, PhoneOff, RotateCw, Video, VideoOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { RoomStage } from "@dvnt/app/features/sneaky-lynk/ui/web/RoomStage";
import { ControlButton, type Tile } from "@dvnt/app/features/sneaky-lynk/ui/web/room-stage";
import { testSeatLabel, type TestAdmission } from "./contract";

const reconnect = { maxAttempts: 2, initialDelay: 600, delay: 1200, addTracksOnReconnect: true };
const publicError = "Couldn’t connect to the private test. Try reconnecting.";
type StagePeer = { id: string; video: MediaStream | null; audio: MediaStream | null };

function PeerAudio({ stream, peerId }: { stream: MediaStream; peerId: string }) {
  const bind = useCallback((element: HTMLAudioElement | null) => {
    if (!element) return;
    element.srcObject = stream;
    // If playback isn't allowed yet, the explicit "Hear room audio" action
    // starts this same element in the user's click, not on a delayed effect.
    void element.play().catch(() => {});
    return () => { if (element.srcObject === stream) element.srcObject = null; };
  }, [stream]);
  return <audio ref={bind} autoPlay data-peer-audio={peerId} />;
}

/** Don't render arbitrary SDK metadata: the server roster owns the labels and peer IDs. */
function useTestPeers(admission: TestAdmission) {
  const { localPeer, remotePeers } = usePeers();
  const trackStreams = useRef(new WeakMap<MediaStreamTrack, MediaStream>());
  const mapped = useMemo(() => {
    // Some senders put audio and video in one stream. Route them separately
    // so a remote video tile and its audio element cannot play audio twice.
    const asStream = (track: MediaStreamTrack | null | undefined) => {
      if (!track || track.readyState === "ended") return null;
      let stream = trackStreams.current.get(track);
      if (!stream) {
        stream = new MediaStream([track]);
        trackStreams.current.set(track, stream);
      }
      return stream;
    };
    const byId = new Map<string, StagePeer>();
    for (const peer of remotePeers) {
      if (!admission.peers.some(({ peerId, seat }) => peerId === peer.id && seat !== admission.seat)) continue;
      byId.set(peer.id, {
        id: peer.id,
        video: peer.cameraTrack?.metadata?.paused ? null : asStream(peer.cameraTrack?.track ?? peer.cameraTrack?.stream?.getVideoTracks()[0]),
        audio: peer.microphoneTrack?.metadata?.paused ? null : asStream(peer.microphoneTrack?.track ?? peer.microphoneTrack?.stream?.getAudioTracks()[0]),
      });
    }
    return byId;
  }, [admission.peers, admission.seat, remotePeers]);
  return { remote: mapped, localPeerId: localPeer?.id };
}

function PrivateStage({ admission, onExit }: { admission: TestAdmission; onExit: () => void }) {
  const connection = useConnection();
  const camera = useCamera();
  const mic = useMicrophone();
  const { remote, localPeerId } = useTestPeers(admission);
  const expectedLocalId = admission.peers.find(({ seat }) => seat === admission.seat)?.peerId;
  const sdk = useRef({ connection, camera, mic });
  sdk.current = { connection, camera, mic };
  const root = useRef<HTMLElement | null>(null);
  const active = useRef(false);
  const attempt = useRef(0);
  const joinPending = useRef(false);
  const deadline = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cameraRequest = useRef(0);
  const micRequest = useRef(0);
  const [joining, setJoining] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [micBusy, setMicBusy] = useState(false);
  const [audioIssue, setAudioIssue] = useState(false);

  const stop = useCallback(() => {
    attempt.current += 1;
    cameraRequest.current += 1;
    micRequest.current += 1;
    joinPending.current = false;
    clearTimeout(deadline.current);
    sdk.current.camera.stopCamera();
    sdk.current.mic.stopMicrophone();
    sdk.current.connection.leaveRoom();
  }, []);

  const begin = useCallback(() => {
    if (!active.current || joinPending.current) return;
    if (Date.now() >= admission.expiresAt) { stop(); onExit(); return; }
    const id = ++attempt.current;
    joinPending.current = true;
    setJoining(true);
    setError(null);
    const fail = () => {
      if (!active.current || id !== attempt.current) return;
      stop();
      setJoining(false);
      setError(publicError);
    };
    deadline.current = setTimeout(fail, 15_000);
    // The SDK's reactive connected event, not its Promise resolving, owns
    // displayed readiness. Never mount capture devices in the join path.
    void Promise.resolve().then(() => {
      if (!active.current || id !== attempt.current) return;
      return sdk.current.connection.joinRoom({ peerToken: admission.peerToken, peerMetadata: {} });
    }).catch(fail);
  }, [admission.expiresAt, admission.peerToken, onExit, stop]);

  useEffect(() => {
    active.current = true;
    // Give React's development replay a chance to tear down before connecting.
    queueMicrotask(begin);
    const expire = () => { if (Date.now() >= admission.expiresAt) { stop(); onExit(); } };
    const expires = window.setTimeout(expire, Math.max(0, admission.expiresAt - Date.now()));
    const pageHide = () => { active.current = false; stop(); onExit(); };
    window.addEventListener("pagehide", pageHide);
    document.addEventListener("visibilitychange", expire);
    return () => {
      active.current = false;
      window.clearTimeout(expires);
      window.removeEventListener("pagehide", pageHide);
      document.removeEventListener("visibilitychange", expire);
      stop();
    };
  }, [admission.expiresAt, begin, onExit, stop]);

  const { peerStatus, reconnectionStatus } = connection;
  useEffect(() => {
    if (localPeerId && localPeerId !== expectedLocalId) {
      stop();
      setJoining(false);
      setError(publicError);
    } else if (peerStatus === "connected" && reconnectionStatus === "idle" && localPeerId === expectedLocalId && !!localPeerId) {
      joinPending.current = false;
      clearTimeout(deadline.current);
      setJoining(false);
      setError(null);
    } else if (reconnectionStatus === "error" || (peerStatus === "error" && reconnectionStatus !== "reconnecting")) {
      // The library already performs bounded reconnect. Don't build a second
      // retry loop or ask DVNT for a newly provisioned room.
      stop();
      setJoining(false);
      setError(publicError);
    }
  }, [expectedLocalId, localPeerId, peerStatus, reconnectionStatus, stop]);

  const connected = peerStatus === "connected" && reconnectionStatus === "idle" && !!localPeerId && localPeerId === expectedLocalId && !error;
  const retry = () => {
    if (joinPending.current || !active.current) return;
    stop();
    setCameraBusy(false);
    setMicBusy(false);
    begin();
  };

  const toggleCamera = async () => {
    if (cameraBusy || !connected || !active.current) return;
    setDeviceError(null);
    if (camera.isCameraOn) { sdk.current.camera.stopCamera(); return; }
    const id = ++cameraRequest.current;
    setCameraBusy(true);
    try {
      const [track, issue] = await sdk.current.camera.startCamera();
      if (id !== cameraRequest.current || !active.current) { track?.stop(); return; }
      if (!track || issue) setDeviceError("Camera unavailable. Check browser permission and try again.");
    } catch {
      if (id === cameraRequest.current && active.current) setDeviceError("Camera unavailable. Check browser permission and try again.");
    } finally {
      if (id === cameraRequest.current && active.current) setCameraBusy(false);
    }
  };

  const toggleMic = async () => {
    if (micBusy || !connected || !active.current) return;
    setDeviceError(null);
    if (mic.isMicrophoneOn) { sdk.current.mic.stopMicrophone(); return; }
    const id = ++micRequest.current;
    setMicBusy(true);
    try {
      const [track, issue] = await sdk.current.mic.startMicrophone();
      if (id !== micRequest.current || !active.current) { track?.stop(); return; }
      if (!track || issue) setDeviceError("Microphone unavailable. Check browser permission and try again.");
    } catch {
      if (id === micRequest.current && active.current) setDeviceError("Microphone unavailable. Check browser permission and try again.");
    } finally {
      if (id === micRequest.current && active.current) setMicBusy(false);
    }
  };

  const tiles: Tile[] = admission.peers.map(({ seat, peerId }) => {
    const isLocal = seat === admission.seat;
    const peer = remote.get(peerId);
    const videoStream = isLocal ? camera.cameraStream : peer?.video ?? null;
    return { key: seat, name: testSeatLabel[seat], isLocal, isHost: seat === "host",
      isCoHost: false, isPublisher: true, videoStream,
      isCameraOn: isLocal ? camera.isCameraOn && !!videoStream : !!peer?.video,
      isMicOn: isLocal ? mic.isMicrophoneOn : !!peer?.audio };
  });

  const enableAudio = () => {
    const media = [...(root.current?.querySelectorAll<HTMLAudioElement>("audio[data-peer-audio]") ?? [])];
    void Promise.allSettled(media.map((element) => element.play()))
      .then((results) => setAudioIssue(results.some(({ status }) => status === "rejected")));
  };
  const label = error ? "Connection unavailable" : reconnectionStatus === "reconnecting" ? "Reconnecting" :
    connected ? "Connected" : joining || peerStatus === "connecting" ? "Connecting" : "Connection ended";

  return <main ref={root} data-private-lynk-group={admission.seat}
    className="relative flex h-dvh min-h-0 w-full flex-col gap-2 overflow-y-auto bg-[#06070d] px-3 py-2 text-white">
    <header className="mx-auto grid w-full max-w-5xl shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 pt-[env(safe-area-inset-top)]">
      <div className="min-w-0">
        <h1 className="truncate text-base font-semibold">Private Sneaky Lynk test</h1>
        <p data-test-connection={label} role="status" className="text-sm text-white/70">{label} · {testSeatLabel[admission.seat]}</p>
      </div>
      <button type="button" aria-label="Leave test" onClick={() => { stop(); onExit(); }}
        className="flex min-h-11 min-w-11 items-center justify-center rounded-xl bg-[#FC253A] text-white">
        <PhoneOff aria-hidden="true" size={19} />
      </button>
    </header>
    <div className="flex min-h-64 flex-1 flex-col items-center justify-center"><RoomStage tiles={tiles} /></div>
    {[...remote.values()].map((peer) => peer.audio ? <PeerAudio key={peer.id} peerId={peer.id} stream={peer.audio} /> : null)}
    <footer data-room-controls className="mx-auto flex w-full max-w-5xl shrink-0 flex-wrap items-center justify-center gap-2 pb-[env(safe-area-inset-bottom)]">
      <ControlButton label={camera.isCameraOn ? "Turn camera off" : "Turn camera on"} active={camera.isCameraOn}
        disabled={!connected || cameraBusy} onClick={() => void toggleCamera()}>
        {camera.isCameraOn ? <Video aria-hidden="true" /> : <VideoOff aria-hidden="true" />}
      </ControlButton>
      <ControlButton label={mic.isMicrophoneOn ? "Turn microphone off" : "Turn microphone on"} active={mic.isMicrophoneOn}
        disabled={!connected || micBusy} onClick={() => void toggleMic()}>
        {mic.isMicrophoneOn ? <Mic aria-hidden="true" /> : <MicOff aria-hidden="true" />}
      </ControlButton>
      <ControlButton label="Reconnect to test" disabled={joining || reconnectionStatus === "reconnecting"} onClick={retry}>
        <RotateCw aria-hidden="true" />
      </ControlButton>
      <button type="button" onClick={enableAudio} className="min-h-11 rounded-xl bg-white/10 px-3 text-sm font-medium">
        Hear room audio
      </button>
      {error || deviceError || audioIssue ? <p role="alert" className="basis-full text-center text-sm text-rose-200">
        {error ?? deviceError ?? "Audio playback is blocked. Check your browser and try again."}
      </p> : null}
    </footer>
  </main>;
}

export function PrivateGroupTest() {
  const [admission, setAdmission] = useState<TestAdmission | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const leave = useCallback(() => { setAdmission(null); setError(""); }, []);
  const admit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (request.current) return;
    const form = event.currentTarget;
    const code = new FormData(form).get("code");
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    try {
      const endpoint = new URL(location.pathname.replace(/\/$/, "") + "/admit", location.origin);
      const response = await fetch(endpoint, { method: "POST", credentials: "same-origin", redirect: "error",
        signal: controller.signal, cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }) });
      if (!response.ok) throw new Error("Invite unavailable");
      const result = await response.json() as TestAdmission;
      if (!controller.signal.aborted) { form.reset(); setAdmission(result); }
    } catch {
      if (!controller.signal.aborted) setError("This private test invite is invalid or expired.");
    } finally {
      if (request.current === controller) { request.current = null; setPending(false); }
    }
  };

  if (admission) return <FishjamProvider fishjamId={admission.fishjamId} reconnect={reconnect} persistLastDevice={false}>
    <PrivateStage admission={admission} onExit={leave} />
  </FishjamProvider>;

  return <main className="grid min-h-dvh place-items-center bg-[#06070d] p-5 text-white">
    <form onSubmit={(event) => void admit(event)} className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#0b0d14] p-5">
      <h1 className="text-xl font-semibold">Private Sneaky Lynk test</h1>
      <p className="mt-2 text-sm text-white/70">This isn’t a live DVNT room. Your camera and microphone stay off until you turn them on.</p>
      <label className="mt-5 block text-sm font-medium">Private invite code
        <input type="password" name="code" required minLength={43} maxLength={43} autoComplete="off" autoCapitalize="none"
          spellCheck={false} className="mt-2 block min-h-11 w-full rounded-xl border border-white/20 bg-black/30 px-3 text-base" />
      </label>
      {error ? <p role="alert" className="mt-2 text-sm text-rose-200">{error}</p> : null}
      <button type="submit" disabled={pending} className="mt-4 min-h-11 w-full rounded-xl bg-[#3FDCFF] px-4 font-semibold text-[#06070d]">
        {pending ? "Checking invite" : "Join private test"}
      </button>
    </form>
  </main>;
}
