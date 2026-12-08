/** Test-only Fishjam hook contract. Feeds real synthetic MediaStreamTracks
 * to the room UI, without claiming a WebRTC or provider connection. */
import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";

type Kind = "camera" | "microphone";
type Capture = { stream: MediaStream; close: () => void };
type Seat = { id: string; status: "idle" | "connected";
  camera?: Capture; microphone?: Capture };
const hub = new Map<string, Seat>();
const subscribers = new Set<() => void>();
const colors = ["#e22c28", "#2bcc39", "#2944e0"];
let version = 0;
function changed() { version++; for (const listener of subscribers) listener(); }
const subscribe = (fn: () => void) => { subscribers.add(fn); return () => { subscribers.delete(fn); }; };

const Provider = createContext<Seat | null>(null);
function current(): Seat {
  const seat = useContext(Provider)!;
  useSyncExternalStore(subscribe, () => version, () => 0);
  return seat;
}
function disconnect(seat: Seat) {
  if (hub.get(seat.id) === seat) hub.delete(seat.id);
  for (const kind of ["camera", "microphone"] as const) { seat[kind]?.close(); delete seat[kind]; }
  seat.status = "idle";
  changed();
}

export function FishjamProvider({ children }: { children: ReactNode }) {
  const seat = useRef<Seat>({ id: "", status: "idle" });
  useEffect(() => () => disconnect(seat.current), []);
  return <Provider.Provider value={seat.current}>{children}</Provider.Provider>;
}
export function useConnection() {
  const seat = current();
  return {
    peerStatus: seat.status,
    reconnectionStatus: "idle",
    async joinRoom({ peerToken }: { peerToken: string }) {
      seat.id = peerToken.replace("synthetic-token-seat-", "peer-");
      seat.status = "connected";
      hub.set(seat.id, seat);
      changed();
    },
    leaveRoom: () => disconnect(seat),
  };
}
export function usePeers() {
  const seat = current();
  const remotes = [...hub.values()].filter((s) => s !== seat);
  const track = (peer: Seat, kind: Kind) => {
    const stream = peer[kind]?.stream;
    return stream ? { track: stream.getTracks()[0], stream, metadata: { paused: false } } : undefined;
  };
  return { localPeer: seat.status === "connected" ? { id: seat.id } : null,
    remotePeers: remotes.map((p) => ({ id: p.id, cameraTrack: track(p, "camera"), microphoneTrack: track(p, "microphone") })) };
}

function setSource(seat: Seat, kind: Kind, capture?: Capture) {
  seat[kind]?.close();
  seat[kind] = capture;
  changed();
}
export function useCamera() {
  const seat = current();
  return {
    isCameraOn: !!seat.camera,
    cameraStream: seat.camera?.stream ?? null,
    startCamera: async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 96; canvas.height = 64;
      const ctx = canvas.getContext("2d")!;
      let frame = 0;
      const draw = () => {
        ctx.fillStyle = colors[Number(seat.id.at(-1))] ?? "#ffffff";
        ctx.fillRect(0, 0, 96, 64);
        ctx.fillStyle = frame++ % 2 ? "#ffffff" : "#000000";
        ctx.fillRect(0, 0, 22, 22);
      };
      draw();
      const stream = canvas.captureStream(10);
      const timer = setInterval(draw, 100);
      setSource(seat, "camera", { stream, close: () => {
        clearInterval(timer); stream.getTracks().forEach((track) => track.stop());
      } });
      return [stream.getVideoTracks()[0], null];
    },
    stopCamera: () => setSource(seat, "camera"),
  };
}
export function useMicrophone() {
  const seat = current();
  return {
    isMicrophoneOn: !!seat.microphone,
    startMicrophone: async () => {
      const Audio = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const context = new Audio();
      const oscillator = context.createOscillator();
      const output = context.createMediaStreamDestination();
      oscillator.frequency.value = 220 + Number(seat.id.at(-1)) * 60;
      oscillator.connect(output); oscillator.start();
      void context.resume();
      setSource(seat, "microphone", { stream: output.stream, close: () => {
        oscillator.stop(); output.stream.getTracks().forEach((track) => track.stop()); void context.close();
      } });
      return [output.stream.getAudioTracks()[0], null];
    },
    stopMicrophone: () => setSource(seat, "microphone"),
  };
}
