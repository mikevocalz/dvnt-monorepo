import { useId } from "react";
import type { LucideIcon } from "lucide-react";

/**
 * One row of the event detail overflow menu (web). The optional hint is a
 * second line for rows whose action explains itself instead of doing what the
 * label says. The label alone is the accessible name and the hint is its
 * description, so screen readers read each once.
 */
export function MenuItem({
  Icon,
  label,
  hint = null,
  onClick,
  destructive = false,
}: {
  Icon: LucideIcon;
  label: string;
  hint?: string | null;
  onClick: () => void;
  destructive?: boolean;
}) {
  const hintId = useId();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={hint ? label : undefined}
      aria-describedby={hint ? hintId : undefined}
      className={`w-full flex items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-white/5 focus-visible:bg-white/5 ${
        destructive ? "text-[#FC253A]" : "text-white"
      }`}
    >
      <Icon size={16} color={destructive ? "#FC253A" : "#fff"} aria-hidden />
      {hint ? (
        <span className="flex min-w-0 flex-col">
          <span>{label}</span>
          <span id={hintId} className="text-xs text-white/60">
            {hint}
          </span>
        </span>
      ) : (
        label
      )}
    </button>
  );
}
