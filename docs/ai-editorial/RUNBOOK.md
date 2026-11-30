# AI Editorial Network runbook

Status: operational procedure for the system designed in `docs/ai-editorial/02-system-design.md`. Uncommitted draft implementation exists in the working tree, but the system is not merged or verified. Do not use this runbook as evidence that any table, route, or job is production-ready.

## 1. Operating rules

1. Production publishing is owner-controlled account by account. Seeded paused accounts are not active merely because code has merged.
2. Never copy secrets into SQL, tickets, logs, screenshots, Sentry, PostHog, or chat. Record only present or missing state.
3. Never flush expired jobs after downtime. Let freshness rules expire stale work.
4. Never invent content when a source fails. Skip, use a declared fallback, or publish nothing.
5. When a check fails, diagnose the cause before retrying.
6. Use the Studio for normal operations. Use SQL only for inspection or emergency repair, and record every manual repair in `editorial_audit_log`.
7. Source terms and provider limits are rechecked on activation day. `docs/ai-editorial/SOURCES.md` is the starting index, not permanent proof.

## 1.1 Automation environment contract

Vault rows used by the pg_cron database function:

- `EDITORIAL_DISPATCHER_URL` is the full Edge Function URL for `editorial-dispatcher`, for example `https://<project-ref>.supabase.co/functions/v1/editorial-dispatcher`. This is the preferred row.
- `EDITORIAL_CRON_SECRET` authenticates the pg_cron HTTP call to `editorial-dispatcher` with `x-cron-secret`.
- `EDITORIAL_WORKER_URL` is a legacy Vault fallback for the dispatcher URL. Do not add it to new deployments. It exists only so deployments created before `EDITORIAL_DISPATCHER_URL` continue to work.

Environment used by the `editorial-dispatcher` Edge Function:

- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` access the job RPCs.
- `EDITORIAL_CRON_SECRET` verifies `x-cron-secret` from pg_cron.
- `EDITORIAL_GENERATION_WORKER_URL` is the web worker URL for `plan`, `ingest`, `generate`, and `horoscope_generate` jobs.
- `EDITORIAL_RENDER_WORKER_URL` is the web worker URL for `render` jobs.
- `EDITORIAL_WEB_WORKER_URL` is the shared web worker fallback when either explicit worker URL is absent.
- `EDITORIAL_WORKER_URL` remains a backward-compatible shared fallback in the Edge Function environment. It must not be used as the pg_cron dispatcher URL in new deployments.
- `EDITORIAL_RENDER_SECRET` authenticates dispatcher calls to the web worker endpoints with `x-editorial-render-secret`.
- `EDITORIAL_PUBLISHER_URL` is the `editorial-publisher` Edge Function URL. When absent, the dispatcher derives it from `SUPABASE_URL`.
- `EDITORIAL_SERVICE_SECRET` authenticates dispatcher calls to `editorial-publisher` with `x-editorial-service-secret`.

Environment used by the web worker routes:

- `EDITORIAL_RENDER_SECRET` is the primary secret for worker and render calls.
- `EDITORIAL_CRON_SECRET` is still accepted by the web worker authentication shim for compatibility.
- `SUPABASE_URL` or the existing public Supabase URL variable, plus `SUPABASE_SERVICE_ROLE_KEY`, access editorial tables.
- Provider keys such as `OPENAI_API_KEY` or `AI_GATEWAY_API_KEY` enable paid generation. Their presence is never proof that generation is enabled because `editorial_system_settings.paid_generation_enabled` remains a separate gate.

Environment used by `editorial-publisher`:

- `EDITORIAL_SERVICE_SECRET` is the preferred publisher authentication secret.
- `EDITORIAL_CRON_SECRET` remains a compatibility fallback when no service secret is configured.
- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` access editorial tables and the create-post RPC.

## 1.2 Automation bootstrap and stop behavior

Account activation and schedule activation are coordinated in the database. Setting an editorial account to `active` activates its paused schedules within their validity windows. Setting the account to `paused` or `suspended` pauses its active schedules. The seeded accounts and schedules remain paused until an operator makes that explicit account change.

The pg_cron dispatcher function runs `editorial_bootstrap_automation()` before calling the Edge dispatcher. Activation also runs the same bootstrap in the activation transaction. Plan jobs use deterministic hourly idempotency keys and are inserted only for active accounts with active schedules while paid generation is enabled. Source ingest jobs use deterministic hourly idempotency keys for enabled configured sources. Because `editorial_jobs.account_id` is mandatory and account-specific source assignment is not implemented, each network ingest job has one deterministic active account as its queue owner. The queue owner does not mean the source belongs to that account.

`editorial_claim_jobs` checks `editorial_system_settings.emergency_stop` before locking or claiming any row. A missing settings row is fail-closed. The publisher never calls create-post when an operational stop is visible. Emergency stop, inactive accounts, disabled production publishing, and budget hard stop complete a leased publish job as `cancelled` after a best-effort suppressed publish log. A paused account releases the leased job to `pending` ten minutes later without consuming the attempted unit. Every guard runs again before any later publication. If a completion write fails, lease expiry remains the backup safety path.

Generation retry convergence uses `editorial_content.generation_operation_key` for new generation writes. The column is nullable and existing rows are not backfilled. Workers still read the older metadata key as a compatibility fallback.

## 2. Daily operations

### 2.1 Morning check

Perform once per day before the first scheduled editorial window.

1. Open `/ai-studio`.
2. Check the dashboard for:
   - failed or dead jobs
   - source circuit breakers
   - drafts awaiting approval
   - accounts approaching budget warning thresholds
   - dispatcher heartbeat age
   - publish success rate
3. Review Wire, Legacy, Culture, and After Dark items that require manual approval.
4. Check the calendar in `America/New_York` for duplicate or missing slots.
5. Confirm the global emergency stop is in the expected state.

Escalate to the owner before activation changes, paid-plan changes, source-term exceptions, or any request to publish outside the approved schedule.

### 2.2 Database inspection queries

Use these after the schema exists. They are read-only.

Due or stuck jobs:

```sql
select id, job_type, account_id, content_id, status, run_at, publish_at,
       attempt, max_attempts, last_error_code, claimed_by, claimed_at, heartbeat_at
from public.editorial_jobs
where status in ('claimed', 'running', 'failed', 'dead')
order by run_at asc
limit 100;
```

Dispatcher health:

```sql
select jobname, schedule, command, active
from cron.job
where jobname = 'editorial-dispatcher-every-minute';
```

The command must call the dispatcher function. It must not contain the secret.

Recent publishes:

```sql
select account_id, content_id, post_id, operation_id, outcome, error_code,
       started_at, finished_at
from public.editorial_publish_logs
order by id desc
limit 50;
```

Spend this month:

```sql
select account_id, provider, model, purpose,
       sum(actual_cost_cents) as actual_cost_cents,
       sum(estimated_cost_cents) as estimated_cost_cents
from public.editorial_ai_usage
where created_at >= date_trunc('month', now())
group by account_id, provider, model, purpose
order by actual_cost_cents desc nulls last;
```

Audit recent control changes:

```sql
select actor_type, actor_user_id, action, entity_type, entity_id, created_at
from public.editorial_audit_log
order by id desc
limit 100;
```

## 3. Pause and resume

### 3.1 Pause one account

Use Studio account settings. The operation must set `automation_state = 'paused'` and write an audit row.

Effect:

- New jobs for the account are not claimed.
- Manual review remains visible.
- Already running work finishes or fails its current unit. It cannot start a new irreversible publish after the pause is visible to the publish guard.
- Queued publish jobs remain until cancelled, expired, or the account resumes before their freshness expiry.

Use pause for source problems, quality problems, repeated generation failures, or any post that needs review.

### 3.2 Resume one account

1. Resolve or document the cause of the pause.
2. Inspect dead, failed, expired, and cancelled jobs for the account.
3. Decide whether missed slots stay missed. Do not backfill a burst unless the owner approves.
4. Resume in Studio.
5. Verify one low-risk job reaches the expected next state.
6. Record the reason in the audit note or linked incident.

### 3.3 Emergency stop

Use Settings for the global emergency stop. This sets `editorial_system_settings.emergency_stop = true`.

Effect:

- Workers do not claim new jobs.
- Publish guards refuse new publication.
- In-flight provider calls may finish so usage can be recorded.
- Studio remains available for inspection and cancellation.

Clear the stop only after the incident cause is known, corrective action is in place, and the owner agrees when production content was affected.

## 4. Production activation procedure

Activation is separate for each account. Launch order is Cosmic, Legacy, Culture, then Unseen, Multiverse, Escapes, Wire, and After Dark one at a time. Do not activate the next account while the current account has unresolved launch findings.

### 4.1 Preconditions for every account

Complete every item before flipping any production flag:

1. Written owner approval for the exact account, date, approval policy, cadence, and budget.
2. Non-production end-to-end pass for the account, including web and native screenshots.
3. All rows for that account in `docs/ai-editorial/TRACEABILITY.md` linked to merged implementation and passing verification.
4. Source registry entries current on activation day, with terms URL, checked date, commercial-use verdict, attribution string, and launch state.
5. Required provider keys present in server env. Studio shows present state without exposing values.
6. Missing optional keys have their adapters marked `unconfigured`.
7. OpenAI project hard spend limit confirmed in the provider dashboard.
8. Vercel AI Gateway budget configured if the gateway remains the selected provider layer.
9. Network and account rows exist in `editorial_budget_limits`.
10. Account persona, banned phrases, system prompt, templates, disclosure text, schedule, daily cap, and approval policy reviewed.
11. Feed label, profile badge, attribution, mute behavior, and metrics exclusion verified in non-production.
12. Red team and independent verifier have no open findings for the account.
13. Rollback rehearsal complete for pause, production disable, cancel, and correction.
14. Sentry event design confirmed against the fixed quota. Operational detail remains in database tables.

### 4.2 Activation steps

Use Studio Settings or the account screen. Do not edit production flags directly in SQL except during an emergency repair.

1. Confirm the account is still paused.
2. Set the account budget and approval policy. After Dark must be manual-always.
3. Enable paid generation globally if it is not already enabled and this account requires it.
4. Enable global production publishing if this is the first production account. This is a network-level owner action.
5. Set the account `production_publish_enabled` flag. Record the owner user id and timestamp.
6. Resume the account by setting its status to active. The database activates the paused schedules and queues the deterministic bootstrap work in the same transaction when the global gates allow it.
7. Watch the first planned job chain end to end.
8. Verify the first post on web and native:
   - correct account and avatar
   - AI-assisted editorial label
   - account-specific disclosure
   - attribution and outbound source links
   - correct media and alt text
   - correct feed position and no displacement of event or ad slots
9. Verify exactly one audit row or one coherent audit batch for the activation.
10. Monitor the account for at least one full scheduled day before activating another account.

### 4.3 Account-specific activation checks

| Account | Extra checks before activation |
| --- | --- |
| Cosmic | Twelve-post staging run, correct sign order, ten-minute spacing, uniqueness after retry, one notification at most per opted-in member, entertainment label, no health/legal/financial advice |
| Legacy | Sensitive-claim manual routing, rights metadata on every archival asset, no fabricated archival media or quotes, link-only treatment for restricted archives |
| Culture | Living-person privacy fixtures pass, music metadata licence rules pass, manual review for private-life claims |
| Unseen | Science/theory/folklore labels pass, NASA asset copyright rules pass |
| Multiverse | IGDB remains unconfigured unless written commercial approval exists; metadata-only rule enforced |
| Escapes | Concept art labels pass, no AI-generated real estate or vehicle presented as real or bookable |
| Wire | Two independent sources for material claims, manual review for allegations, no quota filler posts |
| After Dark | Manual approval always, adult/spicy gates pass, public-domain or licensed artwork only, no photoreal AI people |

## 5. Rollback triggers and actions

Rollback does not mean deleting evidence. Stop publication first, then correct or remove content through existing moderation paths.

### 5.1 Immediate rollback triggers

Pause the account and consider disabling its production flag when any of these occurs:

- Missing AI-assisted disclosure on a published post
- Missing required source attribution or licence credit
- Unsupported claim about a living person
- Fabricated quote or fabricated archival artifact
- Wire material claim published with fewer than two independent sources
- After Dark bypass of manual approval or adult/spicy gates
- Duplicate posts from retry behavior
- More than one editorial post in a seven-post feed window or displaced event/ad slots
- Member metrics include editorial accounts
- Budget hard stop fails
- Emergency stop fails to block claiming or publishing
- Source terms are discovered to forbid the current use
- Production activation occurred without owner approval

### 5.2 Rollback steps

1. Pause the account in Studio.
2. If the issue affects more than one account or the publish guard itself, enable the global emergency stop.
3. Disable `production_publish_enabled` for the affected account when production access itself is unsafe.
4. Cancel nonterminal publish jobs that have not started their publish RPC.
5. Let expired jobs expire. Do not requeue stale posts.
6. Identify published posts through `editorial_publish_logs` and `editorial_content.post_id`.
7. Correct or remove posts using existing DVNT moderation and post-management paths.
8. Add a correction memory row when content is corrected.
9. Record actions in the audit log or incident note.
10. Re-run the failing verification as a regression test before reactivation.

## 6. Incident procedures

### 6.1 Dispatcher stopped

Symptoms: no new claimed jobs, dashboard heartbeat stale, cron row missing or inactive.

1. Inspect `cron.job` for `editorial-dispatcher-every-minute`.
2. Verify `EDITORIAL_CRON_SECRET` exists in Vault. Do not print the value.
3. Check worker deployment availability.
4. Reapply the schedule migration rather than creating a permanent hand-written cron row.
5. After recovery, inspect due jobs. Let stale jobs expire according to freshness policy.

### 6.2 Jobs stuck in `claimed` or `running`

1. Compare `claim_expires_at` and `heartbeat_at` with `now()`.
2. Check whether the worker deployment crashed or timed out.
3. Let the recovery sweeper move expired leases to `failed`.
4. Retry only after the failure class is known.
5. If no sweeper exists yet, mark the implementation incomplete. Do not manually flip rows as routine operations.

### 6.3 Source outage

1. Confirm whether the adapter returned `timeout`, `upstream_unavailable`, `rate_limited`, or `invalid_response`.
2. Check the circuit state in Studio.
3. Confirm the outage with a single manual request or provider status page where one exists. Do not poll repeatedly.
4. Let the declared fallback run if one exists.
5. If no fallback exists, skip the slot. No filler content.
6. Record the outage window and affected slots.

### 6.4 Source terms problem

1. Set the source launch state to `unconfigured` or `excluded` as appropriate.
2. Pause affected accounts if the source is required.
3. Quarantine source items whose reuse flag is no longer valid.
4. Review already published posts that used the source.
5. Ask the owner before seeking permission, partnership, or a paid licence.

### 6.5 Model provider outage or refusal spike

1. Check whether errors are provider outages, schema invalid output, safety refusals, or budget refusals.
2. Do not retry in a tight loop. Job backoff handles retry timing.
3. Pause generation-heavy accounts if valid output cannot be produced.
4. Deterministic free-data posts may continue only when they require no paid generation.
5. Record affected jobs and cost rows.

### 6.6 Budget warning or hard stop

At 50% or 80%, review spend by account and model. Look for retry storms, embedding recomputation, missing cache hits, or unexpected image/video usage.

At 100%:

1. Confirm `hard_stop_enabled` blocked new paid generation.
2. Check in-flight usage rows and reconcile them.
3. Confirm deterministic no-cost posts behave as designed.
4. Ask the owner whether to raise the monthly budget or wait for the next period.
5. If the provider dashboard cap was hit, treat it as a budget-control incident because application-level accounting should have stopped first.

### 6.7 Duplicate publish suspected

1. Query `post_publish_requests` by the operation id.
2. Query `posts` for the author and time window.
3. Query `editorial_publish_logs` for retries.
4. If two posts share one operation id, treat it as a severity-one seam failure and pause publishing.
5. Do not delete rows until the evidence is captured.

### 6.8 Bad or inaccurate post

1. Pause the account if the issue is systemic.
2. Capture the post id, content id, job id, source rows, generated output, approval rows, and publish log.
3. Correct or remove through existing moderation tools.
4. Add correction details to `editorial_account_memory`.
5. Write a regression fixture before reactivating.

### 6.9 Render failures

1. Inspect whether the failure is font loading, template data, source image fetch, rasterization, sharp, or Bunny upload.
2. Verify fonts are ttf, otf, or woff.
3. Check input dimensions and byte limits.
4. Retry the job only after the failing input is identified.
5. If one brand fails repeatedly, pause that account rather than degrading all accounts.

### 6.10 Publish seam failure

1. Check machine authentication, job binding, approval state, activation state, payload hash, and the `editorial-publisher` response.
2. Inspect whether `create_post_idempotent` committed. Retry with the same operation id.
3. Never repair by inserting directly into `posts` or `posts_media`.
4. If create-post validation or the publisher payload contract changed, update editorial tests and the final payload builder together.

### 6.11 Database or Vercel downtime

1. Do not manually replay every missed job.
2. After recovery, inspect `run_at`, `publish_at`, and `expires_at`.
3. Fresh jobs can run. Stale jobs must expire.
4. Review Cosmic carefully. A morning horoscope published at night is a freshness failure.
5. Record downtime and affected slots.

## 7. Key and secret rotation

### 7.1 `EDITORIAL_CRON_SECRET`

Storage locations:

- Supabase Vault for the pg_cron dispatcher
- server-only env for the dispatch receiver that verifies cron calls

Rotation:

1. Generate a new high-entropy secret outside the repo.
2. Update the receiving server env first in a way that supports deployment rollback.
3. Update the Vault secret with `vault.create_secret` or the current Supabase Vault rotation procedure. Do not print the value.
4. Deploy or roll out env changes.
5. Verify one dispatcher invocation and one worker authentication success.
6. Verify no 401 spike in worker logs.
7. Remove or replace the old Vault row according to current Supabase Vault behavior. Exact Vault rotation behavior must be checked in current Supabase docs before the first rotation.

### 7.2 `EDITORIAL_SERVICE_SECRET`

Storage locations:

- server-only env for the `apps/web` worker
- server-only env for `editorial-publisher`

Rotation:

1. Generate a new high-entropy secret outside the repo.
2. Update the publisher env and deploy it.
3. Update the web worker env and deploy it.
4. Verify one non-production publish rehearsal.
5. Check for authentication failures without logging either secret.

### 7.3 Provider keys

Rotate `OPENAI_API_KEY`, `AI_GATEWAY_API_KEY`, `NASA_API_KEY`, `SI_API_KEY`, Twitch credentials, and optional provider keys in their provider dashboards. Update only server env. Confirm Studio shows present. Never commit or screenshot the value.

If a key is missing, mark the adapter `unconfigured`. Do not mock its output.

### 7.4 Bunny credentials

Follow the existing DVNT Bunny rotation path. Editorial rendering must use the same server-side storage credentials and must not introduce a second copy in client-accessible env.

## 8. Weekly operations

Once per week:

1. Review cost per post and projected month-end spend.
2. Review source health, cache hit rate, rate-limit incidents, and circuit openings.
3. Review dead jobs by failure class.
4. Review approval queue aging.
5. Review engagement per dollar, but do not tune for outrage or raw engagement at the expense of accuracy.
6. Review corrections and add recurring causes to generation validation.
7. Re-read changed source terms when a provider announces changes.
8. Confirm editorial accounts remain excluded from suggested-member surfaces and member exports.

## 9. Monthly operations

At month end:

1. Export or record `editorial_ai_usage` totals by account, provider, model, and purpose.
2. Compare application spend with provider dashboard spend. Investigate material differences.
3. Review whether budgets need owner-approved changes for the next month.
4. Rotate keys according to the owner security schedule or immediately after suspected exposure.
5. Review eight-account voice separation and template differentiation.
6. Review Sentry usage against the fixed quota and adjust sampling only deliberately.

## 10. Change control

These changes require owner approval before implementation or activation:

- production activation for any account
- paid plan, paid API tier, or card on file
- use of an unclear, restricted, or non-commercial source
- IGDB partner application or similar partner program
- schema changes to existing non-editorial tables beyond additive approved changes
- feed ranking changes for member posts
- native modules
- AI video activation
- AI image defaults changing from off to on

Record approvals with date, approver, scope, and expiry or rollback condition.
