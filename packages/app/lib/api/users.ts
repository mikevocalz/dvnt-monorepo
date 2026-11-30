import { readEffectiveProfilePrivacy } from "@dvnt/app/lib/profile/effective-profile-privacy";
import { supabase } from "../supabase/client";
import { DB } from "../supabase/db-map";
import { getCurrentUserId, getCurrentUserIdSync } from "./auth-helper";
import { updateProfilePrivileged } from "../supabase/privileged";
import {
  requireBetterAuthToken,
  getCurrentUserRow,
  ownEmailFor,
} from "../auth/identity";
import { invokeEdge } from "./invoke-edge";
import { getOwnFollowRelationships } from "./follow-relationships";
import { getFollowIdentity } from "../auth/follow-identity";
import {
  buildUserSearchFilters,
  userDisplayName,
} from "./user-search-query";
import {
  isEditorialAccount,
  normalizeZodiacSign,
  type ZodiacSign,
} from "../posts/editorial-post";
import { excludeEditorialAccounts } from "../profile/editorial-discovery";

/**
 * Did PostgREST reject our credentials (as opposed to failing for a real
 * reason)? A bridged JWT that has expired comes back as 401 / PGRST301, and the
 * right response is to drop it and retry as anon — not to surface an empty list.
 */
function isAuthRejection(error: unknown): boolean {
  const e = error as { code?: string; status?: number; message?: string };
  if (!e) return false;
  if (e.status === 401 || e.code === "PGRST301" || e.code === "401") return true;
  return /jwt|token/i.test(e.message ?? "") && /expired|invalid/i.test(e.message ?? "");
}

function normalizeUserLinks(value: unknown): string[] {
  const sanitize = (items: unknown[]) =>
    items
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);

  if (Array.isArray(value)) {
    return sanitize(value);
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];

    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return sanitize(parsed);
      }
    } catch {
      return [trimmed];
    }
  }

  return [];
}

async function getViewerIdForRelationshipChecks(): Promise<number | null> {
  const viewerId = getCurrentUserIdSync();
  if (viewerId) return viewerId;

  const viewerRow = await getCurrentUserRow();
  return viewerRow?.id ?? null;
}

async function getFollowRelationship(viewerId: number | null, targetId: number) {
  if (!viewerId || !targetId || String(viewerId) === String(targetId)) {
    return { isFollowing: false, followsYou: false };
  }
  try {
    const identity = getFollowIdentity();
    if (!identity || String(viewerId) !== identity.viewerId) throw new Error("Account changed");
    const [relationship] = await getOwnFollowRelationships([targetId], identity);
    if (!relationship || relationship.targetId !== targetId) throw new Error("Missing relationship");
    return { isFollowing: relationship.isFollowing, followsYou: relationship.followsYou };
  } catch {
    throw Object.assign(new Error("Could not verify follow relationships. Please retry."), { name: "FollowRelationshipUnavailable" });
  }
}

type BetterAuthUserRow = {
  id: string;
  name: string | null;
  image: string | null;
  username: string | null;
  createdAt: string | null;
};

async function getBetterAuthUserById(
  authId: string | null | undefined,
): Promise<BetterAuthUserRow | null> {
  if (!authId) return null;

  const { data, error } = await supabase
    .from("user")
    .select("id, name, image, username, createdAt")
    .eq("id", authId)
    .maybeSingle();

  if (error) {
    console.error("[Users] getBetterAuthUserById error:", error);
    return null;
  }

  return (data as BetterAuthUserRow | null) ?? null;
}

function buildDisplayNameParts(displayName: string | null | undefined) {
  const trimmed = (displayName || "").trim();
  return {
    fullName: trimmed,
    firstName: trimmed.split(" ")[0] || "",
    lastName: trimmed.split(" ").slice(1).join(" ") || "",
  };
}

async function getLiveProfileCounts(targetUserId: number | null | undefined) {
  if (!targetUserId || !Number.isFinite(targetUserId)) return null;
  // Counts remain public profile metadata. Counting RLS-filtered relationship
  // rows would incorrectly show zero or partial counts to nonfollowers.
  const { data, error } = await supabase
    .from(DB.users.table)
    .select(`${DB.users.followersCount}, ${DB.users.followingCount}, ${DB.users.postsCount}`)
    .eq(DB.users.id, targetUserId)
    .maybeSingle();
  if (error || !data) return null;
  return {
    followersCount: Number(data[DB.users.followersCount]) || 0,
    followingCount: Number(data[DB.users.followingCount]) || 0,
    postsCount: Number(data[DB.users.postsCount]) || 0,
  };
}

// ─── Editorial account guardrails ────────────────────────────────────
//
// Editorial accounts are content surfaces, not members. They never count as
// members, never appear in discovery, and cannot participate in member to
// member interactions in either direction. These helpers are the client side
// contract; server enforcement lives in edge functions and RLS, which are
// outside the files this change owns.

/** Interactions an editorial account can never initiate or receive. */
export type EditorialInteractionKind =
  | "dm"
  | "call"
  | "sneaky_lynk"
  | "ticket"
  | "subscription";

export const EDITORIAL_INTERACTION_KINDS: readonly EditorialInteractionKind[] = [
  "dm",
  "call",
  "sneaky_lynk",
  "ticket",
  "subscription",
];

/**
 * True when the interaction must be blocked because either side is an
 * editorial account. Anything missing an explicit editorial marker is
 * treated as a member, never guessed.
 */
export function isEditorialInteractionBlocked(
  initiator: unknown,
  target: unknown,
): boolean {
  return isEditorialAccount(initiator) || isEditorialAccount(target);
}

/**
 * Throws when either side is editorial. API paths for DMs, calls, Sneaky
 * Lynk, tickets and subscriptions call this before initiating so a blocked
 * attempt fails loudly at the seam rather than reaching the server.
 */
export function assertEditorialInteractionAllowed(
  kind: EditorialInteractionKind,
  initiator: unknown,
  target: unknown,
): void {
  if (isEditorialInteractionBlocked(initiator, target)) {
    throw Object.assign(
      new Error(`Editorial accounts cannot send or receive ${kind} interactions.`),
      { name: "EditorialInteractionBlocked", kind },
    );
  }
}

function normalizeInteractionUserId(userId: string | number | null | undefined): number | null {
  const value = Number(userId);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/**
 * Batch read of users.account_kind for integer user ids. Returns a map keyed
 * by stringified id. Rows that are missing or unreadable simply have no
 * entry; callers treat an absent entry as a member, because editorial rows
 * are always explicitly marked by the migration backfill.
 */
export async function getAccountKindsById(
  userIds: ReadonlyArray<string | number | null | undefined>,
): Promise<Record<string, string>> {
  const ids = [
    ...new Set(
      userIds
        .map(normalizeInteractionUserId)
        .filter((id): id is number => id !== null),
    ),
  ];
  if (ids.length === 0) return {};

  const { data, error } = await supabase
    .from(DB.users.table)
    .select(`${DB.users.id}, account_kind`)
    .in(DB.users.id, ids);

  if (error) {
    console.error("[Users] getAccountKindsById error:", error);
    return {};
  }

  const kinds: Record<string, string> = {};
  for (const row of (data as any[]) ?? []) {
    const kind = row?.account_kind;
    if (typeof kind === "string" && kind.trim()) {
      kinds[String(row[DB.users.id])] = kind.trim();
    }
  }
  return kinds;
}

/**
 * Async guard for API paths that only hold user ids. Resolves account_kind
 * for both sides, then applies the same block as the pure guard. Editorial
 * rows always carry the marker, so an id with no row or no kind is a member.
 */
export async function assertEditorialInteractionAllowedById(
  kind: EditorialInteractionKind,
  initiatorId: string | number | null | undefined,
  targetId: string | number | null | undefined,
): Promise<void> {
  const kinds = await getAccountKindsById([initiatorId, targetId]);
  const kindOf = (id: string | number | null | undefined) => {
    const normalized = normalizeInteractionUserId(id);
    if (normalized === null) return undefined;
    const value = kinds[String(normalized)];
    return value ? { account_kind: value } : undefined;
  };
  assertEditorialInteractionAllowed(kind, kindOf(initiatorId), kindOf(targetId));
}

/**
 * Validate an opt-in zodiac sign update. Returns the normalized sign, or
 * null when the member clears it. Throws on anything else: the sign is only
 * ever chosen explicitly by the member and is never derived from a date of
 * birth or an ID scan, so there is no valid input outside the twelve signs.
 */
export function validateZodiacSignInput(value: unknown): ZodiacSign | null {
  if (value === null || value === undefined) return null;
  const sign = normalizeZodiacSign(value);
  if (!sign) {
    throw Object.assign(new Error("Choose a valid zodiac sign or clear it."), {
      name: "InvalidZodiacSign",
    });
  }
  return sign;
}

export const usersApi = {
  /**
   * Get user profile by username
   */
  async getProfileByUsername(username: string) {
    try {
      if (!username) return null;

      const currentUserId = await getViewerIdForRelationshipChecks();

      // No gender, sexuality or event_audience: this serves the signed-out
      // public profile too, and anon cannot read them (20261003150500), so
      // selecting one fails the whole request. No profile screen shows them.
      // Fire user fetch + follow check in parallel (no waterfall)
      const userFetch = supabase
        .from(DB.users.table)
        .select(
          `
          ${DB.users.id},
          ${DB.users.authId},
          ${DB.users.username},
          ${DB.users.firstName},
          ${DB.users.lastName},
          ${DB.users.bio},
          ${DB.users.location},
          ${DB.users.website},
          ${DB.users.links},
          ${DB.users.pronouns},
          ${DB.users.verified},
          ${DB.users.followersCount},
          ${DB.users.followingCount},
          ${DB.users.postsCount},
          ${DB.users.isPrivate},
          ${DB.users.createdAt},
          avatar:${DB.users.avatarId}(url)
        `,
        )
        .eq(DB.users.username, username)
        .single();

      const [{ data, error }] = await Promise.all([userFetch]);

      if (error && error.code !== "PGRST116") {
        throw Object.assign(new Error("Could not verify profile privacy. Please retry."), { name: "ProfilePrivacyUnavailable" });
      }

      if (data) {
        const targetUserId = data[DB.users.id];
        const authId = data[DB.users.authId];
        const dbAvatar =
          (data.avatar as any)?.url || (data.avatar as any)?.[0]?.url || "";
        const [betterAuthUser, liveCounts, { isFollowing, followsYou }, isPrivate] = await Promise.all([
          !dbAvatar && authId ? getBetterAuthUserById(authId) : null,
          getLiveProfileCounts(targetUserId),
          getFollowRelationship(currentUserId, targetUserId),
          readEffectiveProfilePrivacy(supabase, Number(targetUserId)),
        ]);
        const displayNameParts = buildDisplayNameParts(betterAuthUser?.name);
        const resolvedUsername =
          data[DB.users.username] || betterAuthUser?.username || username;


        return {
          id: String(targetUserId),
          authId,
          username: resolvedUsername,
          email: ownEmailFor({ authId: data[DB.users.authId], id: data[DB.users.id] }),
          firstName: data[DB.users.firstName] || displayNameParts.firstName,
          lastName: data[DB.users.lastName] || displayNameParts.lastName,
          name:
            data[DB.users.firstName] ||
            displayNameParts.fullName ||
            resolvedUsername,
          bio: data[DB.users.bio] || "",
          location: data[DB.users.location],
          website: data[DB.users.website] || "",
          links: normalizeUserLinks(data[DB.users.links]),
          pronouns: data[DB.users.pronouns] || "",
          avatar: dbAvatar || betterAuthUser?.image || "",
          verified: data[DB.users.verified] || false,
          followersCount:
            (liveCounts?.followersCount ??
              Number(data[DB.users.followersCount])) ||
            0,
          followingCount:
            (liveCounts?.followingCount ??
              Number(data[DB.users.followingCount])) ||
            0,
          postsCount:
            (liveCounts?.postsCount ?? Number(data[DB.users.postsCount])) || 0,
          isPrivate,
          isFollowing,
          followsYou,
          createdAt: data[DB.users.createdAt],
        };
      }

      // Fallback: Better Auth `user` table by username (single indexed query)
      const { data: baUser } = await supabase
        .from("user")
        .select("id, name, image, username, createdAt")
        .eq("username", username)
        .maybeSingle();

      if (baUser) {
        // Re-check by auth_id so freshly provisioned users do not fall back to
        // a stale auth-only shape when the username in `users` differs or lags.
        const authProfile = await usersApi.getProfileByAuthUserId(baUser.id);
        if (authProfile) {
          return {
            ...authProfile,
            username: authProfile.username || baUser.username || username,
            avatar: authProfile.avatar || baUser.image || "",
          };
        }
      }

      return null;
    } catch (error) {
      if (error instanceof Error && error.name === "FollowRelationshipUnavailable") throw error;
      if (error instanceof Error && error.name === "ProfilePrivacyUnavailable") throw error;
      console.error("[Users] getProfileByUsername error:", error);
      return null;
    }
  },

  /**
   * Get user profile by ID (supports both integer ID and UUID auth_id)
   */
  async getProfileById(userId: string) {
    try {
      console.log("[Users] getProfileById:", userId);

      if (!userId) return null;
      const currentUserId = await getViewerIdForRelationshipChecks();

      // Determine if userId is a numeric integer ID or a string auth_id
      // Better Auth IDs are non-numeric strings (no dashes); integer IDs are all digits
      const isNumericId = /^\d+$/.test(userId);

      const { data, error } = await supabase
        .from(DB.users.table)
        .select(
          `
          ${DB.users.id},
          ${DB.users.authId},
          ${DB.users.username},
          ${DB.users.firstName},
          ${DB.users.lastName},
          ${DB.users.bio},
          ${DB.users.location},
          ${DB.users.website},
          ${DB.users.links},
          ${DB.users.pronouns},
          ${DB.users.verified},
          ${DB.users.followersCount},
          ${DB.users.followingCount},
          ${DB.users.postsCount},
          ${DB.users.isPrivate},
          ${DB.users.createdAt},
          avatar:${DB.users.avatarId}(url)
        `,
        )
        .eq(
          isNumericId ? DB.users.id : DB.users.authId,
          isNumericId ? parseInt(userId) : userId,
        )
        .single();

      if (error) {
        console.error("[Users] getProfileById error:", error);
        return null;
      }

      const authId = data[DB.users.authId];
      const dbAvatar =
        (data.avatar as any)?.url || (data.avatar as any)?.[0]?.url || "";
      const [betterAuthUser, liveCounts, { isFollowing, followsYou }, isPrivate] = await Promise.all([
        !dbAvatar && authId ? getBetterAuthUserById(authId) : null,
        getLiveProfileCounts(data[DB.users.id]),
        getFollowRelationship(currentUserId, data[DB.users.id]),
        readEffectiveProfilePrivacy(supabase, Number(data[DB.users.id])),
      ]);
      const displayNameParts = buildDisplayNameParts(betterAuthUser?.name);
      const resolvedUsername =
        data[DB.users.username] || betterAuthUser?.username || "";

      return {
        id: String(data[DB.users.id]),
        authId,
        username: resolvedUsername,
        email: ownEmailFor({ authId: data[DB.users.authId], id: data[DB.users.id] }),
        firstName: data[DB.users.firstName] || displayNameParts.firstName,
        lastName: data[DB.users.lastName] || displayNameParts.lastName,
        name:
          data[DB.users.firstName] ||
          displayNameParts.fullName ||
          resolvedUsername,
        bio: data[DB.users.bio] || "",
        location: data[DB.users.location],
        website: data[DB.users.website] || "",
        links: normalizeUserLinks(data[DB.users.links]),
        pronouns: data[DB.users.pronouns] || "",
        avatar: dbAvatar || betterAuthUser?.image || "",
        verified: data[DB.users.verified] || false,
        followersCount:
          (liveCounts?.followersCount ??
            Number(data[DB.users.followersCount])) ||
          0,
        followingCount:
          (liveCounts?.followingCount ??
            Number(data[DB.users.followingCount])) ||
          0,
        postsCount:
          (liveCounts?.postsCount ?? Number(data[DB.users.postsCount])) || 0,
        isPrivate,
        isFollowing,
        followsYou,
        createdAt: data[DB.users.createdAt],
      };
    } catch (error) {
      if (error instanceof Error && error.name === "FollowRelationshipUnavailable") throw error;
      if (error instanceof Error && error.name === "ProfilePrivacyUnavailable") throw error;
      console.error("[Users] getProfileById error:", error);
      return null;
    }
  },

  /**
   * Get profile by Better Auth user ID (fallback for users without app profile)
   * Queries the Better Auth `user` table directly when `users` table has no row
   */
  async getProfileByAuthUserId(authId: string) {
    try {
      if (!authId) return null;
      const currentUserId = await getViewerIdForRelationshipChecks();

      // First try the app `users` table via auth_id
      const { data: profile, error: profileError } = await supabase
        .from(DB.users.table)
        .select(
          `
          ${DB.users.id},
          ${DB.users.authId},
          ${DB.users.username},
          ${DB.users.firstName},
          ${DB.users.lastName},
          ${DB.users.bio},
          ${DB.users.location},
          ${DB.users.website},
          ${DB.users.links},
          ${DB.users.pronouns},
          ${DB.users.verified},
          ${DB.users.followersCount},
          ${DB.users.followingCount},
          ${DB.users.postsCount},
          ${DB.users.isPrivate},
          ${DB.users.createdAt},
          avatar:${DB.users.avatarId}(url)
        `,
        )
        .eq(DB.users.authId, authId)
        .maybeSingle();

      if (profileError) {
        throw Object.assign(new Error("Could not verify profile privacy. Please retry."), { name: "ProfilePrivacyUnavailable" });
      }

      if (profile) {
        const targetUserId = profile[DB.users.id];
        const resolvedAuthId = profile[DB.users.authId];
        const dbAvatar =
          (profile.avatar as any)?.url ||
          (profile.avatar as any)?.[0]?.url ||
          "";
        const [betterAuthUser, liveCounts, { isFollowing, followsYou }, isPrivate] = await Promise.all([
          (!dbAvatar || !profile[DB.users.firstName]) && resolvedAuthId
            ? getBetterAuthUserById(resolvedAuthId)
            : null,
          getLiveProfileCounts(targetUserId),
          getFollowRelationship(currentUserId, targetUserId),
          readEffectiveProfilePrivacy(supabase, Number(targetUserId)),
        ]);
        const displayNameParts = buildDisplayNameParts(betterAuthUser?.name);
        const resolvedUsername =
          profile[DB.users.username] || betterAuthUser?.username || authId;

        return {
          id: String(profile[DB.users.id]),
          username: resolvedUsername,
          authId: resolvedAuthId,
          email: ownEmailFor({ authId: profile[DB.users.authId], id: profile[DB.users.id] }),
          firstName: profile[DB.users.firstName] || displayNameParts.firstName,
          lastName: profile[DB.users.lastName] || displayNameParts.lastName,
          name:
            profile[DB.users.firstName] ||
            displayNameParts.fullName ||
            resolvedUsername,
          bio: profile[DB.users.bio] || "",
          location: profile[DB.users.location],
          website: profile[DB.users.website] || "",
          links: normalizeUserLinks(profile[DB.users.links]),
          pronouns: profile[DB.users.pronouns] || "",
          avatar: dbAvatar || betterAuthUser?.image || "",
          verified: profile[DB.users.verified] || false,
          followersCount:
            (liveCounts?.followersCount ??
              Number(profile[DB.users.followersCount])) ||
            0,
          followingCount:
            (liveCounts?.followingCount ??
              Number(profile[DB.users.followingCount])) ||
            0,
          postsCount:
            (liveCounts?.postsCount ?? Number(profile[DB.users.postsCount])) ||
            0,
          isPrivate,
          isFollowing,
          followsYou,
          createdAt: profile[DB.users.createdAt],
        };
      }

      // Fallback: query Better Auth `user` table directly
      const { data: authUser, error } = await supabase
        .from("user")
        .select("id, name, image, username, createdAt")
        .eq("id", authId)
        .single();

      if (error || !authUser) return null;

      const displayName = (authUser.name || "").trim();
      return {
        id: authId,
        authId,
        username:
          authUser.username ||
          displayName.toLowerCase().replace(/\s+/g, "_") ||
          authId,
        email: ownEmailFor({ authId }),
        firstName: displayName.split(" ")[0] || "",
        lastName: displayName.split(" ").slice(1).join(" ") || "",
        name: displayName || "New User",
        bio: "",
        location: null,
        website: "",
        links: [],
        pronouns: "",
        gender: "",
        avatar: authUser.image || "",
        verified: false,
        followersCount: 0,
        followingCount: 0,
        postsCount: 0,
        isPrivate: false,
        isFollowing: false,
        followsYou: false,
        createdAt: authUser.createdAt,
      };
    } catch (error) {
      if (error instanceof Error && error.name === "FollowRelationshipUnavailable") throw error;
      if (error instanceof Error && error.name === "ProfilePrivacyUnavailable") throw error;
      console.error("[Users] getProfileByAuthUserId error:", error);
      return null;
    }
  },

  /**
   * Update current user's profile via Edge Function
   * Uses privileged wrapper to bypass RLS securely
   */
  async updateProfile(updates: {
    firstName?: string;
    lastName?: string;
    username?: string;
    pronouns?: string;
    // Identity: omit = untouched, null = clear (see lib/profile/own-identity).
    gender?: string | null;
    sexuality?: string[] | null;
    eventAudience?: string | null;
    bio?: string;
    location?: string;
    name?: string;
    website?: string;
    links?: string[];
    avatar?: string;
    // Opt-in zodiac sign: omit = untouched, null = clear. Never derived from
    // a date of birth or an ID scan; only an explicit member choice reaches
    // this payload, validated before it leaves the client.
    zodiacSign?: string | null;
  }) {
    try {
      console.log("[Users] updateProfile via Edge Function:", updates);

      const zodiacPayload: { zodiacSign?: string | null } = {};
      if (updates.zodiacSign !== undefined) {
        zodiacPayload.zodiacSign =
          updates.zodiacSign === null
            ? null
            : validateZodiacSignInput(updates.zodiacSign);
      }

      const primaryPayload = {
        name: updates.name,
        firstName: updates.firstName,
        lastName: updates.lastName,
        username: updates.username,
        bio: updates.bio,
        location: updates.location,
        website: updates.website,
        avatarUrl: updates.avatar,
        ...(updates.pronouns !== undefined
          ? { pronouns: updates.pronouns.trim() }
          : {}),
        ...(updates.gender !== undefined
          ? { gender: updates.gender === null ? null : updates.gender.trim() }
          : {}),
        ...(Array.isArray(updates.links) ? { links: updates.links } : {}),
        ...(updates.sexuality !== undefined
          ? { sexuality: updates.sexuality }
          : {}),
        ...(updates.eventAudience !== undefined
          ? { eventAudience: updates.eventAudience }
          : {}),
        ...zodiacPayload,
      };

      // NO silent retry-without-optional-fields here. There used to be one: on
      // "Failed to update profile" / "An unexpected error occurred" it re-sent a
      // payload stripped of pronouns, gender, links, sexuality and eventAudience.
      // That call succeeded, the user got a green "Saved" toast, and those five
      // fields were silently discarded — which is why "finish your profile"
      // stuck at 70% forever: identity (20) + audience (10) never persisted, and
      // nothing anywhere reported a failure. A partial save that lies is worse
      // than a visible error. If the update fails now, it fails loudly and the
      // error reaches the toast in edit-profile.
      const updatedUser = await updateProfilePrivileged(primaryPayload);

      const normalizedUser = {
        ...updatedUser,
        links: normalizeUserLinks((updatedUser as any)?.links),
      };

      console.log("[Users] updateProfile success:", normalizedUser);
      return normalizedUser;
    } catch (error) {
      console.error("[Users] updateProfile error:", error);
      throw error;
    }
  },

  /**
   * Get liked posts for current user (Edge Function — bypasses RLS)
   */
  async getLikedPosts(): Promise<string[]> {
    const token = await requireBetterAuthToken();
    const { data, error } = await supabase.functions.invoke<{
      postIds?: string[];
      error?: string;
    }>("get-liked-posts", {
      body: {},
      headers: { Authorization: `Bearer ${token}` },
    });
    // A failed read is not an empty list: preserve both the Query cache and
    // Zustand's last successful snapshot during network/session failures.
    if (error || data?.error || !Array.isArray(data?.postIds)) {
      throw new Error(error?.message || data?.error || "Could not load liked posts");
    }
    return data.postIds;
  },

  /**
   * Get newest users (for "Discover New Profiles" section)
   * Queries Better Auth `user` table for real signups, then enriches
   * with app `users` profile data where available.
   */
  async getNewestUsers(limit: number = 15) {
    try {
      // Reads the get_newest_users definer RPC rather than Better Auth's `user`
      // table. That table is readable by `anon` but not by `authenticated`, and
      // an RLS denial comes back as an empty result rather than an error — so a
      // signed-in member saw "No new profiles to discover right now" while a
      // signed-out visitor saw the full list, with only a "no BA users found"
      // log to show for it. The filtering (test accounts, hidden usernames, the
      // ghost guard) moved into SQL, which also stops `email` being selected
      // from a table anon can read.
      const currentUserRow = await getCurrentUserRow().catch(() => null);
      const { data, error } = await supabase.rpc("get_newest_users", {
        p_limit: limit,
        p_exclude_auth_id: currentUserRow?.authId ?? null,
      });
      if (error) throw error;

      const rows = ((data as any[]) ?? []).map((u) => ({
        id: String(u.id),
        username: u.username || "",
        name: u.name || u.username || "",
        avatar: u.avatar || "",
        verified: Boolean(u.verified),
        bio: u.bio || "",
        postsCount: 0,
        // Pass through whatever account marker the RPC projection carries so
        // the explicit-marker filter below can see it.
        ...(u.account_kind || u.accountKind
          ? { account_kind: u.account_kind ?? u.accountKind }
          : {}),
      }));

      // Editorial accounts never appear in discovery. The RPC projection is
      // SQL-owned and outside this contract, so verify the markers here: one
      // batched account_kind read for the returned ids, then drop every row
      // marked editorial. When the read fails there is no marker evidence to
      // act on, so rows pass through unchanged rather than discovery going
      // dark over a transient error.
      let verified = rows;
      const ids = rows
        .map((row) => Number(row.id))
        .filter((id) => Number.isSafeInteger(id) && id > 0);
      if (ids.length > 0) {
        const { data: kindRows, error: kindError } = await supabase
          .from(DB.users.table)
          .select(`${DB.users.id}, account_kind`)
          .in(DB.users.id, ids);
        if (kindError) {
          console.error("[Users] getNewestUsers account_kind read error:", kindError);
        } else {
          const kindById = new Map(
            ((kindRows as any[]) ?? []).map((row) => [
              String(row[DB.users.id]),
              row.account_kind,
            ]),
          );
          verified = excludeEditorialAccounts(
            rows.map((row) =>
              kindById.has(row.id)
                ? { ...row, account_kind: kindById.get(row.id) }
                : row,
            ),
          );
        }
      } else {
        verified = excludeEditorialAccounts(rows);
      }

      return verified.map(({ account_kind: _accountKind, ...row }) => row);
    } catch (error) {
      console.error("[Users] getNewestUsers error:", error);
      return [];
    }
  },

  /**
   * Search users by query
   */
  async searchUsers(query: string, limit: number = 20, options?: { throwOnError?: boolean }) {
    try {
      if (!query || query.length < 1) return { docs: [], totalDocs: 0 };

      // One `or=` group per whitespace-separated token; PostgREST ANDs
      // repeated filters, so every token must match some name column and
      // "micah marquez" finds a row no single column contains.
      const filters = buildUserSearchFilters(query);
      if (filters.length === 0) return { docs: [], totalDocs: 0 };

      let builder = supabase
        .from(DB.users.table)
        .select(
          `
          ${DB.users.id},
          ${DB.users.authId},
          ${DB.users.username},
          ${DB.users.firstName},
          ${DB.users.lastName},
          ${DB.users.bio},
          ${DB.users.verified},
          account_kind,
          avatar:${DB.users.avatarId}(url)
        `,
          { count: "exact" },
        );

      for (const filter of filters) builder = builder.or(filter);

      // Editorial accounts never appear in member discovery. Repeated or()
      // params are AND-ed by PostgREST (same behavior the per-token name
      // groups above rely on), and the null branch keeps unmarked member
      // rows visible. The projection filter below is the second net in case
      // a row shape ever bypasses the query filter.
      builder = builder.or("account_kind.is.null,account_kind.neq.editorial");

      const { data, error, count } = await builder.limit(limit);

      if (error) throw error;

      const memberRows = excludeEditorialAccounts((data || []) as any[]);
      const docs = memberRows.map((user: any) => ({
        id: String(user[DB.users.id]),
        authId: user[DB.users.authId] || "",
        username: user[DB.users.username] || "unknown",
        name: userDisplayName(
          user[DB.users.firstName],
          user[DB.users.lastName],
          user[DB.users.username],
        ),
        firstName: user[DB.users.firstName],
        lastName: user[DB.users.lastName],
        avatar: user.avatar?.url || "",
        bio: user[DB.users.bio] || "",
        verified: user[DB.users.verified] || false,
      }));

      return { docs, totalDocs: count || 0 };
    } catch (error) {
      console.error("[Users] searchUsers error:", error);
      if (options?.throwOnError) throw error;
      return { docs: [], totalDocs: 0 };
    }
  },

  /**
   * Get followers for a user (Edge Function — bypasses RLS)
   */
  async getFollowers(userId: string, page: number = 1, limit: number = 20) {
    try {
      const token = await requireBetterAuthToken();
      const { data, error } = await supabase.functions.invoke<{
        docs?: any[];
        totalDocs?: number;
        hasNextPage?: boolean;
        page?: number;
        error?: string;
      }>("get-followers", {
        body: { userId, page, limit },
        headers: { Authorization: `Bearer ${token}` },
      });

      if (error) {
        console.error("[Users] getFollowers Edge Function error:", error);
        return { docs: [], totalDocs: 0, hasNextPage: false, page };
      }
      if (!data?.docs) {
        if (data?.error) console.error("[Users] get-followers:", data.error);
        return { docs: [], totalDocs: 0, hasNextPage: false, page };
      }
      return {
        docs: data.docs,
        totalDocs: data.totalDocs ?? 0,
        hasNextPage: data.hasNextPage ?? false,
        page: data.page ?? page,
      };
    } catch (error) {
      console.error("[Users] getFollowers error:", error);
      return { docs: [], totalDocs: 0, hasNextPage: false, page };
    }
  },

  /**
   * Get following for a user (Edge Function — bypasses RLS)
   */
  async getFollowing(userId: string, page: number = 1, limit: number = 20) {
    try {
      const token = await requireBetterAuthToken();
      const { data, error } = await supabase.functions.invoke<{
        docs?: any[];
        totalDocs?: number;
        hasNextPage?: boolean;
        page?: number;
        error?: string;
      }>("get-following", {
        body: { userId, page, limit },
        headers: { Authorization: `Bearer ${token}` },
      });

      if (error) {
        console.error("[Users] getFollowing Edge Function error:", error);
        return { docs: [], totalDocs: 0, hasNextPage: false, page };
      }
      if (!data?.docs) {
        if (data?.error) console.error("[Users] get-following:", data.error);
        return { docs: [], totalDocs: 0, hasNextPage: false, page };
      }
      return {
        docs: data.docs,
        totalDocs: data.totalDocs ?? 0,
        hasNextPage: data.hasNextPage ?? false,
        page: data.page ?? page,
      };
    } catch (error) {
      console.error("[Users] getFollowing error:", error);
      return { docs: [], totalDocs: 0, hasNextPage: false, page };
    }
  },

  /**
   * Update avatar
   */
  async updateAvatar(avatarUrl: string) {
    try {
      console.log("[Users] updateAvatar via Edge Function");

      const token = await requireBetterAuthToken();

      const { data: response, error } = await supabase.functions.invoke<{
        ok: boolean;
        data?: { success: boolean; avatarUrl: string };
        error?: { code: string; message: string };
      }>("update-avatar", {
        body: { avatarUrl },
        headers: { Authorization: `Bearer ${token}` },
      });

      if (error) throw new Error(error.message || "Failed to update avatar");
      if (!response?.ok)
        throw new Error(response?.error?.message || "Failed to update avatar");

      return { success: true, avatarUrl };
    } catch (error) {
      console.error("[Users] updateAvatar error:", error);
      throw error;
    }
  },

  /**
   * Get current user
   */
  async getCurrentUser() {
    try {
      const userId = getCurrentUserIdSync();
      if (!userId) return null;

      const { data, error } = await supabase
        .from(DB.users.table)
        .select(
          `
          ${DB.users.id},
          ${DB.users.username},
          ${DB.users.firstName},
          ${DB.users.lastName},
          ${DB.users.bio},
          ${DB.users.verified},
          avatar:${DB.users.avatarId}(url)
        `,
        )
        .eq(DB.users.id, userId)
        .single();

      if (error) return null;

      return {
        id: String(data[DB.users.id]),
        username: data[DB.users.username],
        email: ownEmailFor({ id: data[DB.users.id] }),
        firstName: data[DB.users.firstName],
        lastName: data[DB.users.lastName],
        name: data[DB.users.firstName] || data[DB.users.username],
        bio: data[DB.users.bio] || "",
        avatar:
          (data.avatar as any)?.url || (data.avatar as any)?.[0]?.url || "",
        verified: data[DB.users.verified] || false,
      };
    } catch (error) {
      console.error("[Users] getCurrentUser error:", error);
      return null;
    }
  },

  /**
   * Submit a host verification request
   */
  async submitVerificationRequest(reason?: string, socialUrl?: string) {
    try {
      const { data, error } = await invokeEdge<{
        ok: boolean;
        data?: { success: boolean; error?: string; request_id?: number };
        error?: { code: string; message: string };
      }>("submit-verification", {
        reason: reason || null,
        socialUrl: socialUrl || null,
      });

      if (error) throw error;
      if (!data?.ok) {
        return {
          success: false,
          error: data?.error?.message || "Failed to submit request",
        };
      }
      return (
        data.data ?? { success: false, error: "No response from server" }
      );
    } catch (error) {
      console.error("[Users] submitVerificationRequest error:", error);
      return { success: false, error: "Failed to submit request" };
    }
  },

  /**
   * Get current user's verification status
   */
  async getVerificationStatus() {
    try {
      const authId = await getCurrentUserId();
      if (!authId) return null;

      const { data, error } = await supabase.rpc("get_verification_status", {
        p_user_auth_id: authId,
      });

      if (error) throw error;
      return data as {
        is_verified: boolean;
        has_pending_request: boolean;
        last_request_status: string | null;
        last_request_date: string | null;
      };
    } catch (error) {
      console.error("[Users] getVerificationStatus error:", error);
      return null;
    }
  },
};
