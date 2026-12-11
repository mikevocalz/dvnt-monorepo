import type { EventLynkHostView } from "../../../lib/api/event-lynk";
import { EVENT_LYNK_HOST_NO_SHOW_GRACE_MIN, eventLynkStartsInLabel } from "../../../lib/events/event-lynk.ts";

/**
 * What the event page knows about a guest on a ticketed Sneaky Lynk event.
 * Absent for every other event, which keeps the card exactly as it was.
 */
export interface EventLynkGuestContext {
  hasTicket: boolean;
  freeAdmission?: boolean;
  /** Ownership is still loading: a holder must never be shown a buy action. */
  ticketUnknown: boolean;
  ticketLookupFailed?: boolean;
  /** events.start_date, the value event-lynk-room returns as startsAt. */
  startsAt: string | null;
  /** Start day and time, formatted by the event page's own helpers. */
  startLabel: string | null;
  /** The server lists this room as live. Never derived from the clock. */
  live: boolean;
  ended: boolean;
  cancelled: boolean;
  /** Cancelled because the host did not start in time; tickets are refunded. */
  hostNoShow: boolean;
}

export type EventLynkGuestState =
  | "checking" | "ticket_error" | "buy" | "upcoming" | "live" | "ended" | "cancelled" | "no_show";

export interface EventLynkCardProps {
  roomId: string;
  signedIn: boolean;
  mayHost: boolean;
  view: EventLynkHostView | null;
  isLoading: boolean;
  isError: boolean;
  isTerminal: boolean;
  isLive: boolean;
  isOpening: boolean;
  onOpen: () => void;
  onRetry: () => void;
  guest?: EventLynkGuestContext | null;
  /** Takes the viewer to this event page's own ticket purchase. */
  onBuy?: () => void;
}

interface GuestPresentation {
  guestState: EventLynkGuestState;
  badge: string;
  title: string;
  description: string;
  /** Null when the state is a plain statement with nothing to do. */
  action: string | null;
  actionKind: "open" | "buy" | "retry" | "none";
  guidance: string | null;
  when: string | null;
  secondaryAction: string | null;
  loading: boolean;
  liveBadge: boolean;
}

const NO_SHOW_TERMS = `within ${EVENT_LYNK_HOST_NO_SHOW_GRACE_MIN} minutes of the start time`;

function guestPresentation(p: EventLynkCardProps, g: EventLynkGuestContext, now: number): GuestPresentation {
  const statement = (guestState: EventLynkGuestState, badge: string, title: string, description: string): GuestPresentation => ({
    guestState, badge, title, description, action: null, actionKind: "none", guidance: null, when: null,
    secondaryAction: null, loading: false, liveBadge: false,
  });
  if (g.cancelled && g.hostNoShow) {
    return statement("no_show", "Event cancelled", "The host didn’t start this Lynk",
      g.freeAdmission
        ? `The host didn’t start ${NO_SHOW_TERMS}, so the event was cancelled. You weren’t charged.`
        : `The host didn’t start ${NO_SHOW_TERMS}, so the event was cancelled. ${g.hasTicket ? "Your ticket is" : "Tickets are"} refunded automatically.`);
  }
  if (g.cancelled) return statement("cancelled", "Event cancelled", "This event was cancelled", "This Lynk won’t open.");
  if (g.ended) return statement("ended", "Lynk ended", "This Lynk has ended", "The event is over.");

  // After the start time only the host can open the room; before it, or with
  // no clock yet (server render), say nothing about waiting.
  const start = Date.parse(g.startsAt ?? "");
  const timing = eventLynkStartsInLabel(g.startsAt, now) ??
    (now > 0 && Number.isFinite(start) && now >= start ? "Waiting for the host to start" : "Event Lynk");
  const when = g.startLabel ? `Starts ${g.startLabel}` : null;
  if (p.signedIn && !g.hasTicket && g.ticketLookupFailed && !g.ticketUnknown) {
    return { ...statement("ticket_error", "Ticket check unavailable", "Check your ticket", "We couldn’t confirm whether this account has a ticket."),
      action: "Check again", actionKind: "retry", when };
  }
  if (p.signedIn && g.ticketUnknown) {
    return { guestState: "checking", badge: "Checking your ticket", title: timing, description: "Checking whether you have a ticket for this event.",
      action: "Checking your ticket…", actionKind: "none", guidance: null, when, secondaryAction: null, loading: true, liveBadge: false };
  }
  if (p.signedIn && g.hasTicket) {
    if (g.live) {
      return { guestState: "live", badge: "Live now", title: "The Lynk is live", description: "The host has started. Your ticket is your seat.",
        action: p.isOpening ? "Opening Lynk…" : "Join", actionKind: "open", guidance: "Join with the account that holds your ticket.",
        when: null, secondaryAction: null, loading: false, liveBadge: true };
    }
    return { guestState: "upcoming", badge: "You have a ticket", title: timing,
      description: "Your ticket is your seat. You can wait in the Lynk until the host starts.",
      action: p.isOpening ? "Opening Lynk…" : "Enter the waiting room", actionKind: "open",
      guidance: g.freeAdmission ? "Your ticket is free. Sign in with the account that holds it."
        : `If the host doesn’t start ${NO_SHOW_TERMS}, the event is cancelled and your ticket is refunded automatically.`,
      when, secondaryAction: null, loading: false, liveBadge: false };
  }
  return { guestState: "buy", badge: g.live ? "Live now" : "Ticket required",
    title: g.live ? "The Lynk is live" : timing,
    description: g.live ? "Get a ticket to join now. Each ticket is a seat in the Lynk."
      : "Get a ticket to join. Each ticket is a seat in the Lynk.",
    action: g.freeAdmission ? "Get a free ticket" : "Get a ticket", actionKind: "buy",
    guidance: g.freeAdmission ? "No payment or subscription required. Sign in before getting a ticket or joining."
      : "You pay through this event. You don’t need a Sneaky Lynk subscription.",
    when: g.live ? null : when,
    secondaryAction: p.signedIn ? null : "Have a ticket? Sign in",
    loading: false, liveBadge: g.live };
}

/**
 * Presentation only. Never infer room availability from an event's clock: the
 * clock (`now`, a coarse one) only words the time left until the start.
 */
export function eventLynkCardModel(p: EventLynkCardProps, now: number = Date.now()) {
  const host = p.signedIn && p.mayHost;
  const terminal = host && p.isTerminal;
  const live = host && p.isLive;
  const loading = host && p.isLoading && !p.view;
  const error = host && p.isError;
  const base = {
    host,
    terminal,
    live,
    loading,
    error,
    disabled: p.isOpening || terminal || loading,
    badge: terminal ? "Lynk ended" : live ? "Live now" : loading ? "Checking room" : error ? "Connection interrupted" : host ? (p.view?.state === "scheduled" ? "Scheduled" : p.view?.state === "ready" ? "Ready to start" : "Host access") : "Members only",
    title: terminal ? "Until the next Lynk" : live ? "Your room is live" : host ? "Bring your event together" : "Your event. Your people.",
    description: terminal ? "This room is closed. Check the event for what comes next." : host
      ? "You and accepted admin/editor co-organizers can start this event’s linked room."
      : "One room, linked to this event. Sign in with the account you use for your ticket or invitation.",
    action: (terminal ? "This Lynk has ended" : p.isOpening ? (host && !live ? "Starting Lynk…" : "Opening Lynk…") : !p.signedIn ? "Sign in to join" : loading ? "Checking room…" : host && !live ? "Start event Lynk" : "Enter event Lynk") as string | null,
    guidance: (host ? "Starting opens the room. Guests join as access and available space allow."
      : "If the host hasn’t started, you’ll wait in this event’s room. Entry depends on event access, verification and available space.") as string | null,
    showRoster: host && !!p.view && !error && !terminal && !live,
    guestState: null as EventLynkGuestState | null,
    actionKind: "open" as "open" | "buy" | "retry" | "none",
    when: null as string | null,
    secondaryAction: null as string | null,
    liveBadge: live,
    showGuidance: !terminal,
  };
  if (host || !p.guest) return base;
  const g = guestPresentation(p, p.guest, now);
  return {
    ...base,
    guestState: g.guestState,
    badge: g.badge,
    title: g.title,
    description: g.description,
    action: g.action,
    actionKind: g.actionKind,
    guidance: g.guidance,
    when: g.when,
    secondaryAction: g.secondaryAction,
    loading: g.loading,
    liveBadge: g.liveBadge,
    showGuidance: g.guidance !== null,
    disabled: p.isOpening || g.loading || g.actionKind === "none",
  };
}

export function eventLynkWaitingLabel(count: number) {
  return count === 0 ? "No one waiting yet" : `${count} ${count === 1 ? "person" : "people"} waiting`;
}
