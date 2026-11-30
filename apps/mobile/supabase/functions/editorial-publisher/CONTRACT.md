# Editorial scheduler contract

This file is the exact contract shared by `20261129220000_ai_editorial_network.sql`, `editorial-dispatcher`, and `editorial-publisher`.

## Job states

`editorial_jobs.status` is exactly one of:

- `pending`
- `claimed`
- `running`
- `succeeded`
- `failed`
- `dead`
- `cancelled`
- `expired`

`queued` and `manual_review` are not job statuses.

State meanings:

- `pending`: ready for a future or current claim.
- `claimed` and `running`: inside a worker lease.
- `failed`: retryable failure. It must have a future `run_at` and backoff metadata.
- `succeeded`, `dead`, and `cancelled`: terminal completion states.
- `expired`: terminal freshness expiry set by `editorial_expire_stale_jobs`.

`editorial_claim_jobs` increments `attempts` when a lease is created. A failed worker completion passes that same attempt count back to SQL. A dispatcher deferral before invoking a worker passes one attempt fewer because no unit of work started.

`editorial_expire_stale_jobs` expires rows whose freshness window has passed. It also releases stale claimed or running leases to `pending` with `run_at` thirty seconds in the future when the row is still fresh.

## editorial_complete_job

Exact RPC arguments:

```text
editorial_complete_job(
  p_job_id uuid,
  p_status text,
  p_post_id integer default null,
  p_error text default null,
  p_attempts integer default null,
  p_next_run_at timestamptz default null,
  p_backoff jsonb default null
)
```

Accepted completion statuses are `pending`, `succeeded`, `failed`, `dead`, and `cancelled`. `expired` is reserved for the expiry function. The job must currently be `claimed` or `running`.

Validation rules:

- `failed` requires a positive attempt count below `max_attempts`, a future `p_next_run_at`, and object-valued `p_backoff`.
- `pending` requires `p_next_run_at` so a released job cannot hot-loop.
- `dead` and `cancelled` require an error reason.
- `succeeded` cannot carry an error.
- Terminal statuses cannot carry retry fields.
- `p_post_id` is a positive integer and is valid only for `succeeded`.
- A succeeded `publish` job requires `p_post_id`.

The RPC updates `status`, `run_at`, `published_post_id`, `attempts`, `backoff`, lease fields, finish time, and error fields in one statement. On successful publication it also updates the linked `editorial_content.published_post_id` and marks that content `published`, rejecting a conflicting existing post id. Execute permission is granted only to `service_role`.

## Manual review and defects

The chosen manual review behavior is cancellation. When content fails a publish-time content rule, the publisher sets `editorial_content.status` to `review`, writes a `suppressed` publish log with the reason, and completes the job `cancelled` with that reason.

System defects complete `dead`. Missing job references, missing account or content rows, content-account mismatches, invalid author ids, missing idempotency keys, and non-publish job types are defects.

Operational stops refuse publication before the write-path RPC. Emergency stop, inactive accounts, disabled production publishing, and budget hard stop are control-plane suppressions. For those states the publisher writes a `suppressed` publish log on a best-effort basis and completes an active leased publish job as `cancelled` with that reason. A paused account releases the job to `pending` ten minutes in the future without consuming the attempted unit, so the job can resume only after the account is active and every guard passes again. These rules prevent a leased row from waiting for the sweeper. Lease expiry is the backup path for every refusal if a completion write fails.

## Publish eligibility rechecks

Immediately before calling `create_post_idempotent`, the publisher rechecks:

- active account status through `status` and `automation_state`
- `production_publish_enabled = true`
- `editorial_system_settings.emergency_stop` and `production_publishing_enabled`, plus the process-wide `EDITORIAL_EMERGENCY_STOP` flag and account `config` or `metadata` emergency stop flags
- the `editorial_budget_hard_stop(p_account_id)` RPC, which evaluates active account and network budget rows against succeeded usage rows
- content approval state in `editorial_content.status`
- licence and reuse permission
- classification, visibility, and the stored `is_nsfw` flag

Editorial copy always requires `editorial_content.licence` and `editorial_content.reuse_allowed = true`. Media posts additionally require every publishable row in `editorial_media_assets` to have `licence` and `reuse_allowed = true`. Publishable asset kinds are `image`, `video`, `gif`, `live_photo`, and `render`; `render` maps to the post media type `image`.

After Dark accounts and `adult_editorial` content require all of the following:

- classification `after_dark`
- stored `is_nsfw = true`
- explicit `followers` visibility; `public` and `private` are refused
- account approval mode `manual_always`
- content status `approved`, `scheduled`, or `published`
- a fresh matching approval

Any content with `approval_required = true` or missing approval metadata also requires a fresh matching approval. `approval_required = false` bypasses that requirement only outside the After Dark lane. A fresh matching approval is the newest review-transition row for the same `content_id` and `account_id`; it must have action `approved` and a valid non-future `created_at`. A newer rejection, change request, cancellation, submission, or publication transition means there is no fresh approval.

Anything uncertain is cancelled for manual review rather than published.

## Tables and identifiers

Post identifiers are integer in editorial tables. This matches live `posts.id integer`. `post_publish_requests.post_id` remains bigint in the existing post-publish table, but it is numerically compatible and is not an editorial table.

The publisher uses these exact fields:

- `editorial_accounts`: `id`, `user_id`, `slug`, `status`, `automation_state`, `approval_mode`, `production_publish_enabled`, `config`, `metadata`
- `editorial_content`: `id`, `account_id`, `kind`, `status`, `body`, `post_kind`, `text_theme`, `location`, `slides`, `visibility`, `classification`, `is_nsfw`, `licence`, `reuse_allowed`, `approval_required`, `published_post_id`
- `editorial_media_assets`: `content_id`, `kind`, `url`, `thumbnail_url`, `mime_type`, `live_photo_video_url`, `licence`, `reuse_allowed`, `status`
- `editorial_jobs`: `id`, `account_id`, `content_id`, `job_type`, `status`, `idempotency_key`, `attempts`, `max_attempts`, `published_post_id`, freshness and lease fields
- `editorial_approvals`: `content_id`, `account_id`, `action`, `created_at`

`editorial_publish_logs` uses `operation_key`, not `idempotency_key`. The value written there is the job idempotency key. Both keys match `^[a-zA-Z0-9_-]{8,120}$`. Log rows use integer `post_id`, object `request_payload`, object `response_payload`, and one of `attempted`, `succeeded`, `failed`, `duplicate`, or `suppressed` as status. `operation_key` is unique, so a retry upsert records the latest outcome for that operation. Log payloads do not contain source payloads or secrets.

When `editorial_content.post_kind` is null, the publisher infers `media` only when at least one publishable asset exists and otherwise infers `text`. An explicit `post_kind` wins over that inference.

## create_post_idempotent seam

The publisher never inserts into `posts`, `posts_media`, or `post_text_slides`. It calls only:

```text
create_post_idempotent(p_author_id integer, p_operation_id text, p_payload jsonb)
```

The operation id is the editorial job idempotency key. The payload keys are `content`, `post_kind`, `text_theme`, `location`, `is_nsfw`, `visibility`, `slides`, and `media`. Text posts use at most 6 slides of 2000 characters each. Media posts use 1 to 10 media items. The returned post id must be a positive integer.

## Dispatcher transport

The dispatcher sends only `jobId` and `idempotencyKey` to internal workers. It uses `x-cron-secret`, `x-editorial-service-secret`, or `x-editorial-render-secret` as shared secrets. It does not send the Supabase service-role bearer to `EDITORIAL_PUBLISHER_URL` or any configurable worker URL.

The backoff calculation is duplicated inside `editorial-dispatcher` because Supabase Edge Function deployment cannot rely on imports across sibling function directories. The publisher keeps its copy in `editorial-core.ts`; both use base 60 seconds, doubling per claimed attempt, capped at 1800 seconds.
