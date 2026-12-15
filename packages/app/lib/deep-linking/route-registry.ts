/**
 * Route Registry
 * Complete inventory of all app routes with their deep link mappings,
 * auth requirements, and parameter schemas.
 */

import { z } from "zod";
import { normalizeLynkRoomId } from "@dvnt/app/features/sneaky-lynk/room-links";
import { getLynkDisplayName } from "@dvnt/app/lib/branding/lynk-branding";

export type RouteAuth = "public" | "auth-required";

export interface RouteEntry {
  /** URL path pattern for matching (e.g. /u/:username) */
  urlPattern: string;
  /** Expo Router path to navigate to */
  routerPath: string;
  /** Auth requirement */
  auth: RouteAuth;
  /** Zod schema for params validation */
  paramsSchema?: z.ZodObject<any>;
  /** Human-readable label */
  label: string;
}

// ── Param Schemas ────────────────────────────────────────────────────

const usernameSchema = z.object({ username: z.string().min(1) });
const idSchema = z.object({ id: z.string().min(1) });
const eventReviewSchema = z.object({ id: z.string().regex(/^[1-9]\d*$/).refine(id => Number.isSafeInteger(Number(id))) });
const postIdSchema = z.object({ postId: z.string().min(1) });
const commentIdSchema = z.object({ commentId: z.string().min(1) });
const roomIdSchema = z.object({ roomId: z.string().min(1) });
// Shared Lynks are server rooms, never local practice IDs or route fragments.
const lynkIdSchema = z.object({ id: z.string().refine((id) => normalizeLynkRoomId(id) !== null &&
  id !== "my-room" && !id.startsWith("space-")) });
const gameNightCodeSchema = z.object({ code: z.string().length(6) });
const tokenSchema = z.object({ token: z.string().min(1) });

// ── Route Registry ───────────────────────────────────────────────────
// Maps external URL paths → Expo Router paths
// Order matters: more specific patterns first

export const ROUTE_REGISTRY: RouteEntry[] = [
  {
    urlPattern: "/live-photo-handoff",
    routerPath: "/(protected)/live-photo-handoff?handoff=:handoff&draft=:draft",
    auth: "auth-required",
    // Query UUIDs are validated by the link engine and destination screen.
    label: "Live Photo handoff",
  },
  // ── Auth routes (public) ───────────────────────────────────────────
  ...["/auth/reset", "/auth/reset-password", "/reset-password"].map(
    (urlPattern): RouteEntry => ({
      urlPattern, routerPath: "/(auth)/reset-password", auth: "public", label: "Reset Password",
    }),
  ),
  ...["/auth/verify", "/auth/verify-email", "/verify-email"].map(
    (urlPattern): RouteEntry => ({
      urlPattern, routerPath: "/(auth)/verify-email", auth: "public", label: "Verify Email",
    }),
  ),
  {
    urlPattern: "/auth/callback",
    routerPath: "/(auth)/login",
    auth: "public",
    label: "OAuth Callback",
  },
  {
    urlPattern: "/login",
    routerPath: "/(auth)/login",
    auth: "public",
    label: "Login",
  },
  {
    urlPattern: "/signup",
    routerPath: "/(auth)/signup",
    auth: "public",
    label: "Sign Up",
  },
  {
    urlPattern: "/forgot-password",
    routerPath: "/(auth)/forgot-password",
    auth: "public",
    label: "Forgot Password",
  },

  // ── Profile routes ─────────────────────────────────────────────────
  {
    urlPattern: "/u/:username",
    routerPath: "/(protected)/profile/:username",
    auth: "auth-required",
    paramsSchema: usernameSchema,
    label: "User Profile",
  },
  {
    urlPattern: "/profile/:username",
    routerPath: "/(protected)/profile/:username",
    auth: "auth-required",
    paramsSchema: usernameSchema,
    label: "User Profile (alias)",
  },

  // ── Post routes ────────────────────────────────────────────────────
  {
    urlPattern: "/p/:id",
    routerPath: "/(protected)/post/:id",
    auth: "auth-required",
    paramsSchema: idSchema,
    label: "Post Detail",
  },
  {
    urlPattern: "/post/:id",
    routerPath: "/(protected)/post/:id",
    auth: "auth-required",
    paramsSchema: idSchema,
    label: "Post Detail (alias)",
  },

  // ── Comments ───────────────────────────────────────────────────────
  {
    urlPattern: "/comments/:postId",
    routerPath: "/(protected)/comments/:postId",
    auth: "auth-required",
    paramsSchema: postIdSchema,
    label: "Post Comments",
  },
  {
    urlPattern: "/comments/replies/:commentId",
    routerPath: "/(protected)/comments/replies/:commentId",
    auth: "auth-required",
    paramsSchema: commentIdSchema,
    label: "Comment Replies",
  },

  // ── Events ─────────────────────────────────────────────────────────
  // Email links target the existing event detail section, not the all-reviews screen.
  ...["/public/events/:id", "/feed/events/:id"].map((urlPattern): RouteEntry => ({
    urlPattern,
    routerPath: "/(protected)/events/:id",
    auth: "auth-required",
    paramsSchema: eventReviewSchema,
    label: "Event Detail (email alias)",
  })),
  {
    urlPattern: "/feed/events/:id/reviews",
    routerPath: "/(protected)/events/:id/reviews",
    auth: "auth-required",
    paramsSchema: eventReviewSchema,
    label: "Event Reviews",
  },
  {
    // Android currently claims the whole host, including browser email paths.
    // Future builds must route this spelling too; old installs need a browser.
    urlPattern: "/public/events/:id/reviews",
    routerPath: "/(protected)/events/:id/reviews",
    auth: "auth-required",
    paramsSchema: eventReviewSchema,
    label: "Event Reviews (email alias)",
  },
  {
    urlPattern: "/events/:id/reviews",
    routerPath: "/(protected)/events/:id/reviews",
    auth: "auth-required",
    paramsSchema: eventReviewSchema,
    label: "Event Reviews (alias)",
  },
  {
    urlPattern: "/e/:id",
    routerPath: "/(protected)/events/:id",
    auth: "auth-required",
    paramsSchema: idSchema,
    label: "Event Detail",
  },
  {
    urlPattern: "/events/create",
    routerPath: "/(protected)/events/create",
    auth: "auth-required",
    label: "Create Event",
  },
  {
    urlPattern: "/events/:id",
    routerPath: "/(protected)/events/:id",
    auth: "auth-required",
    paramsSchema: idSchema,
    label: "Event Detail (alias)",
  },
  {
    urlPattern: "/events",
    routerPath: "/(protected)/(tabs)/events",
    auth: "auth-required",
    label: "Events Tab",
  },

  // ── Stories ────────────────────────────────────────────────────────
  {
    urlPattern: "/story/:id",
    routerPath: "/(protected)/story/:id",
    auth: "auth-required",
    paramsSchema: idSchema,
    label: "Story Viewer",
  },

  // ── Messages ───────────────────────────────────────────────────────
  {
    urlPattern: "/messages",
    routerPath: "/(protected)/messages",
    auth: "auth-required",
    label: "Messages",
  },
  {
    urlPattern: "/chat/:id",
    routerPath: "/(protected)/chat/:id",
    auth: "auth-required",
    paramsSchema: idSchema,
    label: "Chat Thread",
  },

  // ── Tickets ────────────────────────────────────────────────────────
  // Phone comp claim link a host texted. Before /ticket/:id. Auth-required:
  // a signed-out recipient is held as a pending link, sent through login,
  // and lands back here to claim.
  {
    urlPattern: "/ticket/claim/:token",
    routerPath: "/(protected)/ticket/claim/:token",
    auth: "auth-required",
    paramsSchema: tokenSchema,
    label: "Claim comped ticket",
  },
  {
    urlPattern: "/ticket/:id",
    routerPath: "/(protected)/ticket/:id",
    auth: "auth-required",
    paramsSchema: idSchema,
    label: "Ticket",
  },
  {
    urlPattern: "/tickets/success",
    routerPath: "/(protected)/events/my-tickets",
    auth: "auth-required",
    label: "Ticket Purchase Success",
  },
  {
    urlPattern: "/tickets/guest/:token",
    routerPath: "/(public)/tickets/guest/:token",
    auth: "public",
    paramsSchema: tokenSchema,
    label: "Guest Ticket (email magic link)",
  },
  {
    urlPattern: "/tickets/cancel",
    routerPath: "/(protected)/(tabs)/events",
    auth: "auth-required",
    label: "Ticket Purchase Cancelled",
  },
  {
    urlPattern: "/my-tickets",
    routerPath: "/(protected)/events/my-tickets",
    auth: "auth-required",
    label: "My Tickets",
  },

  // ── Organizer ───────────────────────────────────────────────────────
  {
    urlPattern: "/events/:id/organizer",
    routerPath: "/(protected)/events/:id/organizer",
    auth: "auth-required",
    paramsSchema: idSchema,
    label: "Organizer Dashboard",
  },
  {
    urlPattern: "/events/:id/scanner",
    routerPath: "/(protected)/events/:id/scanner",
    auth: "auth-required",
    paramsSchema: idSchema,
    label: "Ticket Scanner",
  },
  {
    urlPattern: "/feed/events/:id/promoter",
    routerPath: "/(protected)/events/:id/promoter",
    auth: "auth-required",
    paramsSchema: idSchema,
    label: "Promoter Dashboard",
  },
  {
    urlPattern: "/organizer-setup",
    routerPath: "/(protected)/events/organizer-setup",
    auth: "auth-required",
    label: "Organizer Setup",
  },

  // ── Private Room Stripe Return ─────────────────────────────────────
  {
    urlPattern: "/sneaky/success",
    routerPath: "/(protected)/sneaky-lynk",
    auth: "auth-required",
    label: `${getLynkDisplayName()} Access Success`,
  },
  {
    urlPattern: "/sneaky/cancel",
    routerPath: "/(protected)/sneaky-lynk",
    auth: "auth-required",
    label: `${getLynkDisplayName()} Access Cancelled`,
  },

  // ── Video / Calls ──────────────────────────────────────────────────
  {
    urlPattern: "/call/:roomId",
    routerPath: "/(protected)/call/:roomId",
    auth: "auth-required",
    paramsSchema: roomIdSchema,
    label: "Video Call",
  },
  {
    urlPattern: "/room/:id",
    routerPath: "/(video)/room/:id",
    auth: "auth-required",
    paramsSchema: idSchema,
    label: "Video Room",
  },
  {
    urlPattern: "/rooms",
    routerPath: "/(video)/rooms",
    auth: "auth-required",
    label: getLynkDisplayName(),
  },

  // ── Game Night ────────────────────────────────────────────────────
  {
    urlPattern: "/game-night/room/:code",
    routerPath: "/(protected)/game-night/room/:code",
    auth: "auth-required",
    paramsSchema: gameNightCodeSchema,
    label: "Game Night room",
  },

  // ── Lynk Private Rooms ────────────────────────────────────────────
  ...[
    "/sneaky-lynk/room/:id", "/sneaky-lynk/:id",
    "/feed/sneaky-lynk/room/:id", "/feed/sneaky-lynk/:id",
    "/sl/:id", "/sneaky/:id",
    // The retired Lynk Live (MoQ) route; its links open the Sneaky Lynk room.
    "/lynk/:id", "/feed/lynk/:id",
  ].map(
    (urlPattern): RouteEntry => ({
      urlPattern,
      routerPath: "/(protected)/sneaky-lynk/room/:id",
      auth: "auth-required",
      paramsSchema: lynkIdSchema,
      label: getLynkDisplayName(),
    }),
  ),

  // ── DM / Direct Message ────────────────────────────────────────────
  {
    urlPattern: "/dm/:userId",
    routerPath: "/(protected)/messages",
    auth: "auth-required",
    paramsSchema: z.object({ userId: z.string().min(1) }),
    label: "DM by User ID",
  },

  // ── User by ID (fallback when no username) ─────────────────────────
  {
    urlPattern: "/user/:userId",
    routerPath: "/(protected)/profile/:userId",
    auth: "auth-required",
    paramsSchema: z.object({ userId: z.string().min(1) }),
    label: "User Profile by ID",
  },

  // ── Settings ───────────────────────────────────────────────────────
  {
    urlPattern: "/settings",
    routerPath: "/settings",
    auth: "auth-required",
    label: "Settings",
  },
  {
    urlPattern: "/settings/account",
    routerPath: "/settings/account",
    auth: "auth-required",
    label: "Account Settings",
  },
  {
    urlPattern: "/settings/notifications",
    routerPath: "/settings/notifications",
    auth: "auth-required",
    label: "Notification Settings",
  },
  {
    urlPattern: "/settings/privacy",
    routerPath: "/settings/privacy",
    auth: "auth-required",
    label: "Privacy Settings",
  },
  {
    urlPattern: "/settings/blocked",
    routerPath: "/settings/blocked",
    auth: "auth-required",
    label: "Blocked Accounts",
  },
  {
    urlPattern: "/settings/close-friends",
    routerPath: "/settings/close-friends",
    auth: "auth-required",
    label: "Close Friends Settings",
  },
  {
    urlPattern: "/settings/theme",
    routerPath: "/settings/theme",
    auth: "auth-required",
    label: "Theme Settings",
  },
  {
    urlPattern: "/settings/language",
    routerPath: "/settings/language",
    auth: "auth-required",
    label: "Language Settings",
  },

  // ── Recap / Moments ─────────────────────────────────────────────────
  {
    urlPattern: "/recap/week",
    routerPath: "/(protected)/(tabs)/events",
    auth: "auth-required",
    label: "Weekly Recap",
  },
  {
    urlPattern: "/moment/:id",
    routerPath: "/(protected)/post/:id",
    auth: "auth-required",
    paramsSchema: idSchema,
    label: "Moment Detail",
  },

  // ── Tabs / Home ────────────────────────────────────────────────────
  {
    urlPattern: "/home",
    routerPath: "/(protected)/(tabs)",
    auth: "auth-required",
    label: "Home Feed",
  },
  {
    urlPattern: "/search",
    routerPath: "/(protected)/search",
    auth: "auth-required",
    label: "Search",
  },
  {
    urlPattern: "/activity",
    routerPath: "/(protected)/(tabs)/activity",
    auth: "auth-required",
    label: "Activity",
  },
  {
    urlPattern: "/create",
    routerPath: "/(protected)/(tabs)/create",
    auth: "auth-required",
    label: "Create Post",
  },
  {
    urlPattern: "/close-friends",
    routerPath: "/(protected)/close-friends",
    auth: "auth-required",
    label: "Manage Close Friends",
  },
];

/**
 * Match a URL path against the route registry.
 * Returns the matched route entry and extracted params, or null.
 */
export function matchRoute(
  path: string,
): { entry: RouteEntry; params: Record<string, string> } | null {
  const normalizedPath = normalizePath(path);

  for (const entry of ROUTE_REGISTRY) {
    const params = matchPattern(entry.urlPattern, normalizedPath);
    if (params !== null) {
      // Validate params if schema exists
      if (entry.paramsSchema) {
        const result = entry.paramsSchema.safeParse(params);
        if (!result.success) continue; // Skip if params don't validate
      }
      return { entry, params };
    }
  }

  return null;
}

/**
 * Normalize a URL path: lowercase, strip trailing slash, strip leading double slashes.
 */
function normalizePath(path: string): string {
  let p = path.trim();
  // Remove trailing slash (but keep root /)
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  return p;
}

/**
 * Match a pattern like /u/:username against a path like /u/mikevocalz.
 * Returns extracted params or null if no match.
 */
function matchPattern(
  pattern: string,
  path: string,
): Record<string, string> | null {
  const patternParts = pattern.split("/").filter(Boolean);
  const pathParts = path.split("/").filter(Boolean);

  if (patternParts.length !== pathParts.length) return null;

  const params: Record<string, string> = {};

  for (let i = 0; i < patternParts.length; i++) {
    const pp = patternParts[i];
    const pathPart = pathParts[i];

    if (pp.startsWith(":")) {
      // Dynamic segment
      params[pp.slice(1)] = pathPart;
    } else if (pp.toLowerCase() !== pathPart.toLowerCase()) {
      return null;
    }
  }

  return params;
}

/**
 * Build the Expo Router path with params substituted.
 */
export function buildRouterPath(
  routerPath: string,
  params: Record<string, string>,
): string {
  // Substitute whole placeholders, never a query key that happens to be a
  // prefix (for example `i` must not replace the `:i` portion of `:id`).
  return routerPath.replace(/:([A-Za-z][A-Za-z0-9_]*)/g,
    (placeholder, key: string) => params[key] ?? placeholder);
}
