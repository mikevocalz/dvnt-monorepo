/**
 * Pure updates behind `room-view-store.ts`, kept apart so `node --test` can
 * run them without the MMKV storage the store persists to.
 */
import { DEFAULT_VIEW_PREFS, type ViewPrefs } from "../ui/room-stage-model.ts";

/** Merge one user's change; returns the same record when nothing changed. */
export function setPrefs(
  byUser: Readonly<Record<string, ViewPrefs>>,
  userId: string,
  change: Partial<ViewPrefs>,
): Record<string, ViewPrefs> {
  if (!userId) return byUser as Record<string, ViewPrefs>;
  const current = byUser[userId] ?? DEFAULT_VIEW_PREFS;
  const next = { ...current, ...change };
  const same = (Object.keys(next) as Array<keyof ViewPrefs>).every((key) => next[key] === current[key]);
  if (same && byUser[userId]) return byUser as Record<string, ViewPrefs>;
  return { ...byUser, [userId]: next };
}

/** Pin or unpin; the newest pin wins once `limit` is reached. */
export function pinPerson(pins: readonly string[], id: string, limit: number): string[] {
  if (pins.includes(id)) return pins.filter((pin) => pin !== id);
  return [...pins, id].slice(-Math.max(1, limit));
}
