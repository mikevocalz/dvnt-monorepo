import { useRef } from "react";
import { RotateCcw } from "lucide-react";

const focusRing = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#379ED8]";

/**
 * Recovery for a media connection that has stopped trying. Rejoin runs the
 * room's normal entry again; `busy` comes from the room phase so the button
 * stays locked until that entry has taken over the screen.
 */
export function RoomRejoinAction({
  compact = false,
  busy,
  onRejoin,
  onLeave,
}: {
  compact?: boolean;
  busy: boolean;
  /** Returns false when the rejoin could not start, which unlocks the button. */
  onRejoin: () => boolean;
  onLeave?: () => void;
}) {
  // A second click can land before the phase change re-renders `busy`. A
  // rejoin that starts replaces this room, so only a refusal unlocks it.
  const startedRef = useRef(false);
  return (
    <div className={compact ? "flex" : "flex w-full flex-wrap items-center gap-2 sm:w-auto"}>
      <button
        type="button"
        aria-label="Rejoin this Lynk"
        title="Rejoin this Lynk"
        aria-busy={busy || undefined}
        disabled={busy}
        onClick={() => {
          if (startedRef.current || busy) return;
          startedRef.current = true;
          if (!onRejoin()) startedRef.current = false;
        }}
        className={compact ? `flex h-11 w-11 items-center justify-center rounded-lg bg-white/10 text-white ${focusRing}` : `flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-[#379ED8] px-4 text-sm font-semibold text-[#06070d] disabled:opacity-60 ${focusRing}`}
      >
        <RotateCcw size={16} aria-hidden="true" />
        {!compact && (busy ? "Rejoining…" : "Rejoin")}
      </button>
      {onLeave ? (
        <button
          type="button"
          onClick={onLeave}
          className={`min-h-11 flex-1 rounded-lg bg-white/10 px-4 text-sm font-semibold text-white hover:bg-white/15 ${focusRing}`}
        >
          Back to Lynks
        </button>
      ) : null}
    </div>
  );
}
