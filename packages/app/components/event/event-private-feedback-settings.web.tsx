"use client";

import { useState } from "react";
import {
  useEventFeedbackSettings, usePrivateEventFeedbackInbox, useSetEventFeedbackMode,
} from "@dvnt/app/lib/hooks/use-event-private-feedback.web";

export function EventPrivateFeedbackSettings({ eventId, viewer }: { eventId: string; viewer: string }) {
  const mode = useEventFeedbackSettings(eventId, viewer);
  const update = useSetEventFeedbackMode(eventId, viewer);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [page, setPage] = useState(0);
  const inbox = usePrivateEventFeedbackInbox(eventId, viewer, page, inboxOpen);
  return (
    <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.04] p-4">
      <label className="flex items-start justify-between gap-3">
        <span>
          <span className="block text-sm font-semibold text-white">Show public reviews</span>
          <span className="mt-1 block text-xs text-white/65">
            Show the ratings and reviews section on the event website. Turning it off hides the entire section without deleting reviews. This setting saves immediately.
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label="Show public reviews"
          checked={mode.data?.showPublicReviews === true}
          disabled={mode.isError || !mode.data || update.isPending}
          className="mt-0.5 h-5 w-5 shrink-0 accent-[#3FDCFF]"
          onChange={(e) => update.mutate({ field: "showPublicReviews", value: e.target.checked })}
        />
      </label>
      <label className="flex items-start justify-between gap-3">
        <span>
          <span className="block text-sm font-semibold text-white">Collect new feedback privately</span>
          <span className="mt-1 block text-xs text-white/65">
            New feedback goes only to the host and admin co-hosts. Existing public reviews are not changed. This setting saves immediately.
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label="Collect new feedback privately"
          checked={mode.data?.privateFeedback === true}
          disabled={mode.isError || !mode.data || update.isPending}
          className="mt-0.5 h-5 w-5 shrink-0 accent-[#3FDCFF]"
          onChange={(e) => update.mutate({ field: "privateFeedback", value: e.target.checked })}
        />
      </label>
      {mode.isError || update.isError ? (
        <p role="alert" className="text-xs text-rose-300">Couldn&apos;t load or save the feedback setting. Please try again.</p>
      ) : update.isPending ? (
        <p role="status" className="text-xs text-white/60">Saving feedback setting…</p>
      ) : update.isSuccess ? (
        <p role="status" className="text-xs text-white/60">Feedback setting saved.</p>
      ) : null}
      <button type="button" aria-expanded={inboxOpen} className="text-sm font-semibold text-[#3FDCFF]" onClick={() => {
        setInboxOpen(!inboxOpen);
        setPage(0);
      }}>
        {inboxOpen ? "Close private feedback" : "View private feedback"}
      </button>
      {inboxOpen ? (
        <div className="space-y-2">
          {inbox.isPending ? <p role="status" className="text-sm text-white/60">Loading feedback…</p>
            : inbox.isError ? <p role="alert" className="text-sm text-rose-300">Couldn&apos;t load private feedback.</p>
            : !inbox.data?.length ? <p className="text-sm text-white/60">No feedback on this page.</p>
            : (
              <ul className="space-y-2">
                {inbox.data.map((item, index) => (
                  <li key={index} className="rounded-lg bg-white/5 p-3">
                    <p className="text-sm font-semibold">{item.rating} out of 5</p>
                    {item.comment ? <p className="mt-1 whitespace-pre-wrap break-words text-sm text-white/75">{item.comment}</p> : null}
                  </li>
                ))}
              </ul>
            )}
          <div className="flex gap-4 text-sm text-[#3FDCFF]">
            {page > 0 ? <button type="button" onClick={() => setPage(page - 1)}>Previous</button> : null}
            {inbox.data?.length === 25 ? <button type="button" onClick={() => setPage(page + 1)}>Next</button> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
