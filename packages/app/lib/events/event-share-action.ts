/**
 * What the Share item on an event does, for web and native alike.
 *
 * A copied event URL only helps if the recipient can open it. The web and
 * native event resolvers drop hidden and not-yet-public rows
 * (filterDiscoverableEvents / isPublishedEvent), so a hidden or scheduled
 * event shared as a link lands on "Not found" for anyone without a ticket or
 * invite (can_view_event, 20261003110000). Private events open only for
 * invitees, so the host shares them through the invite sheet instead. This
 * file decides which of those applies and owns the copy both screens show.
 */

import { isPublishedEvent } from "./event-discovery.ts";
import { formatEventWhen } from "./event-time.ts";

export type EventShareKind =
  | "invite"
  | "invite-host-only"
  | "hidden"
  | "not-public-yet"
  | "link";

export interface EventShareNotice {
  title: string;
  message: string;
}

export interface EventShareDecision {
  kind: EventShareKind;
  menuLabel: string;
  /** Second line under the menu label; null when the link works. */
  menuHint: string | null;
  /** Shown instead of a share sheet; null when tapping shares or invites. */
  notice: EventShareNotice | null;
}

export interface EventShareInput {
  visibility?: string | null;
  isHidden?: boolean | null;
  is_hidden?: boolean | null;
  publishAt?: string | null;
  publish_at?: string | null;
  event_tz?: string | null;
  eventTz?: string | null;
}

export interface EventShareViewer {
  /** The host: the only role event-invite-guests accepts for private events. */
  isHost: boolean;
  /** Can open Edit event and change Hide event / Go public at. */
  canEdit: boolean;
}

export const SHARE_EVENT_LABEL = "Share event";
export const INVITE_GUESTS_LABEL = "Invite guests";

export function eventShareDecision(
  event: EventShareInput | null | undefined,
  viewer: EventShareViewer,
  now: number = Date.now(),
): EventShareDecision {
  const isHidden = event?.isHidden ?? event?.is_hidden ?? false;
  const publishAt = event?.publishAt ?? event?.publish_at ?? null;

  if (event?.visibility === "private") {
    return viewer.isHost
      ? { kind: "invite", menuLabel: INVITE_GUESTS_LABEL, menuHint: null, notice: null }
      : {
          kind: "invite-host-only",
          menuLabel: SHARE_EVENT_LABEL,
          menuHint: null,
          notice: {
            title: "Private event",
            message: "Only the host can invite guests to this event.",
          },
        };
  }

  if (isHidden === true) {
    return {
      kind: "hidden",
      menuLabel: SHARE_EVENT_LABEL,
      menuHint: "Link off while hidden",
      notice: {
        title: "Event is hidden",
        message: viewer.canEdit
          ? "New guests can't open the link while Hide event is on. Turn it off in Edit event to share."
          : "The host hid this event. Its link only opens for people who already have a ticket or invite.",
      },
    };
  }

  if (!isPublishedEvent({ is_hidden: false, publish_at: publishAt }, now)) {
    const when = formatEventWhen(publishAt, {
      event_tz: event?.event_tz ?? event?.eventTz ?? null,
    });
    const goesPublic = when ? `goes public ${when}` : "goes public";
    return {
      kind: "not-public-yet",
      menuLabel: SHARE_EVENT_LABEL,
      menuHint: "Link works once public",
      notice: {
        title: "Not public yet",
        message: viewer.canEdit
          ? `New guests can open the link once the event ${goesPublic}. To share it now, clear Go public at in Edit event.`
          : `Until the event ${goesPublic}, its link only opens for people who already have a ticket or invite.`,
      },
    };
  }

  return { kind: "link", menuLabel: SHARE_EVENT_LABEL, menuHint: null, notice: null };
}
