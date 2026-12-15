/**
 * How old a persisted query may be and still be restored on a cold start.
 *
 * One age for the whole snapshot cannot serve both goals of the persisted
 * cache. Instant-boot content (messages, stories, profile, events) must be
 * short-lived: it is private, and half an hour is already generous. A ticket
 * has to survive from purchase to the door, which is days, often with no
 * signal when it is finally opened. With a single 30-minute limit the whole
 * snapshot, tickets included, was discarded on almost every real cold start.
 *
 * So the limit is per query:
 *  - the holder's OWN passes are kept for a long window, measured from when
 *    that query's data was actually fetched;
 *  - everything else keeps exactly the old rule: restored only while the
 *    snapshot as a whole is under 30 minutes old.
 *
 * NOT here (honest scope): organizer rosters, ticket types and financials are
 * other people's data and stay on the short rule. A cached pass is not proof
 * of entry: the scan is still verified server-side.
 */

/** The previous single limit; still the limit for everything but own passes. */
export const SESSION_RESTORE_MAX_AGE_MS = 30 * 60 * 1000;

/** How long the holder's own passes survive without a successful refresh. */
export const HOLDER_TICKET_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * `["tickets", viewerId, "mine"]` and `["tickets", viewerId, "event", ...]`.
 * Rosters, types and financials put a literal in the second position and an
 * event id in the third, so they never match.
 */
export function isHolderTicketKey(queryKey: readonly unknown[] | undefined): boolean {
  if (!queryKey || queryKey[0] !== "tickets") return false;
  return queryKey[2] === "mine" || queryKey[2] === "event";
}

interface PersistedQuery {
  queryKey?: readonly unknown[];
  state?: { dataUpdatedAt?: unknown };
}

export interface PersistedSnapshot<Q extends PersistedQuery = PersistedQuery> {
  timestamp?: unknown;
  clientState?: { queries?: Q[] };
}

const age = (since: unknown, now: number): number =>
  typeof since === "number" && Number.isFinite(since) ? now - since : Number.POSITIVE_INFINITY;

/** Drop what is too old to restore. An unreadable age counts as too old. */
export function dropExpiredQueries<S extends PersistedSnapshot>(snapshot: S, now: number): S {
  const queries = snapshot?.clientState?.queries;
  if (!queries) return snapshot;
  const sessionExpired = age(snapshot.timestamp, now) > SESSION_RESTORE_MAX_AGE_MS;
  return {
    ...snapshot,
    clientState: {
      ...snapshot.clientState,
      queries: queries.filter((query) =>
        isHolderTicketKey(query.queryKey)
          ? age(query.state?.dataUpdatedAt, now) <= HOLDER_TICKET_MAX_AGE_MS
          : !sessionExpired),
    },
  };
}
