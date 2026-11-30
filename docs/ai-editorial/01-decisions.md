# Phase 0 decisions: ADRs for the AI Editorial Network

Each ADR states options, evidence from the repo, the choice, and the consequence. Evidence citations refer to `docs/ai-editorial/00-discovery.md` entries and to file paths directly. This list goes to the owner for approval before Phase 1. No feature code exists yet.

## ADR 1: Studio home

**Decision:** Where the AI Studio lives.

**Options:**
1. Payload admin views, extending the existing editorial collections.
2. `/ai-studio` routes in `apps/web`.
3. Both: Payload for account configuration, web routes for the creation and review studio.

**Evidence:**
- Payload already has the editorial scaffolding: `EditorialChannels` and `EditorialQueue` collections (`packages/cms/src/collections/`), a tested review state machine (`packages/cms/src/editorial/review-gate.ts`), and a three-role RBAC (`packages/cms/src/access/roles.ts:1-30`). Registration is gated behind `PAYLOAD_EDITORIAL_COLLECTIONS_READY` because the `payload-locked-documents` relation list does not yet include the editorial collections (`packages/cms/src/posts/editorial-registration.test.ts:26-36`).
- Payload admin identity is its own system, email-allowlisted, separate from BetterAuth (`00-discovery.md`, Auth and roles). The Studio audience is the owner and authorized editors, who are exactly the Payload admin audience today.
- The Studio requirements (dense, keyboard-first review queues, live draft previews, render previews, budget dashboards) are product UI, not CMS form UI. `apps/web` is a Next.js app where the team already builds product UI, and `sharp@0.35.3` is already installed there (`apps/web/package.json:62`).

**Choice:** Option 3. Payload admin owns configuration: account rows, schedule, sources, budgets, pause and resume, all behind the existing `editorial-channels` collection once the lock-relation blocker is fixed. `apps/web` `/ai-studio` routes own the working studio: review queue, draft preview, render preview, approval actions, metrics. Approval actions in the web studio write through server routes that enforce the same transition rules as `review-gate.ts`; the state machine module is shared, never duplicated.

**Consequence:** The lock-relation blocker documented in `editorial-registration.test.ts` must be fixed in Phase 1 before `PAYLOAD_EDITORIAL_COLLECTIONS_READY` is set. The web studio needs its own server-side role check, because Payload roles do not exist in BetterAuth; see ADR 2 for where the editor role lives.

## ADR 2: Editorial account identity marker

**Decision:** How an editorial account is represented so posts, profiles, follows and mutes work unchanged while the account is excluded from member counts, exports and DMs.

**Options:**
1. A boolean or enum column on `public.users` (for example `account_kind text default 'member'`).
2. A separate `editorial_accounts` table joined by `user_id`.
3. Accounts outside `public.users` with synthetic authorship.

**Evidence:**
- Authorship resolution flows through `_shared/resolve-user.ts`, which keys `public.users` by `auth_id` (`resolve-user.ts:48`). Every post, follow, and visibility query assumes the author is a row in `public.users` with an integer id (`bootstrap-feed/index.ts:42-45`, `20260304_comment_likes.sql:90`).
- Users have a dual identity: integer `users.id` plus text `auth_id` (`00-discovery.md`, Auth and roles). Any marker keyed on only one of them leaves half the query surface unexcluded.
- Option 3 breaks the reuse rule in the operating instructions: create-post, post-access, follows and the feed contract all expect real user rows.

**Choice:** Option 1. Add `account_kind text not null default 'member'` to `public.users` with a check constraint allowing `'member'` and `'editorial'`. Editorial accounts get real `users` rows, real profiles, and real authorship, so the post, feed, follow and mute systems need no changes. The marker must be enforced server-side: RLS and security-definer functions treat `account_kind` as uneditable by clients, mirroring how `verified` is already protected (`20260307_verification_requests.sql:50` reads it inside a privileged function). Exclusion logic must handle both identities: every query that counts or aggregates members filters on the integer `id`'s row, and every query keyed on `auth_id` joins back to the same row's `account_kind`. The disclosure label constant already exists as `EDITORIAL_DISCLOSURE` in `packages/cms/src/editorial/lanes.ts:15` and is reused for the profile badge.

**Consequence:** Every existing member-counting surface needs an audit in Phase 1. The known ones are operational SQL (`20261013220600_membership_subscription_owner_reads.sql:23`, `20261013230000_complimentary_membership_grants.sql:32,93-94`) which is per-user and unaffected. Growth metrics appear to live in PostHog, not SQL (`00-discovery.md`, Metrics exports), so exclusion must also happen at event-ingest or insight-filter time, covered in ADR 8. DMs need one exclusion rule in the conversation-creation path, since editorial accounts never send or receive DMs.

## ADR 3: Queue and scheduler

**Decision:** How generation and publication jobs are stored and dispatched.

**Options:**
1. Supabase Queues (pgmq).
2. A jobs table with `FOR UPDATE SKIP LOCKED` claiming, driven by pg_cron.
3. A hybrid: jobs table for state, pg_cron one-minute dispatcher for timing.

**Evidence:**
- The repo's scheduling convention is pg_cron in both flavors documented in `docs/observability-baseline.md` section 2: SQL-only jobs scheduled from guarded migration blocks (`20260516150000_mixed_cart_checkout.sql:718-736`) and psql-applied jobs calling edge functions with an `x-cron-secret` header (`notify-sale-open/index.ts:14,91`).
- The baseline documents live drift as the standing failure mode: half the schedule exists only in the live `cron.job` table, and `cart-hold-cleanup` is declared but never ran. Its recommendation is idempotent re-schedule migrations reading secrets from Vault.
- pgmq is not in use anywhere in the repo; not verified whether the extension is even enabled on the project.
- Publication is a Postgres state machine already (`review-gate.ts` stages include `scheduled` with a `publishAt` timestamp), so a jobs table keyed on `publish_at timestamptz` matches the domain directly. The master prompt's one-minute dispatcher over `timestamptz` jobs removes DST errors because no local-time arithmetic happens in the scheduler; per-account slots are computed in `America/New_York` at plan time and stored as absolute instants.

**Choice:** Option 3. An `editorial_jobs` table with `publish_at timestamptz`, status, idempotency key, and account reference. One pg_cron job per minute dispatches due rows to a worker edge function authenticated with `EDITORIAL_CRON_SECRET` in the `x-cron-secret` header pattern. The worker claims rows with `FOR UPDATE SKIP LOCKED`. The cron schedule itself is installed by an idempotent migration in the `cart-hold-cleanup` style, with the secret read from Supabase Vault, so the schedule and secret never live only in the live database. Publication calls the existing `create-post` edge path with the job's idempotency key mapped onto `operationId` (`create-post/index.ts:52`), so a retried dispatch cannot double-publish.

**Consequence:** `create-post` currently verifies a BetterAuth session. The worker has no user session, so Phase 1 must add a server-to-server path: either the worker posts through the service role inside a shared publication module extracted from create-post, or create-post accepts the cron secret for editorial authors. The cleaner seam is extraction, since the gates in create-post (verified admission, spicy eligibility, caption validation) must all still run for editorial posts. One-minute dispatch granularity caps publication timing precision at one minute, which the cadences in the build prompt (10-minute spacing for Cosmic, fixed times for others) tolerate.

## ADR 4: Render runtime

**Decision:** Where Satori, resvg, and sharp run.

**Options:**
1. A route in `apps/web` on Vercel (Node runtime).
2. A Supabase Edge Function with WASM renderers.
3. A split: template assembly in the worker, rasterization in `apps/web`.

**Evidence:**
- sharp is a native Node module and cannot run in Supabase Edge Functions, which execute in Deno with no native addon support. This is stated as a corrected fact in the master build prompt and matches what the Supabase Edge Functions documentation says about the runtime. Recheck against current Supabase docs on build day per the prompt's rule.
- `sharp@0.35.3` is already a dependency of `apps/web` (`apps/web/package.json:62`), so the Node runtime for rendering already exists in the repo and needs no new infrastructure.
- The existing media pipeline expects finished media: create-post takes already-uploaded Bunny CDN URLs (`create-post/index.ts:2-3`), and `media-upload` is the server-side upload path with validated kinds (`media-upload/index.ts:12-25`).

**Choice:** Option 1, effectively a split in sequence rather than in responsibility. The render pipeline is a Next.js route (or server action) in `apps/web` running Satori, resvg, and sharp in the Node runtime, producing feed and story sized PNG or WebP output, then uploading through the same Bunny storage path the rest of the app uses. The generation worker calls the render route over HTTPS, authenticated with `EDITORIAL_RENDER_SECRET` signing the call, as the master prompt anticipates. No rendering logic lives in the edge function beyond the HTTP call.

**Consequence:** Rendering depends on Vercel availability, which is acceptable because publishing already depends on multiple services and failed renders retry through the job queue. The render route needs its own abuse protection: shared-secret auth plus input size limits, since it accepts template parameters and source imagery. Bunny upload credentials stay server-side in `apps/web`, consistent with the existing rule that they never reach clients.

## ADR 5: Model provider layer

**Decision:** Direct provider keys or Vercel AI Gateway for the generation layer.

**Options:**
1. AI SDK with direct `OPENAI_API_KEY`.
2. AI SDK through Vercel AI Gateway with one key and one budget.

**Evidence:**
- No model calls exist anywhere in the repo today (`00-discovery.md`, Existing AI). There is no incumbent integration to preserve, and `OPENAI_API_KEY` is an unclaimed env var name.
- The build prompt makes Vercel AI Gateway optional, with zero markup on tokens and soft-cap budgets, and requires a hard spend limit set on the OpenAI project regardless (Appendix A).
- The budget ceiling for the entire network is $25 to $50 per month (Part 1), and the target providers are all reachable through the AI SDK either way. The `ai-sdk` skill output required by Appendix C is identical under both options because the AI SDK supports gateway and direct providers through the same interface.
- The render and studio surfaces already live in `apps/web` on Vercel (ADR 4), so a gateway key adds no second control plane beyond what the Vercel MCP already manages.

**Choice:** Option 2, AI SDK through Vercel AI Gateway, with the OpenAI project hard spend limit set as the independent backstop. Prices are rechecked against the provider pricing page on build day, per the prompt's verification rule; this ADR does not bake in any price figure. The generation layer is provider-agnostic behind the AI SDK so a future model swap is a config change. One qualification: if gateway setup reveals a per-request overhead that materially affects the one-minute dispatch window, the decision reverts to option 1 with the same code, since the AI SDK makes the switch a base-URL change.

**Consequence:** Budget enforcement exists at three layers: gateway soft cap, OpenAI hard limit, and per-account monthly budget rows in the editorial configuration. All generation calls record token usage against the account row so the Studio can show spend. The moderation endpoint, which is free, is the first-pass moderation layer; see the system design document in Phase 1.

## ADR 6: Horoscope source

**Decision:** Third-party horoscope text as input, or locally computed sky positions with original model-written text.

**Options:**
1. CosmyDay and Free Horoscope API as source text, per the source registry.
2. Compute real planetary positions locally with astronomy-engine and have the model write original horoscopes from those facts.
3. Primary third-party text with astronomy-engine as fallback and cross-check.

**Evidence:**
- The source verification already done in `docs/ai-editorial/sources/cosmyday.md` and summarized in `SOURCES.md` rates CosmyDay as "allowed with visible link; verbatim text republication needs care" and notes it is one small server with no SLA. Free Horoscope API is rated secondary only, upstream text ownership unclear (`SOURCES.md` index rows 1-2).
- astronomy-engine is MIT licensed and local (`docs/ai-editorial/sources/astronomy-engine.md`), so it has no rate limit, no outage risk, no attribution chain, and no ownership question.
- Prokerala's free tier cannot back daily horoscopes: one daily call costs 250 of 5,000 monthly credits (Appendix A exclusion table).
- The editorial rules require original short summaries everywhere else in the network (rule 8). Republishing a third party's daily horoscope text verbatim is exactly the pattern the rest of the network avoids, and the ownership of that text is unverifiable for Free Horoscope API.

**Choice:** Option 2 as the primary pipeline, with option 3's cross-check retained. astronomy-engine computes the actual sky (moon phase, sign ingresses, retrogrades, aspects) for the post's date in `America/New_York`, and the model writes original horoscopes from those facts under the Cosmic system prompt. CosmyDay remains a configured secondary source used only as a sanity cross-check and as a fallback input when local computation fails, always with its required visible link and never republished verbatim. This keeps the "Astrology for entertainment" label honest: the facts are real astronomy, the writing is original editorial.

**Consequence:** Cosmic becomes the only account whose core facts are computed locally, which removes its largest outage and licensing risks. The system prompt and validation must enforce the entertainment framing and must not let the model invent astronomical events; validation cross-checks any claimed transit or phase against astronomy-engine output. astrology-engine runs in the Node render/generation environment or in the edge worker as a pure JS library; it has no native dependency, so either runtime works.

## ADR 7: Feed balance rule

**Decision:** How editorial posts enter the Home feed without displacing member posts, event cards or ads.

**Evidence:**
- The feed is governed by one slot contract: `packages/app/components/feed/feed-slots.ts`, with `EVENT_INTERVAL = 7` (`feed-sections.ts:15`) and slot types `masonry`, `organic_event`, `promoted_event`, `google_ad`, `house_ad` (`feed-slots.ts:23-37`). The contract is explicitly the single owner of cadence, consumed by all three feed renderers (`feed-slots.ts:8-12`).
- The contract already carries protective rules: no padding short feeds with promotions (`feed-slots.ts:88-91`), a cross-page cursor so cadence survives pagination (`feed-slots.ts:46-58`), and frequency caps.
- Editorial posts are real posts by real user rows (ADR 2), so without intervention they would flow into the post stream like member posts and compete with them for attention.

**Choice:** Editorial posts enter the feed as posts in the masonry stream, never as event or ad slots, with three constraints enforced in the slot builder and the feed query. First, a cap: at most one editorial post per `EVENT_INTERVAL`-sized run of the stream, so editorial content can never outnumber member posts in any seven-post window. Second, a follower-weighted rule: editorial posts from accounts the viewer follows rank normally; editorial posts from unfollowed accounts yield to member posts and are capped at one per interval window across all editorial accounts combined. Third, immutability of existing slots: event cards, promoted events, and ad opportunities keep their current cadence and positions, computed exactly as today, and editorial insertion never shifts them. The cap lives in `buildFeedSlots` so all three renderers inherit it, and the server-side feed query applies the same cap so pagination cannot smuggle extra editorial posts past the client.

**Consequence:** `feed-slots.ts` gains a slot-awareness of editorial authorship, which means the feed query must surface `account_kind` on post authors. The regression test for this rule is straightforward: construct feeds with varying editorial density and assert the per-window cap and the stability of event and ad positions. Existing member-only feeds are unchanged in behavior because accounts viewers do not follow yield.

## ADR 8: Metrics exclusion

**Decision:** How editorial accounts are excluded from member counts, growth metrics, and funder exports.

**Evidence:**
- The operational member-counting SQL found in this pass is per-user uniqueness checking (`20261013220600_membership_subscription_owner_reads.sql:23`, `20261013230000_complimentary_membership_grants.sql:32,93-94`), which editorial accounts never touch because they never hold memberships.
- No growth-metric, demographic, or funder-export SQL was found (`00-discovery.md`, Metrics exports). The likely home for these numbers is PostHog insights. PostHog initialization locations are not verified yet, so the full exclusion surface is unknown at this writing.
- The non-goal in the build prompt is absolute: editorial accounts never count as members in verified-member counts, growth metrics, or demographic and funder analytics exports.

**Choice:** Exclusion in the data, then exclusion in the queries. First layer: the `account_kind` marker from ADR 2 is the single source of truth, enforced server-side. Second layer: analytics events emitted on behalf of editorial accounts carry an `account_kind: "editorial"` property (or are not emitted at all where the event only makes sense for members), so PostHog insights can filter them with one property regardless of how the insight is built. Because editorial accounts never perform member actions (no likes, follows, comments, DMs per the non-goals, already half-enforced by `canAutoEngageEditorial` at `packages/cms/src/editorial/lanes.ts:33-36`), most member-funnel events will never fire for them in the first place; the property is the safety net for views and impressions. Third layer: a regression test that counts members through every SQL surface the audit finds, with eight seeded editorial accounts present, asserting the counts equal the pre-seed numbers. The PostHog taxonomy read required by the build prompt happens in Phase 1 through the PostHog MCP, and every insight counting members gets the exclusion filter documented in the runbook.

**Consequence:** Phase 1 opens with the metrics audit, because the exclusion surface is currently unknown. The audit output is an enumerated list in `02-system-design.md` of every counting surface with its exclusion mechanism. Where a counting surface cannot exclude (a hypothetical export that raw-counts `public.users` with no filter), the surface is fixed or the editorial rows are kept out of it; the marker makes either mechanical. Funder-facing numbers are additionally protected by the fact that editorial accounts are labeled publicly, so any count including them would be internally inconsistent with what observers see in the app.

## Approval

This list goes to the owner before Phase 1. Open questions that need owner input regardless of ADR approval: the four launch keys in Appendix A, the IGDB partner email decision, and the everything-claude-code install source. The Sentry quota decision brief in `docs/observability-baseline.md` section 6 is still unresolved and directly affects how editorial jobs are monitored.
