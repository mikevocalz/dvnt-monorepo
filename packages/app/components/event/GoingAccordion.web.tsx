"use client";

import { canShowEventAttendees, type AttendanceEventSource } from "@dvnt/app/lib/events/event-attendee-visibility";
import { useCallback, useEffect } from "react";
import { create } from "zustand";
import { Lock, ChevronDown } from "lucide-react";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import {
  selectAttendees,
  useEventAttendeesStore,
} from "@dvnt/app/lib/stores/event-attendees-store";
import { hasMoreAttendees } from "@dvnt/app/lib/events/attendee-page";

/**
 * Web port of `../deviant/src/events/ui/GoingAccordion.tsx` — the existing
 * attendee row. Faithful: purple-tinted container, 30px rounded-square (r7) face
 * pile + "N going" + chevron, expandable 5-col grid of 44px (r10) avatar tiles.
 * Logged-out → 3 frosted tiles + Lock + "Sign in to see who's going" (the login
 * tease), never identities. BlurView → CSS backdrop-filter on web.
 */
export interface EventAttendee {
  id: string;
  username?: string;
  avatar?: string | null;
  initials?: string | null;
  color?: string | null;
}

const AVATAR_RADIUS = 10;
const COLS = 5;

// Per-instance expand state (the native uses event-detail-screen-store; web
// keeps it local + Zustand-always).
const useExpandStore = create<{ open: Record<string, boolean>; toggle: (id: string) => void }>((s) => ({
  open: {},
  toggle: (id) => s((p) => ({ open: { ...p.open, [id]: !p.open[id] } })),
}));

export interface GoingAccordionProps {
  event: AttendanceEventSource;
  /** Stable id (event id) for the expand state. */
  id: string;
  attendees: EventAttendee[];
  totalCount?: number;
  /** Logged-out → blurred tease. Overridable; defaults to the auth store. */
  isLoggedIn?: boolean;
  restricted?: boolean;
  onAttendeePress?: (a: EventAttendee) => void;
  onRequireAuth?: () => void;
  /** Enables paging past the 20 the detail RPC ships. Omit -> static list. */
  eventId?: string;
  /** Kept for API compatibility; the server enforces viewer access. */
  visibility?: unknown;
}

function Tile({ a, size }: { a: EventAttendee; size: number }) {
  return a.avatar ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={a.avatar} alt="" style={{ width: size, height: size, borderRadius: AVATAR_RADIUS, objectFit: "cover" }} />
  ) : (
    <span
      style={{
        width: size, height: size, borderRadius: AVATAR_RADIUS, background: a.color || "#4B2D7F",
        display: "flex", alignItems: "center", justifyContent: "center",
        color: "#fff", fontSize: size * 0.32, fontWeight: 700,
      }}
    >
      {a.initials || a.username?.charAt(0)?.toUpperCase() || "?"}
    </span>
  );
}

export function GoingAccordion(props: GoingAccordionProps) {
  const allowed = canShowEventAttendees(props.event);
  const setAllowed = useEventAttendeesStore((s) => s.setAllowed);
  useEffect(() => { if (props.eventId) setAllowed(props.eventId, allowed); }, [props.eventId, allowed, setAllowed]);
  return allowed ? <VisibleGoingAccordion {...props} /> : null;
}

function VisibleGoingAccordion({ event, id, attendees, totalCount, isLoggedIn, restricted, onAttendeePress, onRequireAuth, eventId, visibility }: GoingAccordionProps) {
  const authed = useAuthStore((s) => s.isAuthenticated);
  const loggedIn = (isLoggedIn ?? authed) && !restricted;
  const expanded = useExpandStore((s) => !!s.open[id]);
  const toggle = useExpandStore((s) => s.toggle);

  // Same store the native accordion pages through, so both platforms reach the
  // same end of the same list. `attendees` is only the first screenful the
  // detail RPC ships; without an eventId the prop stands alone.
  const paged = useEventAttendeesStore(selectAttendees(eventId ?? ""));
  const seed = useEventAttendeesStore((s) => s.seed);
  const loadMore = useEventAttendeesStore((s) => s.loadMore);
  useEffect(() => {
    if (eventId) seed(eventId, attendees, event);
  }, [eventId, attendees, seed, event]);
  const rows = eventId ? (attendees.length > 0 ? paged.rows : []) : attendees;
  const preview = rows.slice(0, 4);
  const canLoadMore =
    attendees.length > 0 && !!eventId &&
    hasMoreAttendees({ loaded: rows.length, totalCount, lastPageSize: paged.lastPageSize });
  const onScroll = useCallback(
    (ev: React.UIEvent<HTMLDivElement>) => {
      if (!loggedIn || !eventId || !canLoadMore || paged.loading || paged.error) return;
      const el = ev.currentTarget;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 120) {
        void loadMore(eventId, visibility, event);
      }
    },
    [loggedIn, eventId, canLoadMore, paged.loading, paged.error, loadMore, visibility, event],
  );

  // Paging cannot wait for a scroll that will never happen. The detail RPC
  // seeds 20 avatars; at five columns that is four rows, nowhere near the
  // panel's 600px, so the container does not overflow, onScroll never fires
  // and the list stays at 20 forever — visibly "only showing some", with no
  // way to reach the rest. Fetch while the panel is open and short, and the
  // scroll handler takes over once there is something to scroll.
  //
  // ponytail: one page per effect pass rather than a while-loop. Each fetch
  // grows rows, which re-runs this, so it walks to the end on its own and a
  // failed request stops it instead of spinning.
  useEffect(() => {
    if (!loggedIn || !expanded || !eventId || !canLoadMore || paged.loading || paged.error) return;
    void loadMore(eventId, visibility, event);
  }, [loggedIn, expanded, eventId, canLoadMore, paged.loading, paged.error, loadMore, visibility, event]);

  const container: React.CSSProperties = {
    background: "rgba(138,64,207,0.08)",
    borderRadius: 16,
    border: "1px solid rgba(138,64,207,0.15)",
    padding: 14,
    overflow: "hidden",
  };

  if (!loggedIn) {
    return (
      <div style={container}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {preview.slice(0, 3).map((a, i) => (
            <span
              key={a.id}
              style={{
                position: "relative", width: 30, height: 30, borderRadius: 7, overflow: "hidden",
                marginLeft: i > 0 ? -8 : 0, background: "rgba(8,10,18,0.4)",
                backdropFilter: "blur(6px)", WebkitBackdropFilter: "blur(6px)",
              }}
            >
              {a.avatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={a.avatar} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", borderRadius: 7, objectFit: "cover", opacity: 0.3 }} />
              ) : null}
            </span>
          ))}
          <button
            onClick={onRequireAuth}
            style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: 8, background: "transparent", border: 0, cursor: "pointer" }}
          >
            <Lock size={13} color="rgba(255,255,255,0.4)" />
            <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 13 }}>Sign in to see who&apos;s going</span>
          </button>
        </div>
      </div>
    );
  }

  // An empty authorized roster can mean guest-only tickets, not just denied
  // access. Do not infer that this viewer is not going from an empty result.
  if (rows.length === 0 && totalCount != null && totalCount > 0) {
    return (
      <div style={container}>
        <div style={{ textAlign: "left" }}>
          <span style={{ color: "rgba(255,255,255,0.7)", fontSize: 14 }}>
            {totalCount == null ? "Member profiles" : <><span style={{ color: "#fff", fontWeight: 700 }}>{totalCount}</span> going</>}
          </span>
          <span style={{ display: "block", color: "rgba(255,255,255,0.35)", fontSize: 11, marginTop: 1 }}>
            No member profiles available. Profiles are only shown to attendees and hosts; guest or additional tickets may not have a profile.
          </span>
        </div>
      </div>
    );
  }

  return (
    <div style={container}>
      <button aria-expanded={expanded} onClick={() => toggle(id)} style={{ display: "flex", alignItems: "center", width: "100%", background: "transparent", border: 0, cursor: "pointer", padding: 0 }}>
        <span style={{ display: "flex" }}>
          {preview.map((a, i) => (
            <span key={a.id} style={{ marginLeft: i === 0 ? 0 : -8, borderRadius: 7, border: "2px solid #000", overflow: "hidden", zIndex: 10 - i, display: "block" }}>
              <Tile a={a} size={30} />
            </span>
          ))}
        </span>
        <span style={{ flex: 1, marginLeft: 12, textAlign: "left" }}>
          <span style={{ color: "rgba(255,255,255,0.7)", fontSize: 14 }}>
            {totalCount == null ? "Member profiles" : <><span style={{ color: "#fff", fontWeight: 700 }}>{totalCount}</span> going</>}
          </span>
          {attendees.length > 0 && !expanded ? (
            <span style={{ display: "block", color: "rgba(255,255,255,0.35)", fontSize: 11, marginTop: 1 }}>Tap to see member profiles</span>
          ) : null}
        </span>
        <ChevronDown size={18} color="rgba(255,255,255,0.5)" style={{ transform: expanded ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 280ms cubic-bezier(0.22,1,0.36,1)" }} />
      </button>

      <div
        aria-hidden={!expanded}
        inert={!expanded}
        onScroll={onScroll}
        style={{
          maxHeight: expanded ? 600 : 0,
          opacity: expanded ? 1 : 0,
          // Collapsed clips for the animation; expanded scrolls. It used to be
          // overflow:hidden in both states, so past ~600px of grid the rest of
          // the list was simply unreachable.
          overflowY: expanded ? "auto" : "hidden",
          overflowX: "hidden",
          // Don't hand the scroll to the page when this list bottoms out.
          overscrollBehavior: "contain",
          transition: "max-height 280ms cubic-bezier(0.22,1,0.36,1), opacity 280ms",
          marginTop: expanded ? 14 : 0,
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          {rows.map((a) => (
            <button
              key={a.id}
              onClick={() => onAttendeePress?.(a)}
              style={{ width: `calc(${100 / COLS}% - 8px)`, display: "flex", flexDirection: "column", alignItems: "center", gap: 4, background: "transparent", border: 0, cursor: "pointer" }}
            >
              <Tile a={a} size={44} />
              {a.username ? <span style={{ color: "rgba(255,255,255,0.55)", fontSize: 10, fontWeight: 500, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.username}</span> : null}
            </button>
          ))}
        </div>
        {totalCount != null ? <p style={{ color: "rgba(255,255,255,0.6)", fontSize: 12, margin: "12px 0 0" }}>
          {rows.length} member profile{rows.length === 1 ? "" : "s"} shown
        </p> : null}
        {totalCount != null && totalCount > rows.length ? (
          <p style={{ color: "rgba(255,255,255,0.5)", fontSize: 12, lineHeight: 1.5, margin: "4px 0 0" }}>
            Only available member profiles are shown. Attendance counts tickets and RSVPs; guest and additional tickets may not have a member profile.
          </p>
        ) : null}
        {paged.loading ? (
          <p role="status" style={{ color: "rgba(255,255,255,0.5)", fontSize: 12, textAlign: "center", padding: "12px 0", margin: 0 }}>
            Loading member profiles…
          </p>
        ) : paged.error && eventId ? (
          <div role="status" style={{ color: "rgba(255,255,255,0.7)", fontSize: 12, marginTop: 12 }}>
            Couldn&apos;t load more member profiles.{" "}
            <button onClick={() => void loadMore(eventId, visibility, event)} style={{ color: "#fff", background: "transparent", border: 0, padding: "8px 4px", textDecoration: "underline", cursor: "pointer" }}>
              Try again
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
