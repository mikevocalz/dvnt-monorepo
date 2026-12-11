"use client";

import { EyeOff, Headphones, MicOff } from "lucide-react";
import { useRoomUIStore } from "../../stores/room-ui-store";
import type { RoomEntryIdentity } from "../../api/room-entry-identity";

/** This entry never mounts device hooks. Only an in-room speaker can open a mic. */
export function AudioRoomEntry({ roomTitle, identity, recovering, onJoin }: {
  roomTitle: string;
  identity: RoomEntryIdentity;
  recovering: boolean;
  onJoin: (anonymous: boolean, prepareJoin: () => void) => void;
}) {
  const active = identity.kind === "active";
  const join = (anonymous: boolean) => {
    useRoomUIStore.getState().setJoinAnonymous(anonymous);
    onJoin(anonymous, () => {
      const entry = useRoomUIStore.getState();
      entry.setJoinCameraOn(false);
      entry.setJoinMicOn(false);
    });
  };
  const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#379ED8]";
  return (
    <section aria-label="Join an audio Lynk" className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-5 px-5 py-8 sm:px-8"
      style={{ paddingBottom: "max(32px, env(safe-area-inset-bottom))" }}>
      <header className="min-w-0">
        <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#379ED8]/30 bg-[#379ED8]/10 text-[#79C5F0]">
          <Headphones size={24} aria-hidden="true" />
        </span>
        <p className="text-xs font-semibold uppercase tracking-widest text-[#79C5F0]">Audio only</p>
        <h1 className="mt-2 break-words text-2xl font-bold sm:text-3xl">{roomTitle}</h1>
        <p className="mt-2 text-sm leading-6 text-white/70">Guests start as listeners. Raise your hand if you want the host to let you speak.</p>
      </header>

      {active ? (
        <p role="status" className="rounded-xl border border-white/10 px-4 py-3 text-sm text-white/80">
          {identity.anonymous ? `Joining as ${identity.anonLabel || "Anon"}` : "Joining with your profile"}
        </p>
      ) : null}
      <p className="flex items-center gap-2 text-sm text-white/75">
        <MicOff size={17} className="shrink-0" aria-hidden="true" />
        Your microphone stays off until you choose to unmute.
      </p>
      <div className="flex min-w-0 flex-col gap-3">
        <button type="button" className={`min-h-12 w-full rounded-xl bg-[#BF1839] px-4 py-3 font-bold text-white hover:brightness-110 ${focus}`}
          onClick={() => join(active && identity.anonymous)}>
          {recovering ? "Rejoin Audio Lynk" : active && identity.anonymous ? "Join Audio Lynk Anonymously" : "Join Audio Lynk"}
        </button>
        {!active ? <>
          <button type="button" aria-describedby="anonymous-audio-entry" onClick={() => join(true)}
            className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-white/20 px-4 py-3 font-semibold hover:bg-white/10 ${focus}`}>
            <EyeOff size={18} aria-hidden="true" /> Join anonymously
          </button>
          <p id="anonymous-audio-entry" className="text-center text-xs leading-5 text-white/70">
            Listen without showing your name or profile photo. Your verified account is still required.
          </p>
        </> : null}
      </div>
      <p className="text-xs leading-5 text-white/60">Recording is prohibited. By joining, you agree to DVNT community guidelines. Anonymous mode does not hide your voice if you speak. Some screenshot attempts may notify the room.</p>
    </section>
  );
}
