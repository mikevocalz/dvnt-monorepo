"use client";

import { Headphones, MicOff } from "lucide-react";
import { useRoomUIStore } from "../../stores/room-ui-store";
import type { RoomEntryIdentity } from "../../api/room-entry-identity";

/** This entry never mounts device hooks. Only an in-room speaker can open a mic. */
export function AudioRoomEntry({ roomTitle, identity, recovering, eventRoom = false, onJoin, onCheckIdentity }: {
  roomTitle: string;
  eventRoom?: boolean;
  identity: RoomEntryIdentity;
  recovering: boolean;
  onJoin: (anonymous: false, prepareJoin: () => void) => void;
  onCheckIdentity: () => void;
}) {
  const previousAlias = !eventRoom && identity.kind === "active" && identity.anonymous;
  const join = () => {
    if (previousAlias) return;
    useRoomUIStore.getState().setJoinAnonymous(false);
    onJoin(false, () => {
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
        <p className="mt-2 text-sm leading-6 text-white/70">Listeners can raise a hand to ask to speak. The host can also bring you on stage.</p>
      </header>

      {previousAlias ? (
        <div className="space-y-3 rounded-xl border border-white/15 px-4 py-3">
          <p role="status" className="text-sm leading-6 text-white/80">
            Audio Lynks require your verified profile. Leave your previous anonymous session before joining here. Your name and photo won't be revealed from that session.
          </p>
          <button type="button" onClick={onCheckIdentity}
            className={`min-h-11 rounded-xl border border-white/20 px-4 text-sm font-semibold hover:bg-white/10 ${focus}`}>
            Check again
          </button>
        </div>
      ) : (
        <>
          <p className="text-sm text-white/75">{eventRoom ? "Verified attendees use a room alias. Your app profile stays hidden from other attendees." : "You’ll join with your verified profile."}</p>
          <p className="flex items-center gap-2 text-sm text-white/75">
            <MicOff size={17} className="shrink-0" aria-hidden="true" />
            Your microphone stays off until you choose to unmute.
          </p>
          <button type="button" className={`min-h-12 w-full rounded-xl bg-[#BF1839] px-4 py-3 font-bold text-white hover:brightness-110 ${focus}`}
            onClick={join}>
            {recovering ? "Rejoin Audio Lynk" : "Join Audio Lynk"}
          </button>
        </>
      )}
      <p className="text-xs leading-5 text-white/60">Recording is prohibited. By joining, you agree to DVNT community guidelines. Some screenshot attempts may notify the room.</p>
    </section>
  );
}
