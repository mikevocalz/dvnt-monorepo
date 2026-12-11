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
  const choice = useRoomUIStore(s => s.joinAnonymous);
  const anonymous = identity.kind === "active" ? identity.anonymous : choice;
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

      {identity.kind === "active" ? (
        <p role="status" className="rounded-xl border border-white/10 px-4 py-3 text-sm text-white/80">
          {anonymous ? `Joining as ${identity.anonLabel || "Anon"}` : "Joining with your profile"}
        </p>
      ) : (
        <div className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3">
          <EyeOff size={18} className="shrink-0 text-white/70" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Join anonymously</p>
            <p className="mt-0.5 text-xs leading-5 text-white/65">Hide your name and profile photo.</p>
          </div>
          <button type="button" role="switch" aria-label="Join anonymously" aria-checked={anonymous}
            className={`flex h-11 w-12 shrink-0 items-center rounded-xl ${focus}`}
            onClick={() => useRoomUIStore.getState().setJoinAnonymous(!anonymous)}>
            <span aria-hidden="true" className={`relative h-7 w-12 rounded-full ${anonymous ? "bg-[#BF1839]" : "bg-white/20"}`}><span className={`absolute left-1 top-1 h-5 w-5 rounded-full bg-white ${anonymous ? "translate-x-5" : "translate-x-0"}`} /></span>
          </button>
        </div>
      )}

      <p className="flex items-center gap-2 text-sm text-white/75">
        <MicOff size={17} className="shrink-0" aria-hidden="true" />
        Your microphone stays off until you choose to unmute.
      </p>
      <button type="button" className={`min-h-12 w-full rounded-xl bg-[#BF1839] px-4 py-3 font-bold text-white hover:brightness-110 ${focus}`}
        onClick={() => onJoin(anonymous, () => {
          const entry = useRoomUIStore.getState();
          entry.setJoinCameraOn(false);
          entry.setJoinMicOn(false);
        })}>
        {recovering ? "Rejoin Audio Lynk" : anonymous ? "Join Audio Lynk Anonymously" : "Join Audio Lynk"}
      </button>
      <p className="text-xs leading-5 text-white/60">Recording is prohibited. By joining, you agree to DVNT community guidelines. Anonymous mode does not hide your voice if you speak. Some screenshot attempts may notify the room.</p>
    </section>
  );
}
