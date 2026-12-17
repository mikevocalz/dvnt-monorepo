import type { EventLynkHostView, EventLynkState } from "../../../lib/api/event-lynk";
import {
  EVENT_LYNK_EARLY_START_MIN, EVENT_LYNK_HOST_NO_SHOW_GRACE_MIN, eventLynkStartsInLabel, type EventLynkHostNoShowKind,
} from "../../../lib/events/event-lynk.ts";

/** What the buy card says about admission. Built by eventLynkAdmission. */
export interface EventLynkAdmission {
  /** The lowest admission price, in cents. */
  priceCents: number;
  /** Admission tiers have different prices, so the price reads "From". */
  varies: boolean;
  /** Seats left across admission tiers; null when no tier caps its quantity. */
  seatsLeft: number | null;
  soldOut: boolean;
}

/** Uncapped tiers report this from tierAvailable (pricing.ts). */
const UNCAPPED = 2147483647;
const SEATS_SHOWN_AT = 10;

/**
 * Admission summary from the buyer-visible, active admission tiers, each given
 * as its display price and tierAvailable. Null when there are none to sell.
 */
export function eventLynkAdmission(tiers: ReadonlyArray<{ priceCents: number; available: number }>): EventLynkAdmission | null {
  if (tiers.length === 0) return null;
  const prices = tiers.map((t) => Math.max(0, Math.round(t.priceCents)));
  const priceCents = Math.min(...prices);
  const uncapped = tiers.some((t) => t.available >= UNCAPPED);
  const seats = tiers.reduce((sum, t) => sum + Math.max(0, t.available), 0);
  return { priceCents, varies: prices.some((p) => p !== priceCents), seatsLeft: uncapped ? null : seats, soldOut: !uncapped && seats <= 0 };
}

function priceLabel(cents: number): string {
  if (cents === 0) return "Free";
  const dollars = cents / 100;
  return `$${cents % 100 ? dollars.toFixed(2) : dollars}`;
}

/** "$15", "From $12.50", "Free · 1 seat left". Null when nothing is on sale. */
export function eventLynkOfferLabel(a: EventLynkAdmission | null | undefined): string | null {
  if (!a || a.soldOut) return null;
  const price = a.varies ? (a.priceCents === 0 ? "Free and paid tickets" : `From ${priceLabel(a.priceCents)}`) : priceLabel(a.priceCents);
  if (a.seatsLeft === null || a.seatsLeft > SEATS_SHOWN_AT) return price;
  return `${price} · ${a.seatsLeft} ${a.seatsLeft === 1 ? "seat" : "seats"} left`;
}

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
  /** Cancelled by an automatic refund rule; tickets are refunded. */
  hostNoShow: boolean;
  /** Which refund rule cancelled it. Null or absent reads as the host not starting. */
  hostNoShowKind?: EventLynkHostNoShowKind | null;
  /** The server's lifecycle state from event-lynk-room "status", for a ticket holder. */
  lifecycle?: EventLynkState | null;
  /** Price and seats for the buy card. Absent while tiers load. */
  admission?: EventLynkAdmission | null;
}

/** The host's schedule for a ticketed Sneaky Lynk event. */
export interface EventLynkHostSchedule {
  startsAt: string | null;
  startLabel: string | null;
  /** The earliest the host may start: the start time minus 15 minutes. */
  opensAt: string | null;
  /** opensAt as a time of day, formatted by the event page. */
  opensLabel: string | null;
}

export type EventLynkGuestState =
  | "checking" | "ticket_error" | "buy" | "sold_out" | "upcoming" | "live" | "ended" | "cancelled" | "no_show";

export type EventLynkActionKind = "open" | "buy" | "sign_in" | "retry" | "none";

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
  /** Event-page status, never a substitute for room admission. */
  eventUnavailable?: "ended" | "cancelled" | null;
  onOpen: () => void;
  onRetry: () => void;
  guest?: EventLynkGuestContext | null;
  /** Takes the viewer to this event page's own ticket purchase. */
  onBuy?: () => void;
  /** Sends a signed-out viewer to sign in and back to this event. Falls back to onOpen. */
  onSignIn?: () => void;
  /** Host of a ticketed Sneaky Lynk event: start time and start window. */
  schedule?: EventLynkHostSchedule | null;
  onAddToCalendar?: () => void;
}

interface GuestPresentation {
  guestState: EventLynkGuestState;
  badge: string;
  title: string;
  description: string;
  /** Null when the state is a plain statement with nothing to do. */
  action: string | null;
  actionKind: EventLynkActionKind;
  guidance: string | null;
  when: string | null;
  secondaryAction: string | null;
  loading: boolean;
  liveBadge: boolean;
  offer: string | null;
  calendar: boolean;
}

const NO_SHOW_TERMS = `within ${EVENT_LYNK_HOST_NO_SHOW_GRACE_MIN} minutes of the start time`;
const ENDED_EARLY_MIN = 10;

function guestPresentation(p: EventLynkCardProps, g: EventLynkGuestContext, now: number): GuestPresentation {
  const statement = (guestState: EventLynkGuestState, badge: string, title: string, description: string): GuestPresentation => ({
    guestState, badge, title, description, action: null, actionKind: "none", guidance: null, when: null,
    secondaryAction: null, loading: false, liveBadge: false, offer: null, calendar: false,
  });
  const cancelled = g.cancelled || g.lifecycle === "cancelled";
  const ended = g.ended || g.lifecycle === "ended";
  const live = g.live || g.lifecycle === "live";
  const refunded = g.freeAdmission ? "You weren’t charged." : `${g.hasTicket ? "Your ticket is" : "Tickets are"} refunded automatically.`;
  if (cancelled && g.hostNoShow && g.hostNoShowKind === "ended_early") {
    return statement("no_show", "Event cancelled", "The Lynk ended early",
      `The Lynk ended within ${ENDED_EARLY_MIN} minutes of going live and the host didn’t restart it, so the event was cancelled. ${refunded}`);
  }
  if (cancelled && g.hostNoShow) {
    return statement("no_show", "Event cancelled", "The host didn’t start this Lynk",
      `The host didn’t start ${NO_SHOW_TERMS}, so the event was cancelled. ${refunded}`);
  }
  if (cancelled) return statement("cancelled", "Event cancelled", "This event was cancelled", "This Lynk won’t open.");
  if (ended) return statement("ended", "Lynk ended", "This Lynk has ended", "The event is over.");

  // After the start time only the host can open the Lynk; before it, or with
  // no clock yet (server render), say nothing about waiting.
  const start = Date.parse(g.startsAt ?? "");
  const timing = eventLynkStartsInLabel(g.startsAt, now) ??
    (now > 0 && Number.isFinite(start) && now >= start ? "Waiting for the host to start" : "Event Lynk");
  const when = g.startLabel ? `Starts ${g.startLabel}` : null;
  const calendar = !live && !!g.startsAt;
  if (p.signedIn && !g.hasTicket && g.ticketLookupFailed && !g.ticketUnknown) {
    return { ...statement("ticket_error", "Ticket check unavailable", "Check your ticket", "We couldn’t confirm whether this account has a ticket."),
      action: "Check again", actionKind: "retry", when };
  }
  if (p.signedIn && g.ticketUnknown) {
    return { ...statement("checking", "Checking your ticket", timing, "Checking whether you have a ticket for this event."),
      action: "Checking your ticket…", when, loading: true };
  }
  if (p.signedIn && g.hasTicket) {
    if (live) {
      return { ...statement("live", "Live now", "The Lynk is live", "The host has started. Your ticket is your seat."),
        action: p.isOpening ? "Opening Lynk…" : "Join", actionKind: "open", guidance: "Join with the account that holds your ticket.",
        liveBadge: true };
    }
    return { ...statement("upcoming", "You have a ticket", timing, "Your ticket is your seat. You can wait in the Lynk until the host starts."),
      action: p.isOpening ? "Opening Lynk…" : "Enter the waiting room", actionKind: "open",
      guidance: g.freeAdmission ? "Your ticket is free. Sign in with the account that holds it."
        : `If the host doesn’t start ${NO_SHOW_TERMS}, or the Lynk ends in its first ${ENDED_EARLY_MIN} minutes and isn’t restarted within ${EVENT_LYNK_HOST_NO_SHOW_GRACE_MIN}, the event is cancelled and your ticket is refunded automatically.`,
      when, calendar };
  }
  const haveTicket = p.signedIn ? null : "Have a ticket? Sign in";
  if (g.admission?.soldOut) {
    return { ...statement("sold_out", "Sold out", live ? "The Lynk is live" : timing,
      "This Lynk is sold out. Each ticket is a seat, and every seat is taken."),
      when: live ? null : when, secondaryAction: haveTicket, calendar };
  }
  return { ...statement("buy", live ? "Live now" : "Ticket required", live ? "The Lynk is live" : timing,
    live ? "Get a ticket to join now. Each ticket is a seat in the Lynk." : "Get a ticket to join. Each ticket is a seat in the Lynk."),
    action: p.signedIn ? (g.freeAdmission ? "Get a free ticket" : "Get a ticket")
      : (g.freeAdmission ? "Sign in for a free ticket" : "Sign in to get a ticket"),
    actionKind: p.signedIn ? "buy" : "sign_in",
    guidance: g.freeAdmission ? "No payment or subscription required. Sign in before getting a ticket or joining."
      : p.signedIn ? "You pay through this event. You don’t need a Sneaky Lynk subscription."
      : "Tickets belong to an account, so sign in before you pay. You don’t need a Sneaky Lynk subscription.",
    when: live ? null : when, offer: eventLynkOfferLabel(g.admission), liveBadge: live, calendar };
}

const HOST_REFUND_RULE = `Tickets are refunded if you don’t start ${NO_SHOW_TERMS}, or if the Lynk ends in its first ${ENDED_EARLY_MIN} minutes and you don’t restart it within ${EVENT_LYNK_HOST_NO_SHOW_GRACE_MIN}.`;

function hostSchedulePresentation(s: EventLynkHostSchedule, now: number) {
  const start = Date.parse(s.startsAt ?? "");
  const opens = Date.parse(s.opensAt ?? "");
  const tooEarly = now > 0 && Number.isFinite(opens) && now < opens;
  const window = `${EVENT_LYNK_EARLY_START_MIN} minutes before the start time`;
  return {
    title: eventLynkStartsInLabel(s.startsAt, now) ??
      (now > 0 && Number.isFinite(start) && now >= start ? "Your start time has passed" : "Bring your event together"),
    when: s.startLabel ? `Starts ${s.startLabel}` : null,
    description: tooEarly || now <= 0
      ? `You and accepted admin or editor co-organizers can start from ${s.opensLabel ? `${s.opensLabel}, ${window}` : window}.`
      : "You and accepted admin or editor co-organizers can start it now.",
    guidance: HOST_REFUND_RULE,
    tooEarly,
    calendar: !!s.startsAt,
  };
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
    actionKind: "open" as EventLynkActionKind,
    when: null as string | null,
    secondaryAction: null as string | null,
    liveBadge: live,
    showGuidance: !terminal,
    offer: null as string | null,
    calendar: false,
  };
  if (host && p.schedule && !terminal && !live) {
    const h = hostSchedulePresentation(p.schedule, now);
    return {
      ...base, title: h.title, when: h.when, description: h.description, guidance: h.guidance, calendar: h.calendar,
      disabled: base.disabled || h.tooEarly,
    };
  }
  if (!host && !p.guest && p.eventUnavailable) {
    const cancelled = p.eventUnavailable === "cancelled";
    return {
      ...base,
      guestState: p.eventUnavailable,
      badge: cancelled ? "Event cancelled" : "Event ended",
      title: cancelled ? "This event was cancelled" : "This event has ended",
      description: "This event’s Lynk is no longer available.",
      action: null,
      actionKind: "none" as const,
      guidance: null,
      showGuidance: false,
      disabled: true,
    };
  }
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
    offer: g.offer,
    calendar: g.calendar,
    showGuidance: g.guidance !== null,
    disabled: p.isOpening || g.loading || g.actionKind === "none",
  };
}

export function eventLynkWaitingLabel(count: number) {
  return count === 0 ? "No one waiting yet" : `${count} ${count === 1 ? "person" : "people"} waiting`;
}
