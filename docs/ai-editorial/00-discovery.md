# Phase 0 discovery: what exists today

Written for the DVNT AI Editorial Network build (Master Build Prompt v2, Part 2). Every entry cites the file and symbol it was read from. Entries the inspection could not confirm are marked "not verified" rather than guessed.

Scope note: an editorial skeleton already exists in `packages/cms/src/editorial/`. It is a lane registry and a review gate from closed PR #28, explicitly inert: `packages/cms/src/editorial/lanes.ts:1-2` states no account is created and no post is published, and `canAutoEngageEditorial` at `lanes.ts:33-36` always returns false. The ten lanes in that file (`lanes.ts:3-14`, including "hot-guys" and "hot-girls") are historical scope, use different names than the eight accounts in the build prompt, and the hot-guys/hot-girls concept is a permanent non-goal of this build. The skeleton is a starting point for the review state machine, and nothing else.

## Auth and roles

- DVNT uses BetterAuth, with session verification done by direct database lookup against the `session` table (camelCase `userId`, `expiresAt` columns): `apps/mobile/supabase/functions/_shared/verify-session.ts:1-50`.
- Clients send the token in the `x-auth-token` header; the `Authorization` header is a fallback. The comment at `verify-session.ts:24-25` explains why: the Supabase gateway rejects non-JWT tokens in `Authorization`.
- `verifySessionDetailed` returns the BetterAuth `userId` string. Edge functions then resolve the integer app user through `_shared/resolve-user.ts` (`resolveOrProvisionUser`), which looks up `public.users` by `auth_id` (`resolve-user.ts:48`) and provisions a row with `auth_id` on first use (`resolve-user.ts:115`).
- The dual identity is real and pervasive: `bootstrap-feed/index.ts:28-35` carries both `intUserId` and `authUserId` through every query because some tables key on the integer `users.id` and others on the text `auth_id`. Example of each: `20260304_comment_likes.sql:90` keys RLS on the integer id, `20260306_for_you_scoring.sql:100,110` joins through `auth_id`.
- `users.id` is an auto-increment integer: `apps/mobile/supabase/migrations/20260318_users_id_autoincrement.sql`.
- BetterAuth tables were added by `apps/mobile/supabase/migrations/20260603183541_better_auth_account_table.sql`. No editor or admin role exists in the BetterAuth user model; not verified where one would be added.
- Payload admin has its own separate RBAC with three roles (`super_admin`, `admin`, `moderator`) in `packages/cms/src/access/roles.ts:1-30`. Super admin access is email-allowlisted (`roles.ts:11`). This system does not share identity with BetterAuth.

## Posts

- The publication path is the `create-post` edge function: `apps/mobile/supabase/functions/create-post/index.ts`. It verifies the session via `verifySessionDetailed` (`create-post/index.ts:8`), resolves the user, then runs a gauntlet of shared gates before insert: `verified-admission.ts`, `verification-state.ts` (adult verification), `spicy-eligibility.ts` plus `spicy-post-refusal.ts`, `first-post-gate.ts`, and `post-caption.ts` validation (imports at `create-post/index.ts:9-14`).
- Supported body shape: `kind: "media" | "text"`, optional `textTheme` (five values), `slides` for carousel-style text posts, `visibility: "public" | "followers" | "private"`, `isNSFW`, and a `media` array of `{type: "image" | "video" | "gif" | "livePhoto", url, thumbnail}` (`create-post/index.ts:41-58`). Media URLs are already-uploaded Bunny CDN URLs; the function does not upload.
- Idempotency is built in through `operationId` and `expectedAuthorId` (`create-post/index.ts:52-53`). This is the seam a publish worker should use so a retried job cannot double-post.
- Polls: not verified. No poll type appears in the `CreatePostBody` interface.

## Stories

- `apps/mobile/supabase/functions/create-story/index.ts` exists with the same verify-then-resolve-then-gate shape as create-post (`create-story/index.ts:1-15`). Stories take an already-uploaded media URL. Supported aspect ratios: not verified in this pass.

## Feed

- The home feed data path is the `bootstrap-feed` edge function: `apps/mobile/supabase/functions/bootstrap-feed/index.ts:1-26`, one request returning paginated posts (`PAGE_SIZE = 20`, line 26), the stories row, and badge counts. Post visibility filtering is centralized in `_shared/post-access.ts` (`projectVisiblePosts`, imported at `bootstrap-feed/index.ts:22`).
- Feed layout is governed by a shared slot contract in `packages/app/components/feed/feed-slots.ts` and `feed-sections.ts`. The event card cadence is `EVENT_INTERVAL = 7` (`feed-sections.ts:15`): one event card every seven posts.
- Slot types are `masonry`, `organic_event`, `promoted_event` (paid boost, with server-issued `placementToken` for impression dedupe), `google_ad`, and `house_ad` (`feed-slots.ts:23-37`). Ad slots are opportunities only; fill logic lives elsewhere (`feed-slots.ts:14-17`).
- Three renderers consume the contract: `feed.tsx`, `masonry-feed.ts` via the shared builder, and `packages/app/features/home/screen.web.tsx` (`feed-slots.ts:8-12`). `screen.web.tsx:286-293` shows the consumption site.
- The contract has a cross-page cursor (`FeedCursor` with `boundariesCrossed` and `seenEventIds`, `feed-slots.ts:46-58`) so cadence survives pagination. This is the natural insertion point for an editorial slot type.
- A protective rule already exists: feeds shorter than one interval never get padded with promotions (`feed-slots.ts:88-91`).

## Media

- Uploads go through the `media-upload` edge function: `apps/mobile/supabase/functions/media-upload/index.ts:1-10`. Bunny credentials never reach the client; the function validates kind, mime, and dimensions, and rate-limits through `_shared/rate-limit.ts`.
- Media kinds are enumerated at `media-upload/index.ts:12-25` and include `post-image`, `post-video`, `story-image`, `story-video`. An editorial render pipeline can reuse this path with existing kinds or needs a new kind value.
- `_shared/post-media-lease.ts` exists in the Bunny integration; lease semantics not read in detail this pass.
- `sharp@0.35.3` is already a dependency of `apps/web` (`apps/web/package.json:62`). `packages/app/features/create/browser-photo-adjustments.ts` and `stories-editor` reference sharp-adjacent browser image processing; exact usage not verified.

## Notifications

- Push fan-out exists per feature, not as one sender: `send_notification`, `notify-event-change`, `notify-sale-open`, `live-surface-push` edge functions, plus shared helpers `_shared/notify-event-organizers.ts` and `_shared/notify-waitlisters.ts`, `_shared/wallet-push.ts`, `_shared/watch-notification.ts`.
- `notify-sale-open` is the model for cron-triggered notification fan-out: scans due rows, sends Expo push, marks `notified_at` to prevent double-send (`docs/observability-baseline.md` job table, row 1).
- Notification preference storage: not verified in this pass.
- Operating rule consequence: editorial accounts must not trigger these senders for automated engagement. The non-goal against automated likes, follows, comments, DMs and replies is already half-enforced by `canAutoEngageEditorial` returning false at `packages/cms/src/editorial/lanes.ts:33-36`.

## Follow, mute, report

- `follows` table keyed on integer user ids, read in `bootstrap-feed/index.ts:42-45` (`follower_id`, `following_id`).
- Mute and report paths: the Payload admin has `Reports`, `BanList`, and `ModerationActions` collections (`packages/cms/src/collections/`, listed in `payload.config.ts:132`). The app-side mute table: not verified in this pass.

## Age and spicy content

- Adult verification state machine in `_shared/verification-state.ts` (`not_started` through `approved`/`rejected`), with birth-date checks in `_shared/age-policy.ts`.
- Spicy-content gating is enforced at post creation through `_shared/spicy-eligibility.ts` and `_shared/spicy-post-refusal.ts` (imported in `create-post/index.ts:11-12`), and at read time through `_shared/spicy-access.ts`.
- After Dark's manual-always approval policy can build on these same gates.

## Scheduled jobs

- pg_cron is the scheduling mechanism. Extension enabled in `apps/mobile/supabase/migrations/20260527192542_enable_pg_cron_for_sale_notify.sql:10`.
- Two scheduling patterns coexist:
  1. SQL-only jobs scheduled from migrations inside a pg_cron-guarded DO block: `cart-hold-cleanup` in `20260516150000_mixed_cart_checkout.sql:718-736`, calling `public.cart_release_expired_holds()` every five minutes.
  2. Jobs applied by hand through psql that call edge functions over `net.http_post` with a shared `x-cron-secret` header: `notify-sale-open-every-5min` and `dvnt-cms-sync` (documented in `docs/observability-baseline.md` sections 2-3).
- Live cron inventory as of 2026-08-08 (`docs/observability-baseline.md` section 3): `notify-sale-open-every-5min` (*/5), `dvnt-db-health` (every minute), `dvnt-cdn-probe` (*/5), `dvnt-cms-sync` (*/10). The `cart-hold-cleanup` job is declared in a migration but missing live, a documented drift case.
- `docs/observability-baseline.md` section 2 records the root cause pattern: `cron.job` in the live database is the only source of truth for half the schedule and both shared secrets. The baseline already recommends idempotent re-schedule migrations reading secrets from Vault, which is exactly what this build needs for `EDITORIAL_CRON_SECRET`.
- The cron-secret receiver pattern is `x-cron-secret` header checked in function code: `apps/mobile/supabase/functions/notify-sale-open/index.ts:14,28,91`. Also used by `cleanup-expired-media` and `process-event-followups`.
- pgvector: not verified. No `CREATE EXTENSION vector` matched in the migrations grep.

## Analytics

- PostHog initialization locations: not verified in this pass. A grep for `posthog` across `packages/app/lib` and `apps/web/src` returned only `apps/web/src/components/web-vitals-reporter.tsx`, so the taxonomy read the build prompt requires still has to happen through the PostHog MCP.
- Analytics-adjacent shared code lives in `packages/app/lib/analytics/` (`screen-views.ts`, `route-keys.ts`, `report-issue.ts`).

## Monitoring

- Sentry per runtime: edge functions use `npm:@sentry/deno@10` through `apps/mobile/supabase/functions/_shared/sentry.ts` with `withSentry` and `captureCheckIn`; web uses `@sentry/nextjs` with configs at `apps/web/sentry.server.config.ts`, `sentry.edge.config.ts`, and `src/instrumentation-client.ts`; native boot is `packages/app/lib/sentry-boot.ts`. All citations from `docs/observability-baseline.md` section 4.
- The quota is fixed and tight: free Developer plan shape, 5k errors per month reserved and over quota at the baseline measurement, 50 replays, 1 cron monitor reserved while 2 are upserted from code (`docs/observability-baseline.md` section 5). Section 6 is a decision brief for the owner that has not been resolved in the repo.
- Consequence for this build: editorial instrumentation must use check-ins on the money-path jobs and must not emit operational telemetry as error events. The cdn-probe telemetry-as-errors pattern is documented as a quota leak at `cdn-probe/index.ts:88-97`.

## Admin (Payload CMS)

- Payload collections registered in `packages/cms/src/payload.config.ts:132`: AdminUsers, Members, Reports, Events, Tickets, BanList, ModerationActions, Posts, Categories, Authors, Media, Comments, SentryAlerts.
- Two editorial collections exist but are gated off: `EditorialChannels` and `EditorialQueue` in `packages/cms/src/collections/`, registered only when `getOptionalEditorialCollections(process.env.PAYLOAD_EDITORIAL_COLLECTIONS_READY)` sees the exact string `"true"` (`payload.config.ts:132`, test contract in `packages/cms/src/posts/editorial-registration.test.ts:13-17`).
- The gating test also pins why they are off: the `payload-locked-documents` relation list does not include the editorial collections, and registration would poison unrelated post edits (`editorial-registration.test.ts:26-36`).
- The review state machine is real and tested: `packages/cms/src/editorial/review-gate.ts` defines transitions (`draft` to `review` to `approved` to `scheduled`, plus `paused` and `rejected`), refuses direct-to-`published` writes with `publisher_not_installed` (`review-gate.ts:60-63`), requires an actor, a valid HTTPS source for verified-sources policy (`review-gate.ts:40-48`), and a schedule. `canPublishEditorial` in `lanes.ts:21-31` additionally requires a moderator, provenance, age-policy clearance, an enabled channel, and a future publish time.

## Existing AI

- No OpenAI, Anthropic, or other model-provider usage was found in `apps/mobile/supabase/functions`, `apps/web/src`, or `packages` (grep for `openai`/`anthropic` case-sensitive and insensitive, zero hits outside node_modules). There is no existing generation layer to reuse. There is also no existing key conflict: `OPENAI_API_KEY` is unclaimed.

## Metrics exports

- Member-counting queries found this pass are operational, not analytics exports: uniqueness checks on `auth_id` bindings in `20261013220600_membership_subscription_owner_reads.sql:23` and `20261013230000_complimentary_membership_grants.sql:32,93-94`, and room participant counts in `20260905121000_call_admission.sql:49,111`.
- Verified-membership admission logic exists in `20260307_verification_requests.sql:50` and the `verified_only_admission` migrations.
- Growth metrics, demographic exports, and funder exports: not verified. No migration or edge function matching "funder", "demographic", or "export" was found. If they exist, they are likely in PostHog insights rather than SQL, which makes the server-side exclusion decision (ADR 8) the whole job: the exclusion must be in the data itself, because there may be no SQL query to amend.

## Source verification already done

- `docs/ai-editorial/SOURCES.md` indexes 22 verified source files in `docs/ai-editorial/sources/*.md`, checked 2026-11-29, one file per provider with terms URL, reuse verdict, and launch state. CosmyDay is primary for Cosmic with a visible-link requirement; astronomy-engine is the MIT-licensed local fallback; IGDB stays unconfigured pending partner approval; Prokerala, TMDB, Comic Vine, Unsplash, Digital Transgender Archive and NYC LGBT Historic Sites Project are excluded or link-only per the index.
