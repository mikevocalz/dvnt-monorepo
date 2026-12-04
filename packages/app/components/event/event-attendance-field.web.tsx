import { useId } from "react";
import { canShowEventAttendanceCount, isSensitiveAttendanceEvent } from "@dvnt/app/lib/events/event-attendee-visibility";
import {
  EVENT_ATTENDANCE_HELP,
  EVENT_ATTENDANCE_LABEL,
  type EventAttendanceFieldProps,
} from "./event-attendance-field.types";

export function EventAttendanceField(props: EventAttendanceFieldProps) {
  const helpId = useId();
  if (!isSensitiveAttendanceEvent(props)) return null;
  return (
    <label className="flex items-start justify-between gap-3 rounded-xl bg-white/[0.04] px-4 py-3">
      <span className="flex-1">
        <span className="block text-sm font-semibold text-white">{EVENT_ATTENDANCE_LABEL}</span>
        <span id={helpId} className="mt-1 block text-xs leading-4 text-white/55">{EVENT_ATTENDANCE_HELP}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        aria-label={EVENT_ATTENDANCE_LABEL}
        aria-describedby={helpId}
        aria-checked={props.showAttendees === true}
        checked={props.showAttendees === true}
        onChange={(event) => props.onChange(event.target.checked)}
        className="mt-0.5 h-5 w-5 accent-[#3FDCFF]"
      />
    </label>
  );
}

export function EventAttendanceCountField(props: {
  eventType?: string | null;
  lynkRoomId?: string | null;
  showAttendanceCount: boolean | null;
  onChange: (visible: boolean) => void;
}) {
  const helpId = useId();
  const checked = canShowEventAttendanceCount(props);
  return (
    <label className="flex items-start justify-between gap-3 rounded-xl bg-white/[0.04] px-4 py-3">
      <span className="flex-1">
        <span className="block text-sm font-semibold text-white">Show attendance count</span>
        <span id={helpId} className="mt-1 block text-xs leading-4 text-white/55">
          Show how many people are going on public event pages and cards. This does not change your dashboard totals or who can see attendee profiles.
        </span>
      </span>
      <input
        type="checkbox"
        role="switch"
        aria-describedby={helpId}
        aria-label="Show attendance count"
        checked={checked}
        onChange={(event) => props.onChange(event.target.checked)}
        className="mt-0.5 h-5 w-5 accent-[#3FDCFF]"
      />
    </label>
  );
}
