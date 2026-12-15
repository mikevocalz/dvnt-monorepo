import { protectedPostMediaEnabled } from "./media/post-media-delivery";
/**
 * TanStack Query Persistence — MMKV-backed
 *
 * Persists whitelisted query cache entries to MMKV so cold starts
 * render instantly from the last known good data.
 *
 * Only CRITICAL queries are persisted to avoid bloating storage:
 * - Feed first page
 * - Unread message counts
 * - My profile
 * - Notification badges
 * - Conversations list
 * - Notifications list
 *
 * Architecture:
 * 1. On write: filter dehydrated cache to whitelisted keys, serialize to MMKV
 * 2. On read: deserialize from MMKV, return to TanStack Query hydration
 * 3. On restore, age is judged per query (query-persistence-ages.ts): the
 *    holder's own passes survive for days so the door flow works cold and
 *    offline; everything else is restored only from a snapshot under 30 min old
 *
 * See: .windsurf/workflows/no-waterfall-rules.md
 */

import { Platform } from "react-native";
import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import { createMMKV } from "react-native-mmkv";
import { HOLDER_TICKET_MAX_AGE_MS, dropExpiredQueries } from "./query-persistence-ages";

// Dedicated MMKV instance for query cache (separate from Zustand stores)
let queryMmkv: ReturnType<typeof createMMKV> | null = null;

try {
  if (Platform.OS !== "web") {
    queryMmkv = createMMKV({ id: "dvnt-query-cache" });
  }
} catch (error) {
  console.error("[QueryPersistence] Failed to initialize MMKV:", error);
}

/**
 * Query key prefixes that should be persisted across app launches.
 * Keep this list tight — only data needed for instant boot.
 */
const PERSISTED_KEY_PREFIXES = [
  // Post payloads and activity previews must be reauthorized after every launch.
  "stories", // stories bar (above the fold — must render instantly)
  "messages", // unread counts, conversations, filtered inbox
  "profile", // my profile
  "badges", // notification badges
  "events", // events list, my events, liked events
  "tickets", // holder tickets + QR payloads (ticketKeys.all=["tickets"]) — WS-8 door flow must work cold/offline; refreshed by the WS-11 ticket-freshness background job
];

/**
 * Check if a query key should be persisted.
 * Keys are arrays like ["posts", "feed", "infinite"] or ["messages", "unreadCount", "11"]
 */
function shouldPersistQuery(queryKey: readonly unknown[]): boolean {
  if (!queryKey || queryKey.length === 0) return false;
  const prefix = String(queryKey[0]);
  if (prefix === "events" && queryKey.includes("home-feed-spicy")) return false;
  // These families can contain embedded post snapshots. Leases are memory-only.
  if (protectedPostMediaEnabled() && ["profile", "messages", "stories"].includes(prefix)) return false;
  return PERSISTED_KEY_PREFIXES.includes(prefix);
}

/**
 * Filter the dehydrated client state to only include whitelisted queries.
 * This runs on every persist cycle — keeps MMKV storage lean.
 */
function filterPersistedClient(dehydratedState: any): any {
  if (!dehydratedState?.clientState?.queries) return dehydratedState;

  const filtered = {
    ...dehydratedState,
    clientState: {
      ...dehydratedState.clientState,
      queries: dehydratedState.clientState.queries.filter((q: any) =>
        shouldPersistQuery(q.queryKey),
      ),
      // Don't persist mutations
      mutations: [],
    },
  };

  return filtered;
}

const STORAGE_KEY = "dvnt-tanstack-query-cache";

/**
 * MMKV-backed sync storage adapter for TanStack Query persister.
 * Falls back to no-op on web or if MMKV fails.
 */
const mmkvStorage = {
  getItem: (key: string): string | null => {
    try {
      if (!queryMmkv) return null;
      return queryMmkv.getString(key) ?? null;
    } catch {
      return null;
    }
  },
  setItem: (key: string, value: string): void => {
    try {
      if (queryMmkv) {
        queryMmkv.set(key, value);
      }
    } catch (error) {
      console.error("[QueryPersistence] setItem error:", error);
    }
  },
  removeItem: (key: string): void => {
    try {
      if (queryMmkv) {
        queryMmkv.remove(key);
      }
    } catch (error) {
      console.error("[QueryPersistence] removeItem error:", error);
    }
  },
};

/**
 * Sync persister — MMKV is synchronous so cache restoration is instant.
 * Restore drops whatever is past its own age limit; saving never does, since
 * a snapshot being written is by definition current.
 */
export const queryPersister = createSyncStoragePersister({
  storage: mmkvStorage,
  key: STORAGE_KEY,
  throttleTime: 2000, // Batch writes: persist at most once per 2s
  deserialize: (raw) =>
    dropExpiredQueries(filterPersistedClient(JSON.parse(raw)), Date.now()),
  serialize: (data) => {
    const filtered = filterPersistedClient(data);
    return JSON.stringify(filtered);
  },
});

/**
 * persistOptions to pass to PersistQueryClientProvider.
 * maxAge is the longest any entry may live (the holder's passes). It only
 * decides whether the snapshot is opened at all; the per-query rule in
 * `deserialize` is what keeps private content on its 30-minute limit.
 */
export const persistOptions = {
  persister: queryPersister,
  maxAge: HOLDER_TICKET_MAX_AGE_MS,
  buster: "v13", // v13: evict post payloads predating per-viewer follow authorization
};

/**
 * OTA Update Detector — Auto-clear cache when new OTA is detected
 * Prevents crashes from stale/incompatible persisted cache after updates
 */
const OTA_VERSION_KEY = "dvnt-ota-version";

/**
 * Check if this is a new OTA update and clear cache if so.
 * Call this early in app boot before QueryClient is created.
 */
export function checkAndClearCacheOnOTAUpdate(): void {
  try {
    if (!queryMmkv) return;

    const previousVersion = queryMmkv.getString(OTA_VERSION_KEY);
    const currentVersion = "v13"; // Must match buster version

    if (previousVersion !== currentVersion) {
      console.log(
        `[QueryPersistence] OTA update detected: ${previousVersion} → ${currentVersion}`,
      );
      console.log(
        "[QueryPersistence] Clearing persisted cache to prevent crashes",
      );

      // Clear the query cache
      mmkvStorage.removeItem(STORAGE_KEY);

      // Store new version
      queryMmkv.set(OTA_VERSION_KEY, currentVersion);
    }
  } catch (error) {
    console.error("[QueryPersistence] OTA check error:", error);
  }
}
export function clearPersistedQueryCache(): void {
  console.log("[QueryPersistence] Clearing persisted query cache");
  try {
    mmkvStorage.removeItem(STORAGE_KEY);
  } catch (error) {
    console.error("[QueryPersistence] Clear error:", error);
  }
}
