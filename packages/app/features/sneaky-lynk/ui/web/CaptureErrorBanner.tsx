/** Capture permissions affect sending, not membership or receiving audio. */
export function CaptureErrorBanner({
  error,
  onRetry,
  audioOnly = false,
}: {
  error?: string | null;
  onRetry: () => void;
  audioOnly?: boolean;
}) {
  if (!error) return null;
  return (
    <div role="alert" className="mx-3 mb-3 rounded-xl border border-amber-400/25 bg-amber-400/10 p-3 text-sm text-amber-100">
      <p className="font-semibold">{audioOnly ? "Microphone unavailable" : "Camera or microphone unavailable"}</p>
      <p className="mt-1">{error}</p>
      <p className="mt-1">You can stay in the room and listen. Allow {audioOnly ? "microphone" : "camera or microphone"} access in your browser&apos;s site settings, then retry.</p>
      <button
        type="button"
        onClick={onRetry}
        aria-label={audioOnly ? "Retry microphone" : "Retry camera and microphone"}
        className="mt-2 min-h-11 rounded-lg bg-white/10 px-4 font-semibold text-white focus-visible:outline-2 focus-visible:outline-[#379ED8]"
      >
        Retry
      </button>
    </div>
  );
}
