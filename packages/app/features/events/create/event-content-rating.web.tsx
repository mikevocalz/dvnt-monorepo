import { useId } from "react";
import { resolveEventContentRating } from "@dvnt/app/lib/events/event-spicy";

type RatingProps = { eventType: string | null; organizerChoice: boolean };

export function EventContentRatingField({ eventType, organizerChoice, onChange }: RatingProps & {
  onChange: (value: boolean) => void;
}) {
  const hintId = useId();
  const { requiredByCategory, isSpicy } = resolveEventContentRating(eventType, organizerChoice);
  return (
    <div className="space-y-1">
      <label className="flex items-center gap-2 text-sm font-medium text-white/90">
        <input
          type="checkbox"
          checked={isSpicy}
          disabled={requiredByCategory}
          aria-describedby={hintId}
          onChange={(event) => onChange(event.target.checked)}
        />
        Spicy content
      </label>
      <p id={hintId} className="text-xs text-white/60">
        {requiredByCategory
          ? "Required for this category."
          : "Turn on for mature content. This is separate from the event’s age requirement."}
      </p>
    </div>
  );
}

export function EventContentRatingSummary({ eventType, organizerChoice }: RatingProps) {
  const { isSpicy } = resolveEventContentRating(eventType, organizerChoice);
  return (
    <p className="mb-3 text-sm text-white/75">
      Content rating: <strong className="text-white">{isSpicy ? "Spicy" : "Sweet"}</strong>
    </p>
  );
}
