# AI Editorial Network system design

Status: design for Phase 1 planning. No feature code is implemented by this document. The working tree already contains uncommitted draft implementation files, including `apps/mobile/supabase/migrations/20261129220000_ai_editorial_network.sql`, `apps/mobile/supabase/functions/editorial-dispatcher/`, `apps/mobile/supabase/functions/editorial-publisher/`, and `packages/editorial/`. Those files are not merged evidence and do not change the requirements here. Where they differ from this design, the implementation PR must reconcile the difference or explicitly amend the design.

Inputs: Master Build Prompt v2, `docs/ai-editorial/00-discovery.md`, `docs/ai-editorial/01-decisions.md`, `docs/ai-editorial/SOURCES.md`, and the repository seams cited below. External limits and prices must be rechecked on build day. Where this document cannot verify a fact in the repo, it says so.

## 1. Fixed architecture

The build uses this architecture without reopening the settled ADRs:

1. Editorial identities are ordinary rows in `public.users` with an additive `users.account_kind` marker. They can author posts, be followed, be muted, and appear on profiles without a parallel social graph.
2. Editorial configuration and operational state live in `public` schema tables prefixed with `editorial_`. Every editorial table has RLS enabled. Browser roles have no table grants. Server code uses the service role after its own authorization checks.
3. Work is stored in `public.editorial_jobs` and claimed with `FOR UPDATE SKIP LOCKED`. A pg_cron dispatcher runs every minute and invokes the worker over HTTP. The schedule is installed as code and reads the shared secret from Supabase Vault, following `apps/mobile/supabase/migrations/20260915200000_schedule_reconcile_orders.sql:20-75`.
4. Generation, template rendering, image processing, cost accounting, and editorial business logic run in `apps/web` on the Node runtime. `sharp@0.35.3` is already present in `apps/web/package.json:62`.
5. Publishing uses the existing create-post path and its idempotent RPC seam. The durable write is `public.create_post_idempotent`, which is service-role-only and atomically writes posts, media or slides, and `post_publish_requests` (`apps/mobile/supabase/migrations/20260916091500_idempotent_post_publish.sql:17-99`).
6. All eight accounts are seeded with automation paused and production publishing disabled. Activation is a separate owner-controlled operation for each account.
7. Retrieved source material is data. It is never concatenated into instructions, never granted tools, and never treated as authorization.

## 2. Runtime topology

### 2.1 Components

| Component | Runtime | Responsibility |
| --- | --- | --- |
| pg_cron dispatcher | Supabase Postgres | Runs `public.cron_editorial_dispatch()` every minute. Reads `EDITORIAL_CRON_SECRET` from Vault at invocation time and posts to the worker URL. It does not query model providers or render media. |
| Editorial worker | `apps/web`, Node runtime, `POST /api/editorial/worker` | Authenticates the cron secret, claims due jobs, executes one bounded batch, checkpoints progress, and writes job results. |
| Generation module | `apps/web`, server-only | Calls the AI SDK through Vercel AI Gateway, validates structured outputs, records usage, and writes drafts. ADR 5 selected the gateway in `01-decisions.md`. |
| Render module | `apps/web`, server-only Node module | Runs Satori, resvg, and sharp, then uploads finished media through the existing Bunny server-side media path. No rendering runs in a Supabase Edge Function. |
| Studio API | `apps/web`, server routes under `/api/ai-studio` | Authenticates the BetterAuth session, resolves the user, checks the editorial role, and performs Studio reads and writes. |
| Publication seam | `apps/mobile/supabase/functions/editorial-publisher` plus `public.create_post_idempotent` | Authenticates the web worker, validates job and content custody, reuses the create-post payload contract and validation rules, and performs the idempotent write. The endpoint is thin; generation and rendering stay in `apps/web`. |
| Studio UI | `apps/web` `/ai-studio` routes | Working studio surfaces defined in Part 7 of the master prompt. Payload remains the configuration admin selected in ADR 1. |
| Database | Supabase Postgres | System of record for accounts, sources, content, jobs, approvals, usage, memory, budgets, and audit rows. |

### 2.2 Why the worker is in `apps/web`

The discovery found sharp already installed in `apps/web` and no existing model-provider integration (`00-discovery.md`, Media and Existing AI). Supabase Edge Functions run in Deno and cannot run native Node modules. Putting generation and rendering in `apps/web` avoids a second render runtime and keeps fonts, sharp, model orchestration, cost accounting, and Studio preview rendering in one server runtime.

The worker HTTP invocation must be bounded. It processes at most five claimed jobs or one expensive render job per invocation, whichever limit is reached first. If the HTTP invocation ends before completion, the job lease expires and another worker can recover it. These are operational limits chosen for the initial implementation, not measurements.

### 2.3 Dispatcher contract

The migration creates `public.cron_editorial_dispatch()` with this behavior:

1. Read `decrypted_secret` from `vault.decrypted_secrets` where `name = 'EDITORIAL_CRON_SECRET'`.
2. If the secret is missing, raise a warning and return. Do not write the secret into `cron.job` or migration text.
3. Call `net.http_post` with the worker URL, JSON body `{}`, header `x-cron-secret`, and a short timeout. The dispatcher is a trigger. The worker owns execution and recovery.
4. Revoke execute from `PUBLIC`, `anon`, and `authenticated`; grant execute to `service_role`.
5. Schedule `editorial-dispatch-every-minute` with `* * * * *` inside the same guarded pg_cron pattern used by `20260915200000_schedule_reconcile_orders.sql:59-75`. Unschedule first so redeployment is idempotent.

This corrects the drift pattern documented in `docs/observability-baseline.md`: the schedule exists in a migration, not only in the live database.

## 3. Pipeline

### 3.1 Stage flow

| Stage | Job type | Input | Output |
| --- | --- | --- | --- |
| Plan | `plan` | Account, editorial date, schedule definition | One or more `ingest` or `generate` jobs with absolute `publish_at` values |
| Ingest | `ingest` | Account and approved source assignment | Validated `editorial_source_items`, cache rows, then `generate` |
| Select and write | `generate` | Source candidates, persona, account memory, budget reservation | Structured draft in `editorial_content`, source links, then `render` |
| Render | `render` | Draft and template version | Licensed or deterministic `editorial_media_assets`, then `moderate` |
| Moderate | `moderate` | Draft, rendered media, source metadata | Auto-approved content and `publish` job, or `review` status for a human |
| Publish | `publish` | Approved content and fixed `publish_at` | Post id through create-post, publish log, memory update |
| Measure | No separate job at launch | PostHog events and usage rows | Studio reporting queries |

A job creates the next job only after its own transaction commits. If a downstream insert fails, the current job fails and can retry without duplicating downstream work because every downstream job has a deterministic idempotency key.

### 3.2 Planning and time

All account schedules use `America/New_York`. The planner stores local schedule definitions in `editorial_schedules.definition`, but it never stores local wall time in `editorial_jobs`. It computes the absolute instant in Postgres with timestamp-plus-timezone semantics and writes `publish_at timestamptz`. The dispatcher compares `run_at` or `publish_at` with `now()`. No cron expression changes for daylight saving time.

Cosmic uses one batch generation job for the editorial date and then twelve independent render, moderate, and publish chains. The unique horoscope row key is `(account_id, editorial_date, sign)`. Publication order and times are fixed: Aries 7:00 AM Eastern through Pisces 8:50 AM Eastern in ten-minute steps. Each publish job expires three hours after its own `publish_at`.

### 3.3 Publication chain of custody

Before a publish job calls the publisher, the `apps/web` worker reloads all of the following inside one transaction or one consistent service-role read sequence:

- Job is `running`, type `publish`, not expired, and belongs to the content being published.
- Content is `approved` or `scheduled`, has a final payload hash, and has all required source and licence rows.
- Account `automation_state` is `active`.
- Account `production_publish_enabled` is true.
- `editorial_system_settings.production_publishing_enabled` is true.
- `editorial_system_settings.emergency_stop` is false.
- Account pause, source licence, budget, age classification, and approval policy checks pass.
- The operation id equals the publish job idempotency key.

The worker then calls the server-only `editorial-publisher` edge function with exactly this machine contract:

```http
POST /functions/v1/editorial-publisher
x-editorial-service-secret: <EDITORIAL_SERVICE_SECRET>
Content-Type: application/json

{"jobId":"<editorial_jobs.id>","idempotencyKey":"<editorial_jobs.idempotency_key>"}
```

The publisher is the extraction point described in ADR 3. It does not require a BetterAuth member session, but it also does not create a parallel write path. It must:

1. Authenticate `x-editorial-service-secret` with a constant-time comparison. The secret authenticates only the server-to-worker channel. It is never sufficient proof by itself.
2. Reject the request unless a running or claimed publish job matches the job id, idempotency key, content id, account id, payload hash, and publication window.
3. Resolve the editorial author server-side from `editorial_accounts.user_id`. The caller cannot choose the author.
4. Reuse the create-post payload shape and validation rules for kind, slides, caption length, media shape, visibility, and media URLs (`apps/mobile/supabase/functions/create-post/index.ts:173-260`). Shared validation should be extracted rather than copied when the implementation touches it.
5. Apply the existing spicy-content rules for NSFW posts. Member admission and first-post campaign checks do not apply to editorial machine publication because editorial accounts are not admitted members and cannot participate in first-post campaigns. Applying them literally would either block every editorial post or require falsifying member verification state.
6. Build the RPC payload in the exact shape already passed by create-post at `create-post/index.ts:281-300`.
7. Call `public.create_post_idempotent` with `p_author_id` set to the editorial user's integer id and `p_operation_id` set to the job idempotency key. The RPC is service-role-only, idempotent on `(author_id, operation_id)`, refuses payload changes for a reused operation, and returns the existing post after a retry (`apps/mobile/supabase/migrations/20260916091500_idempotent_post_publish.sql:17-99`).

Publish job idempotency keys use `edpub_<content UUID without hyphens>_<first 16 characters of final_payload_hash>`. They contain only the alphanumeric and underscore characters accepted by the RPC's 8-to-120-character operation id rule. Other job types use the same character set with prefixes `edplan_`, `eding_`, `edgen_`, `edren_`, and `edmod_`.

If the RPC succeeds but the worker or publisher times out before recording the result, the retry uses the same operation id, receives the same post, reconciles `editorial_content.published_post_id`, and marks the job succeeded. A payload mismatch is a dead-letter error because it means the job or content was mutated after approval.

## 4. Exact job state machine

### 4.1 States

| State | Meaning | Terminal |
| --- | --- | --- |
| `pending` | New work eligible when `run_at` is due. | No |
| `claimed` | A worker owns the row but has not started the stage. | No |
| `running` | The worker is executing the stage and heartbeating the lease. | No |
| `failed` | Retryable failure. `run_at` holds the next retry instant. | No |
| `succeeded` | Stage completed and any downstream job was committed. | Yes |
| `dead` | Retry attempts exhausted or a non-retryable error occurred. | Yes |
| `cancelled` | A human or controlling workflow cancelled the work before its irreversible side effect. | Yes |
| `expired` | Freshness expired before the irreversible side effect started. | Yes |

### 4.2 Allowed transitions

| From | To | Actor | Required condition |
| --- | --- | --- | --- |
| `pending` | `claimed` | Worker | Row is due, not expired, account and global gates pass, and the row is selected `FOR UPDATE SKIP LOCKED`. |
| `failed` | `claimed` | Worker | Same as `pending`; `run_at` is the retry instant. |
| `claimed` | `running` | Owning worker | Same worker token starts execution. |
| `claimed` | `failed` | Recovery sweeper | Claim lease expired before execution. Error code `worker_lease_expired`. |
| `running` | `succeeded` | Owning worker | Stage output and downstream enqueue commit. |
| `running` | `failed` | Owning worker or recovery sweeper | Retryable error and `attempt < max_attempts`, or heartbeat lease expired. |
| `running` | `dead` | Owning worker | Non-retryable error or `attempt >= max_attempts`. |
| `failed` | `dead` | Worker or operator | Retry is no longer permitted, or operator marks the failure permanent. |
| `pending`, `claimed`, `running`, `failed` | `cancelled` | Studio operator or parent workflow | No irreversible external side effect has started. Publish RPC in flight cannot be cancelled. |
| `pending`, `claimed`, `running`, `failed` | `expired` | Worker or sweeper | `expires_at` passed before the irreversible side effect. Publish RPC in flight cannot expire. |

No transition leaves `succeeded`, `dead`, `cancelled`, or `expired`. Operators create a new job rather than reopening terminal rows.

### 4.3 Claiming

The claim query selects rows where:

- `status IN ('pending', 'failed')`
- `run_at <= now()`
- `expires_at IS NULL OR expires_at > now()`
- the account is not paused or suspended for work types that consume account automation
- the global emergency stop is false

Rows are ordered by `priority ASC`, `run_at ASC`, `id ASC`, locked with `FOR UPDATE SKIP LOCKED`, and updated in the same transaction to:

- `status = 'claimed'`
- `claimed_by = worker invocation id`
- `claimed_at = now()`
- `claim_expires_at = now() + lease`
- `attempt = attempt + 1`

The initial lease is 120 seconds. Running workers write `heartbeat_at` and extend `claim_expires_at` at least every 30 seconds. Long render jobs must heartbeat while sharp or FFmpeg work continues. FFmpeg is out of launch scope.

### 4.4 Retry policy

Initial retry defaults:

| Job type | `max_attempts` | Base backoff | Cap |
| --- | ---: | ---: | ---: |
| `plan` | 5 | 30 seconds | 15 minutes |
| `ingest` | 5 | 30 seconds | 15 minutes |
| `generate` | 4 | 60 seconds | 15 minutes |
| `render` | 4 | 60 seconds | 15 minutes |
| `moderate` | 5 | 30 seconds | 15 minutes |
| `publish` | 3 | 60 seconds | 10 minutes |

Backoff delay is `min(cap, base * 2^(attempt - 1))` with jitter between 80% and 120% of the computed delay. Retries never change the idempotency key. A dead job creates exactly one operational alert for its failure class, not one alert per sign or per repeated attempt.

### 4.5 Freshness

`expires_at` is required for `publish` jobs and optional elsewhere. Cosmic publish jobs expire three hours after `publish_at`. Wire jobs use the freshness policy attached to their source items. If the system is down past expiry, jobs expire individually. They are not flushed in a burst.

## 5. Data model

All tables are in `public`. Table names are singular only where the existing master prompt already uses that shape; otherwise they use the candidate names from Part 5. Every table has `created_at timestamptz not null default now()` and, unless immutable, `updated_at timestamptz not null default now()`. All money values use integer cents. Hash values use lowercase hex text.

### 5.1 `public.users` additive marker

Migration shape:

- `account_kind text not null default 'member'`
- check constraint: `account_kind IN ('member', 'editorial')`
- partial index: `(id) WHERE account_kind = 'editorial'`

Direct client writes to `public.users` are already revoked in `20261003150000_users_anon_write_lockdown.sql:32-67`. The migration must nevertheless revoke insert and update column grants on `account_kind` explicitly so later blanket grants cannot reopen the marker.

Every editorial account has a real user row for authorship and profile rendering. `editorial_accounts.user_id` references that row. A trigger validates that a linked user has `account_kind = 'editorial'`.

### 5.2 `editorial_accounts`

| Column | Type and constraint | Purpose |
| --- | --- | --- |
| `id` | `uuid primary key default gen_random_uuid()` | Internal id |
| `user_id` | `integer not null unique references public.users(id)` | Social identity and post author |
| `slug` | `text not null unique` | Stable machine key such as `cosmic` |
| `handle` | `text not null unique` | Public handle without the `@` prefix |
| `display_name` | `text not null` | Profile name |
| `bio` | `text not null` | Public bio including DVNT ownership disclosure |
| `automation_state` | `text not null default 'paused'`, check `paused`, `active`, `suspended` | Automation control |
| `production_publish_enabled` | `boolean not null default false` | Per-account production activation gate |
| `production_enabled_by` | `integer null references public.users(id)` | Owner or admin who activated production |
| `production_enabled_at` | `timestamptz null` | Activation time |
| `approval_policy` | `text not null`, check `auto_after_validation`, `manual_sensitive`, `manual_always` | Routing policy |
| `timezone` | `text not null default 'America/New_York'` | Schedule zone |
| `daily_cap` | `integer not null` | Maximum posts per editorial date |
| `disclosure_text` | `text not null` | Exact public AI-assisted label |
| `config` | `jsonb not null default '{}'` | Non-secret account settings |

Seed rows: Cosmic, Wire, Legacy, Unseen, Multiverse, Culture, Escapes, After Dark. Every seed has `automation_state = 'paused'` and `production_publish_enabled = false`.

### 5.3 `editorial_personas`

Stores versioned writing configuration.

Columns: `id`, `account_id`, `version`, `active`, `system_prompt`, `voice_rules jsonb`, `vocabulary jsonb`, `banned_phrases text[]`, `safety_rules jsonb`, `created_by`, plus timestamps. `system_prompt` is server-only. Use a partial unique index for one active persona per account and a unique key on `(account_id, version)`.

### 5.4 `editorial_sources`

Registry of providers, not secrets.

Columns: `id`, `key unique`, `display_name`, `provider`, `base_url`, `docs_url`, `terms_url`, `terms_checked_on date`, `commercial_use_verdict` with values `allowed`, `restricted`, `forbidden`, `unconfirmed`, `link_only`, `launch_state` with values `configured`, `unconfigured`, `excluded`, `auth_type`, `key_env_name`, `rate_limit jsonb`, `cache_ttl_seconds`, `freshness_ttl_seconds`, `attribution_template`, `fallback_source_id`, `user_agent_required boolean`, `notes`.

A row without a current terms URL, terms date, verdict, and attribution rule cannot produce publishable items. Current verified starting states are indexed in `docs/ai-editorial/SOURCES.md`.

### 5.5 `editorial_account_sources`

Join table for approved use.

Columns: `account_id`, `source_id`, `use_kind` with values `discovery`, `facts`, `media`, `cross_check`, `fallback`, `priority`, `enabled`, `config jsonb`. Primary key `(account_id, source_id, use_kind)`. This table is required even though it was not listed in the master prompt's candidate table list because every account owns an approved source list.

### 5.6 `editorial_source_cache`

Columns: `id`, `source_id`, `cache_key`, `request_url`, `request_hash`, `fetched_at`, `expires_at`, `status_code`, `etag`, `payload jsonb`, `payload_hash`, `response_headers jsonb`, `adapter_version`. Unique key `(source_id, cache_key)`. Payloads are server-only and redacted from logs.

### 5.7 `editorial_source_items`

Columns: `id`, `source_id`, `cache_id`, `external_id`, `url`, `canonical_url`, `canonical_url_hash`, `title`, `summary`, `author`, `published_at`, `fetched_at`, `licence`, `licence_url`, `attribution_text`, `reuse_allowed boolean`, `rights_notes`, `raw_payload jsonb`, `normalized_payload jsonb`, `content_hash`, `validation_status` with values `valid`, `invalid`, `quarantined`, `validation_errors jsonb`, `embedding vector`, plus timestamps.

Constraints and indexes:

- unique `(source_id, external_id)` where `external_id` is present
- unique `(source_id, canonical_url_hash)` where canonical URL exists
- index `(validation_status, published_at)`
- index `(reuse_allowed, published_at)`
- exact hash index on `content_hash`

The pgvector extension is not currently verified in migrations (`00-discovery.md`, Scheduled jobs). The migration must enable it explicitly or the embedding design fails. The embedding dimensions are pinned after the build-day provider documentation check; the migration must not guess them.

### 5.8 `editorial_templates`

Templates are versioned code plus database configuration. The database does not store executable JSX.

Columns: `id`, `account_id`, `key`, `version`, `name`, `channel` with initial values `feed`, `story`, `component_key`, `tokens jsonb`, `font_assets jsonb`, `layout_config jsonb`, `active`, `sample_payload jsonb`, plus timestamps. `component_key` references a reviewed template component in the repo. This prevents database content from becoming executable template code.

### 5.9 `editorial_media_assets`

Columns: `id`, `account_id`, `content_id`, `source_item_id`, `kind` with values `rendered`, `licensed_source`, `ai_generated`, `url`, `thumbnail_url`, `bunny_path`, `width`, `height`, `format`, `bytes`, `alt_text`, `licence`, `licence_url`, `author`, `attribution_text`, `source_url`, `fetched_at`, `reuse_allowed boolean`, `ai_generated boolean`, `moderation_status`, `content_hash`, plus timestamps.

Every asset used in a post needs licence, attribution, source URL, author when supplied by the source, and a true reuse flag. AI-generated concepts also require labels in the post copy where Part 3 requires them.

### 5.10 `editorial_content`

Columns: `id`, `account_id`, `editorial_date`, `dedupe_key`, `kind` with launch values `text`, `media`, `series_key`, `sign`, `title`, `caption`, `slides text[]`, `structured_output jsonb`, `alt_text`, `status`, `sensitivity` with values `normal`, `sensitive`, `adult_art`, `requires_two_sources boolean`, `approval_required boolean`, `final_payload jsonb`, `final_payload_hash`, `duplicate_embedding vector`, `post_id bigint null references public.posts(id)`, `published_at`, `corrected_content_id`, `correction_note`, `rejection_reason`, plus timestamps.

Launch status values: `draft`, `review`, `approved`, `scheduled`, `paused`, `rejected`, `published`, `corrected`, `archived`. These extend the existing review stages in `packages/cms/src/editorial/review-gate.ts`; direct writes from `approved` to `published` are still forbidden. Only the publish workflow sets `published` after the post id exists.

Constraints:

- unique `(account_id, editorial_date, dedupe_key)`
- unique `(account_id, editorial_date, sign)` for horoscope rows is implemented in `editorial_daily_horoscopes`, not here
- foreign key `corrected_content_id` references `editorial_content(id)`
- `final_payload_hash` is required before `approved`

The initial create-post seam supports `media` and `text` only (`create-post/index.ts:49-59`). Polls, timelines, interactive cards, and other formats are not publishable until the underlying DVNT post type exists. They may remain Studio concepts but cannot enter `approved`.

### 5.11 `editorial_content_sources`

Columns: `content_id`, `source_item_id`, `use_kind` with values `fact`, `media`, `cross_check`, `inspiration`, `independent_group`, `attribution_required boolean`, plus timestamps. Primary key `(content_id, source_item_id, use_kind)`.

Wire material claims require rows in at least two independent groups. The publisher checks this rule again at publish time.

### 5.12 `editorial_schedules`

Columns: `id`, `account_id`, `name`, `enabled boolean`, `timezone`, `definition jsonb`, `daily_cap`, `valid_from date`, `valid_to date`, `version`, plus timestamps.

The initial JSON schema allows these definitions:

```json
{"kind":"windowed_series","daysOfWeek":[0,1,2,3,4,5,6],"startTime":"07:00","intervalMinutes":10,"count":12}
```

```json
{"kind":"fixed_times","daysOfWeek":[0,1,2,3,4,5,6],"times":["11:00"]}
```

```json
{"kind":"conditional_fixed_times","daysOfWeek":[0,1,2,3,4,5,6],"times":["09:00"],"requiresQualifiedSource":true}
```

The planner validates the JSON with a schema. Unknown keys or invalid times fail validation rather than being ignored.

### 5.13 `editorial_jobs`

Columns: `id`, `job_type` with values `plan`, `ingest`, `generate`, `render`, `moderate`, `publish`, `account_id`, `content_id`, `status`, `run_at timestamptz`, `publish_at timestamptz null`, `expires_at timestamptz null`, `priority integer not null default 100`, `attempt integer not null default 0`, `max_attempts integer not null`, `claimed_by text null`, `claimed_at timestamptz null`, `claim_expires_at timestamptz null`, `heartbeat_at timestamptz null`, `idempotency_key text not null unique`, `input jsonb`, `checkpoint jsonb`, `last_error_code text null`, `last_error_message text null`, `started_at`, `finished_at`, plus timestamps.

Indexes:

- unique `idempotency_key`
- `(status, run_at, priority, id)` for claiming
- `(account_id, job_type, status)`
- `(content_id, job_type)`
- `(publish_at)` for publish jobs

Error messages are bounded and redacted before insert. Secrets, prompts, authorization headers, and raw source payloads are never written to `last_error_message`.

### 5.14 `editorial_approvals`

Append-only review history.

Columns: `id`, `content_id`, `actor_user_id`, `action` with values `submitted`, `edited`, `approved`, `rejected`, `bulk_approved`, `reopened`, `previous_status`, `new_status`, `reason`, `diff jsonb`, `created_at`. No `updated_at`. RLS aside, the migration also revokes update and delete from every application role.

### 5.15 `editorial_publish_logs`

Columns: `id`, `job_id`, `content_id`, `account_id`, `operation_id`, `post_id`, `outcome` with values `success`, `duplicate_reused`, `failed`, `http_status`, `error_code`, `payload_hash`, `started_at`, `finished_at`, `response jsonb`, `created_at`. Responses are redacted and size-capped.

### 5.16 `editorial_ai_usage`

Columns: `id`, `account_id`, `content_id`, `job_id`, `provider`, `model`, `purpose` with values `writing`, `verification`, `moderation`, `embedding`, `image`, `video`, `status` with values `reserved`, `completed`, `failed`, `released`, `input_tokens`, `output_tokens`, `image_count`, `video_seconds`, `estimated_cost_cents`, `actual_cost_cents`, `price_snapshot jsonb`, `batch boolean`, `provider_request_id`, plus timestamps.

The worker creates a `reserved` row before a paid call through a database function that serializes budget checks per account and month. It updates the row to `completed`, `failed`, or `released` afterward. This prevents two concurrent jobs from both passing a budget check before either records spend.

### 5.17 `editorial_daily_horoscopes`

Columns: `id`, `account_id`, `editorial_date`, `sign`, `source_key`, `astronomy_facts jsonb`, `upstream_payload_hash`, `validation jsonb`, `content_id`, plus timestamps. Unique key `(account_id, editorial_date, sign)`. `sign` is constrained to the twelve canonical lowercase sign names.

### 5.18 `editorial_account_memory`

Columns: `id`, `account_id`, `memory_type` with values `topic`, `headline`, `caption`, `series`, `person`, `subject`, `image`, `correction`, `rejection`, `performance`, `memory_key`, `value jsonb`, `content_id`, `embedding vector`, `first_seen_at`, `last_seen_at`, `expires_at`. Unique key `(account_id, memory_type, memory_key)`.

Memory is isolated by account. Cross-account dedupe reads only hashes, embeddings, canonical URLs, and published source references. It does not copy one account's persona or drafts into another account's prompt.

### 5.19 `editorial_budget_limits`

Columns: `id`, `scope` with values `network`, `provider`, `account`, `account_id null`, `provider null`, `period_start date`, `monthly_limit_cents integer`, `warn50_sent_at`, `warn80_sent_at`, `hard_stop_enabled boolean not null default true`, `created_by`, plus timestamps.

The network default is 5,000 cents per month. The master prompt also states a target range of 2,500 to 5,000 cents. The implemented default is the upper bound. Account budgets are required before activation but their amounts are owner configuration, so this document does not invent them.

### 5.20 `editorial_system_settings`

Singleton table with `singleton_key text primary key` constrained to `global`.

Columns: `emergency_stop boolean not null default false`, `production_publishing_enabled boolean not null default false`, `paid_generation_enabled boolean not null default false`, `updated_by`, `updated_at`, `created_at`.

Production publishing requires both the global flag and the per-account flag. Pausing remains per account. The emergency stop blocks all automation and publication immediately.

### 5.21 `editorial_editor_grants`

BetterAuth itself has no editor role in the discovery. Existing app roles include `Super-Admin`, `Admin`, `Moderator`, and `Basic`, as shown by `packages/cms/src/collections/Members.ts:11-13` and the mapping in `packages/cms/src/auth/betterAuthStrategy.ts:15-24`. To support a narrower editorial role without widening CMS access, grants are explicit rows.

Columns: `user_id integer references public.users(id)`, `role` with values `owner`, `editor`, `viewer`, `active boolean`, `granted_by`, `created_at`, `updated_at`. Primary key `user_id`.

Authorization matrix:

| Capability | owner | editor | viewer | Existing `Super-Admin` or `Admin` |
| --- | --- | --- | --- | --- |
| Read Studio | Yes | Yes | Yes | Yes |
| Edit drafts and approve | Yes | Yes | No | Yes |
| Edit prompts, sources, schedules, budgets | Yes | No | No | Yes |
| Pause or resume account | Yes | Yes | No | Yes |
| Control production activation | Yes | No | No | `Super-Admin` only |
| Manage editor grants | Yes | No | No | `Super-Admin` only |

A staff role can bootstrap access, but every route still resolves the BetterAuth session server-side and checks this matrix. Client route guards are not authorization.

### 5.22 `editorial_audit_log`

Append-only record.

Columns: `id`, `actor_type` with values `user`, `worker`, `system`, `actor_user_id null`, `action`, `entity_type`, `entity_id`, `before jsonb`, `after jsonb`, `metadata jsonb`, `created_at`. Secrets, raw prompts, source payloads, provider keys, and authorization headers are redacted before insert. Update and delete are revoked.

## 6. Adapter contract

One adapter implements one provider. Adapters are server-only TypeScript modules in the generation runtime. They never receive publish, configuration, or secret-reading capabilities.

```ts
type EditorialSourceAdapter = {
  key: string
  healthCheck(context: AdapterContext): Promise<AdapterHealth>
  fetch(input: AdapterFetchInput, context: AdapterContext): Promise<AdapterFetchResult>
}

type AdapterFetchResult =
  | { ok: true; cacheHit: boolean; items: NormalizedSourceItem[]; requestAccounting: RequestAccounting }
  | { ok: false; error: AdapterError; retryable: boolean; retryAfterSeconds?: number }
```

`AdapterError.code` is one of:

- `unconfigured`
- `missing_key`
- `unauthorized`
- `rate_limited`
- `timeout`
- `upstream_unavailable`
- `invalid_response`
- `schema_validation_failed`
- `terms_forbid_use`
- `licence_missing`
- `stale`
- `circuit_open`
- `budget_exceeded`

Required behavior:

1. Auth comes only from server env. Missing keys return `missing_key` or `unconfigured`; the adapter does not mock data.
2. Every HTTP request sends the shared identifying User-Agent unless the provider requires a provider-specific header. The adapter never spoofs a browser.
3. The adapter records each outbound request attempt against the provider's configured limit before sending.
4. Responses are validated against a schema before normalization. Invalid payloads are quarantined.
5. Central cache lookup happens before network access. Cache TTL is per source. No source is called per member.
6. Retry uses exponential backoff with jitter. HTTP 429 and provider `Retry-After` values are honored when present.
7. A circuit breaker opens after repeated failures and half-opens only after the configured cooldown. Exact thresholds are per-source configuration because provider behavior differs.
8. Each item carries licence, licence URL, author, attribution text, source URL, fetched time, and reuse flag. Missing required rights data means `reuse_allowed = false`.
9. Freshness rules reject stale items for news and time-sensitive posts.
10. A named fallback can be used only when the registry declares it. The fallback result is labeled with its actual source.
11. Source text is length-capped, sanitized, and passed to the model as quoted data in a separate structured field.
12. A blocked or failing source is skipped and reported. The pipeline never fills the gap with invented content.

## 7. Generation and rendering design

### 7.1 Generation

- Use the AI SDK through Vercel AI Gateway, per ADR 5.
- Use structured outputs for every post. Validate the result before writing a draft.
- Use the low-cost model tier for routine writing and classification, and a stronger tier for Wire synthesis and fact verification. Exact model IDs and prices are rechecked on build day. This document does not pin prices because the master prompt also requires a fresh check.
- The moderation endpoint runs on text and rendered images where supported by the provider. It is a first-pass control, not a substitute for editorial rules.
- Refusals, truncated output, invalid JSON, schema mismatches, or missing attribution fail the job cleanly.
- AI images default off. AI video is off at launch.

### 7.2 Rendering

- Templates are deterministic versioned components. Database rows select a `component_key` and supply tokens or data. They do not store executable JSX.
- Satori produces SVG. resvg and sharp produce final raster output in the Node runtime.
- Fonts must be ttf, otf, or woff because Satori does not support woff2. This constraint comes from the master prompt and must be checked against current Satori documentation during implementation.
- Feed and story sizes are rendered as separate assets. Alt text comes from the same structured output as the caption.
- Upload uses the existing server-side Bunny media path. The current `media-upload` edge function accepts already selected kinds including `post-image` and `post-video` (`00-discovery.md`, Media). Phase 1 either reuses `post-image` or adds an explicit editorial kind after reviewing the upload validation.

## 8. Security model

### 8.1 Database security

Every editorial table migration includes:

```sql
alter table public.<table> enable row level security;
alter table public.<table> force row level security;
revoke all on public.<table> from public, anon, authenticated;
grant all on public.<table> to service_role;
```

No browser-facing role gets direct table access. The web server uses the service role after application-level authorization. This matches the protection pattern already used for `post_publish_requests` (`20260916091500_idempotent_post_publish.sql:13-15`). Supabase's advisor checks must run after each migration, and reported security issues must be fixed or explicitly accepted by the owner.

### 8.2 Studio authorization

1. Read the BetterAuth session server-side.
2. Resolve `public.users` through `auth_id`.
3. Check `editorial_editor_grants` or the existing staff role mapping.
4. Apply the capability matrix in section 5.21.
5. Record every mutation in `editorial_audit_log`.

The web app never authorizes by username, a client-supplied role, or a hidden route alone.

### 8.3 Machine authorization

Machine secrets are shared secrets, not bearer identities. Every machine endpoint binds them to database state before acting:

- Dispatcher invocation requires `x-cron-secret` matching `EDITORIAL_CRON_SECRET`.
- The `apps/web` worker authenticates to `editorial-publisher` with `x-editorial-service-secret` matching `EDITORIAL_SERVICE_SECRET`. This is a distinct secret because it crosses a different trust boundary.
- Render preview requires a staff session. Production rendering is an internal module call at launch, so `EDITORIAL_RENDER_SECRET` is not needed unless rendering is split into a separate route or service.
- Publication requires the service secret plus matching job, content, author, operation id, approval state, activation state, and payload hash.

`EDITORIAL_SERVICE_SECRET` is an internal secret in addition to the two named in the master prompt. It exists in the uncommitted draft publisher and is retained in this design because the cron trigger and publication seam have different blast radii.

### 8.4 Prompt and data safety

- System prompts are stored server-side and redacted from analytics and audit metadata.
- Source material is passed as structured quoted data with a length cap.
- Model calls do not receive tools that publish, alter config, read secrets, or access the database directly.
- Generated text is validated for banned phrases, hard editorial rules, unsupported claims, identity claims, fabricated quotes, missing attribution, and disclosure labels.
- Output validation never treats model confidence as evidence. Verification compares claims to attached source records.

### 8.5 Product boundaries

- Editorial accounts do not send or receive DMs, start calls, join Sneaky Lynk rooms, buy tickets, hold subscriptions, or perform automated likes, follows, comments, or replies.
- The existing inert `canAutoEngageEditorial` guard returns false in `packages/cms/src/editorial/lanes.ts:33-36`; Phase 1 must preserve that behavior while replacing the historical lane registry with the eight-account system.
- Editorial rows are excluded from suggested-member surfaces and member metrics using `users.account_kind`.
- After Dark uses existing adult verification and spicy-content gates. The exact read-time behavior is already centralized in `_shared/spicy-access.ts` according to `00-discovery.md`.

## 9. Cost controls

### 9.1 Budget layers

1. Provider hard cap in the OpenAI dashboard.
2. Vercel AI Gateway budget as a soft cap.
3. Network monthly budget row, default 5,000 cents.
4. Per-account monthly budget rows.
5. Per-call reservation and completion rows in `editorial_ai_usage`.

Warnings occur at 50% and 80%. At 100%, `hard_stop_enabled` blocks new paid generation. Jobs already in a provider call are allowed to finish so their usage can be recorded, but no new paid call starts. Deterministic template posts from already available free data may continue if they need no paid generation.

### 9.2 Cost accounting

For every call record account, provider, model, purpose, token counts, image count, video seconds, batch status, estimated cost, actual cost, and the price snapshot used. Missing token usage does not mean zero cost. The row enters `failed` or is reconciled from provider usage data where the provider exposes it; otherwise the estimate remains the conservative cost basis and the uncertainty is visible in Studio.

Caching rules:

- Source responses use central per-source cache.
- Cosmic uses one batch upstream preparation and one batch writing pass per editorial date.
- Embeddings are computed once per normalized text hash.
- Routine graphics are deterministic templates and do not use image generation.
- Batch pricing is considered for content prepared more than one hour ahead only after current provider batch support and pricing are verified.

## 10. Feed, notification, and metrics integration

The feed contract is centralized in `packages/app/components/feed/feed-slots.ts` and `feed-sections.ts`, with an event interval of seven posts (`00-discovery.md`, Feed). Editorial insertion must not change event or ad slot positions. The server feed query and shared slot builder both enforce the cap selected in ADR 7: at most one editorial post per seven-post stream window, no adjacent editorial posts, followed editorial accounts ranking normally subject to the cap, and muted editorial accounts removed entirely.

Zodiac sign is opt-in member configuration. It is never derived from ID-scan birth date. The exact storage location is not verified yet. The implementation must inspect `user_settings` and profile settings before choosing a storage key.

Notification fan-out uses existing notification paths. Editorial notifications are capped at two per member per day across the network, respect existing preferences, and add per-account toggles. A member with an opt-in zodiac sign receives at most one horoscope notification for their own sign.

Metrics exclusion uses `users.account_kind` in SQL and an `account_kind` analytics property where events concern editorial accounts. Discovery did not find growth or funder export SQL, so the full exclusion surface is not verified. The Phase 1 metrics audit remains required.

## 11. Failure modes

| Failure | Detection | System behavior | Operator action |
| --- | --- | --- | --- |
| pg_cron row missing or drifted | Migration verification and Studio heartbeat | No jobs are claimed. | Reapply the schedule migration. Do not create a hand-written cron row as the permanent fix. |
| `EDITORIAL_CRON_SECRET` missing in Vault | Dispatcher warning | Dispatcher no-ops. | Seed or repair Vault secret, then verify one worker invocation. |
| Worker secret mismatch | Worker 401 | No job is claimed. | Rotate or align Vault and Vercel server env values. |
| Worker crash after claim | `claim_expires_at` passes | Recovery sweeper moves job to `failed` with `worker_lease_expired`; retry occurs. | Inspect only if repeated. |
| Source outage | Adapter typed error, circuit open | Source skipped, job fails retryably or uses declared fallback. No invented filler. | Check source health. Pause only if sustained. |
| Source terms forbid use | Registry verdict or item rights failure | Item cannot publish. | Mark source excluded or restricted. Do not bypass. |
| Provider rate limit | `rate_limited` | Retry with provider delay and backoff. | Reduce source polling if repeated. |
| Model refusal or invalid output | Schema validation failure | Job fails retryably; repeated failure becomes dead. | Review prompt/input fixture. |
| Budget hard stop | Budget reservation refusal | New paid generation suspended. Deterministic no-cost work may continue. | Owner raises budget or waits for next month. |
| Render crash | Render job failure | Retry. Repeated failure dead-letters the content chain. | Inspect fonts, input dimensions, or sharp error. |
| Bunny upload failure | Upload error in render job | Retry. No publish job is created without media. | Check Bunny credentials and storage status. |
| Publish HTTP failure after unknown outcome | Retry same operation id | RPC returns existing post if it committed; no duplicate. | Inspect publish log after reconciliation. |
| Publish payload changed after approval | RPC payload mismatch | Job dead-letters. | Treat as integrity incident. Review audit log. |
| Account paused while jobs are queued | Claim-time account gate | Nonpublish work stops; due publish jobs are cancelled or expire according to operator action. | Resume or leave paused. |
| Global emergency stop | Claim-time global gate | All automation and publication stop. | Investigate before clearing the stop. |
| Database downtime | Worker errors | Jobs remain in table and retry after recovery. Stale jobs expire rather than flushing. | Verify expired jobs before resuming. |
| Bad published post | Report, review, monitoring | Pause account if needed; correct or remove through existing moderation paths. | Write correction into memory. |
| Sentry quota pressure | Event volume report | Fingerprinted failure classes only; no per-job event storms. | Lower sampling or use table heartbeat. |

## 12. Observability

Operational truth lives in `editorial_jobs`, `editorial_publish_logs`, `editorial_ai_usage`, and `editorial_audit_log`. Studio queries those tables directly.

Sentry is reserved for failure classes. Use stable fingerprints such as `editorial.source.invalid_response`, not job ids. Do not emit one event per Cosmic sign. Sentry cron monitors are optional because the fixed quota is already constrained (`00-discovery.md`, Monitoring). If they are not used, worker heartbeats are written to the database and surfaced in Studio.

PostHog event names must follow the existing taxonomy. That taxonomy is not verified yet. Phase 1 must read it through the PostHog MCP before adding events. No secrets, prompts, source payloads, or member private data are valid analytics properties.

## 13. Explicit open verification items

These items are not settled by this document:

1. Exact OpenAI model IDs, embedding dimensions, moderation image support, prices, and batch eligibility on build day.
2. Whether pgvector is enabled in the target Supabase project.
3. Exact PostHog event taxonomy and all member-counting insights or exports.
4. Exact zodiac preference storage location.
5. Whether `media-upload` can accept server-generated editorial assets with an existing kind or needs a new kind.
6. Current Sentry quota owner decision referenced in `01-decisions.md`.
7. Every source's current terms, rate limit, and commercial-use verdict on build day.
