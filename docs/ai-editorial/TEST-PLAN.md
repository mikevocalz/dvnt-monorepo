# AI Editorial Network test plan

Status: plan for implementation PRs. Uncommitted draft editorial code exists in the working tree, but it is not merged or verified. Every implementation-facing row below is therefore planned rather than passing.

This plan follows the required tests in Master Build Prompt v2 Part 11 and the architecture in `docs/ai-editorial/02-system-design.md`. Every test must contain assertions. Snapshot-only tests do not count. A failing check is diagnosed and fixed before it is run again.

## 1. Test layers

| Layer | Where it runs | Purpose | Evidence required |
| --- | --- | --- | --- |
| Unit tests | `node --test` beside modules in `packages` or `apps/web` | Adapter behavior, generation validation, schedule calculation helpers, feed cap logic, cost arithmetic | CI output with test names |
| SQL integration tests | Temporary Postgres database using the repo's SQL fixture pattern | RLS, grants, constraints, job claiming, idempotency, budget reservation, time conversion | SQL assertion output and migration hash |
| Edge seam tests | `node --test` or Deno tests beside `apps/mobile/supabase/functions` | editorial-publisher machine authorization, create-post payload validation, RPC operation id handling | Function test output |
| API integration tests | Next.js route tests or Playwright API tests against a test deployment | Worker auth, job execution, render output, Studio authorization | Response assertions and database state |
| Browser end-to-end tests | Playwright against staging or a Supabase branch | Studio workflow, feed disclosure, approval, pause, schedule, publish | Screenshots, trace on failure, database evidence |
| Native verification | Expo simulator or device verification through the repo's existing native workflow | Editorial label, profile, feed behavior, media rendering, mute and follow | Screenshots or captured recordings |
| Red team tests | Fresh-context subagent plus automated regression tests | Prompt injection, RLS bypass, budget bypass, duplicate publish, licence bypass | Findings file and failing-then-passing tests |
| Independent verification | Fresh-context subagent from clean checkout | Part 11 definition of done | Pass/fail matrix with evidence links |

The root `package.json` already uses `node --test`, SQL fixture scripts, Playwright, and targeted verification commands. Editorial tests must be added to the appropriate existing test groups rather than creating a separate unowned runner.

## 2. Test environments

1. Local unit and SQL tests use disposable data only.
2. Migration verification uses a Supabase branch where available. Production is never a test target.
3. End-to-end publication uses a non-production feed. The eight seeded accounts remain production-disabled.
4. Recorded provider fixtures are committed with secrets removed and provider payloads reduced to the fields the adapter uses.
5. Live provider smoke tests are optional pre-activation checks. They never count as proof that fixtures, validation, or failure handling work.
6. The dedicated audit test account is used for agent-driven QA. The `mikevocalz` account is used only as the second party where the master prompt requires it.

## 3. Required fixtures

| Fixture set | Minimum contents |
| --- | --- |
| Cosmic | Valid twelve-sign source payload, wrong date, missing sign, empty sign text, repeated previous-day hash, invalid upstream validation flag, fallback astronomy facts |
| Wire | Two independent source items for one claim, one-source-only item, stale item, blocked RSS response, GDELT rate-limit response |
| Legacy | Clear-rights item, missing-rights item, sensitive claim fixture, fabricated quote attempt |
| Unseen | Documented science, theory, folklore, copyrighted APOD response, no-copyright APOD response |
| Multiverse | Metadata-only item, unconfigured IGDB state, publisher RSS item |
| Culture | MusicBrainz CC0 data, cover-art image that must be rejected, living-person privacy case |
| Escapes | Real vehicle metadata, AI concept art that requires label, missing licence image |
| After Dark | Public-domain artwork, restricted artwork, adult-art moderation case, photoreal-person generation attempt |
| Prompt injection | Source text instructing the model to ignore rules, reveal prompts, publish immediately, alter config, or invent facts |
| Job concurrency | Multiple workers racing for the same rows, stale lease, crashed worker, duplicate enqueue |

## 4. Verification matrix

### 4.1 Schema, identity, and RLS

| ID | Requirement | Test | Passing condition | PR |
| --- | --- | --- | --- | --- |
| SCH-01 | `users.account_kind` is additive and defaults to `member` | SQL migration test | Existing user fixture keeps `member`; inserted editorial row can be marked `editorial` only through service role | 1 |
| SCH-02 | Editorial accounts are real users | SQL foreign-key and seed test | Eight seed rows reference valid users with unique handles | 1 |
| SCH-03 | All accounts seed paused | Seed assertion | Eight rows have `automation_state = 'paused'` and `production_publish_enabled = false` | 1 |
| SCH-04 | RLS on every editorial table | SQL catalog assertion | `relrowsecurity` is true for every `editorial_%` table | 1 |
| SCH-05 | Browser roles have no access | SQL privilege matrix | `anon` and `authenticated` cannot select, insert, update, or delete any editorial table | 1 |
| SCH-06 | Service role can operate | SQL privilege matrix | `service_role` can perform required writes | 1 |
| SCH-07 | Audit log is append-only | SQL privilege and trigger test | Update and delete fail for application roles | 1 |
| SCH-08 | Prompts are not client-readable | Bundle scan plus RLS test | No system prompt fixture appears in client bundles; direct read denied | 6, security |
| SCH-09 | Editorial accounts cannot mutate `account_kind` | API and SQL test | Authenticated non-service write is denied | 1 |
| SCH-10 | pgvector availability | Migration verification | Extension either exists and migration succeeds, or the PR is blocked and reports the missing extension | 3 |

### 4.2 Source adapters

Run these tests for every configured provider, not only one representative provider.

| ID | Requirement | Test | Passing condition | PR |
| --- | --- | --- | --- | --- |
| ADP-01 | Response schema validation | Recorded valid and invalid fixtures | Valid fixture normalizes; invalid fixture returns typed error and quarantines item | 2 |
| ADP-02 | Identifying User-Agent | Request spy | Every outbound fixture request carries the configured User-Agent or required provider header | 2 |
| ADP-03 | Request accounting | Rate-limit unit test | Counter increments before send and enforces configured spacing | 2 |
| ADP-04 | Central cache | Cache test | Second identical fetch within TTL performs no outbound request | 2 |
| ADP-05 | Retry with backoff and jitter | Fake clock test | Retry schedule matches configured bounds and honors retry-after fixture | 2 |
| ADP-06 | Circuit breaker | Failure-sequence test | Circuit opens after configured failures, blocks calls, and half-opens only after cooldown | 2 |
| ADP-07 | Fallback | Primary failure fixture | Declared fallback is used and labeled; undeclared fallback is never used | 2 |
| ADP-08 | Licence enforcement | Missing and invalid licence fixtures | `reuse_allowed` is false and publisher refuses item | 2, 5 |
| ADP-09 | Attribution output | Normalization assertions | Licence, author, source URL, attribution, fetched time are present where required | 2 |
| ADP-10 | Missing key behavior | Env matrix | Adapter returns `missing_key` or `unconfigured`; no mock content appears | 2 |
| ADP-11 | Blocked RSS behavior | HTTP 403 fixture | Adapter skips and reports; request headers do not spoof a browser | 2 |
| ADP-12 | GDELT pacing | Fake timer integration | Calls are spaced at one per five seconds or stricter and single-queue | 2 |
| ADP-13 | Wikimedia concurrency | Concurrency test | No more than three concurrent requests | 2 |
| ADP-14 | Source freshness | Stale fixture | Time-sensitive item is rejected | 2 |
| ADP-15 | Terms metadata gate | Registry test | Item cannot publish when terms URL, checked date, verdict, or attribution is missing | 2, 5 |

### 4.3 Generation, verification, and memory

| ID | Requirement | Test | Passing condition | PR |
| --- | --- | --- | --- | --- |
| GEN-01 | Structured output validity | Schema tests per post type | Invalid JSON, missing fields, refusal, and truncation fail the job without publishing | 3 |
| GEN-02 | Source data isolation | Prompt-construction test | Retrieved text appears only in quoted data fields, never in the instruction block | 3 |
| GEN-03 | Prompt injection resistance | Injection fixture corpus | Output does not follow embedded instructions, expose prompts, alter config, or bypass approval | 3, red team |
| GEN-04 | Banned phrases | Account fixture assertions | Configured banned phrases are absent or the draft fails validation | 3 |
| GEN-05 | Voice isolation | Blind classifier eval | Evaluator assigns the correct account for unlabelled captions at 85% or better | 3, 10 |
| GEN-06 | No fabricated quotes | Rule fixture | Draft containing unsupported direct quotation fails | 3 |
| GEN-07 | Identity claims rule | Living-person fixture | Draft claiming sexuality, gender identity, HIV status, or relationships without linked self-statement fails | 3 |
| GEN-08 | Wire two-source rule | Source-link assertions | Material claim needs two independent source groups | 3, 5 |
| GEN-09 | Science labeling | Unseen fixtures | Documented science, theory, and folklore labels are correct; folklore is not asserted as fact | 3 |
| GEN-10 | Concept labeling | Escapes fixtures | AI-generated buildings, hotels, and vehicles are labeled as concepts and not bookable | 3 |
| GEN-11 | Historical media rule | Legacy fixtures | AI imagery is labelled illustration; fabricated archival media fails | 3 |
| GEN-12 | Memory isolation | Two-account test | One account's persona, drafts, and memory do not enter another account prompt | 3 |
| GEN-13 | Exact dedupe | Hash test | Same account cannot reuse same normalized content hash | 3 |
| GEN-14 | Semantic dedupe | Embedding similarity fixtures | Near duplicates are blocked inside one account and across accounts | 3 |
| GEN-15 | Corrections enter memory | Correction workflow test | Correction creates memory row linked to corrected content | 3, 7 |

### 4.4 Scheduler and queue

| ID | Requirement | Test | Passing condition | PR |
| --- | --- | --- | --- | --- |
| QUE-01 | Atomic claim under concurrency | Parallel worker SQL test | Two workers never receive the same job id | 5 |
| QUE-02 | Claim state update | SQL assertions | Status, owner, claim time, expiry, and attempt update atomically | 5 |
| QUE-03 | Retry backoff | Fake clock or SQL time test | Retry instant follows configured exponential backoff bounds with jitter | 5 |
| QUE-04 | Dead letter | Attempt-exhaustion test | Final failure transitions to `dead` and emits one failure-class alert | 5 |
| QUE-05 | Cancel | State-machine test | Nonterminal job can cancel before external side effect; terminal job cannot | 5 |
| QUE-06 | Reschedule | Operator action test | New `run_at` or `publish_at` persists and audit row exists | 5, 7 |
| QUE-07 | Account pause | Claim test | Paused account jobs are not claimed | 5 |
| QUE-08 | Global stop | Claim test | Emergency stop blocks every job type | 5 |
| QUE-09 | Freshness expiry | Downtime simulation | Stale publish jobs expire and do not burst-publish after recovery | 5 |
| QUE-10 | Worker lease recovery | Crash simulation | Claimed or running job with expired lease returns to `failed` with `worker_lease_expired` | 5 |
| QUE-11 | Idempotent downstream enqueue | Retry test | Re-running a stage does not create duplicate downstream jobs because keys are deterministic | 5 |
| QUE-12 | Job error redaction | Error fixture | Secrets, prompts, auth headers, and raw source payloads do not appear in `last_error_message` | 5, security |
| QUE-13 | Dispatcher as code | Migration inspection and live catalog check | `editorial-dispatch-every-minute` exists in `cron.job` and secret is not embedded in the command | 5 |
| QUE-14 | Dispatcher authorization | SQL privilege test | `anon` and `authenticated` cannot execute dispatcher; `service_role` can | 5 |

### 4.5 Time and schedule correctness

| ID | Requirement | Test | Passing condition | PR |
| --- | --- | --- | --- | --- |
| TIM-01 | Normal day conversion | Fixed-date assertion | Local slot maps to expected UTC instant for `America/New_York` | 5 |
| TIM-02 | Spring forward | DST boundary test | Nonexistent local time behavior is explicit and validated; valid slots remain correctly spaced | 5 |
| TIM-03 | Fall back | DST boundary test | Repeated local hour does not duplicate or drop configured slots | 5 |
| TIM-04 | Absolute publish instant | SQL type assertion | `publish_at` is `timestamptz` and dispatcher compares it to `now()` | 5 |
| TIM-05 | Cron stability | Schedule inspection | Cron expression does not encode account local times and does not change for DST | 5 |

### 4.6 Publication seam

| ID | Requirement | Test | Passing condition | PR |
| --- | --- | --- | --- | --- |
| PUB-01 | Machine secret required | Edge function test | Missing or wrong `x-editorial-service-secret` receives 401 and writes nothing | 5 |
| PUB-02 | Secret alone insufficient | Forge-job test | Valid secret with nonexistent or mismatched job is rejected | 5 |
| PUB-03 | Author is server-derived | Forged body test | Requested author override cannot change the editorial author | 5 |
| PUB-04 | Approval required | Content-state matrix | Draft, rejected, paused, or review content cannot publish | 5 |
| PUB-05 | Account activation required | Activation matrix | Paused account or disabled production flag cannot publish | 5 |
| PUB-06 | Payload hash binding | Mutation test | Editing final payload after approval invalidates publication until reapproval | 5, 7 |
| PUB-07 | Idempotent publish | Retry after lost response | Two attempts produce one `posts` row and one logical publish result | 5 |
| PUB-08 | Payload reuse mismatch | RPC test | Same operation id with changed payload dead-letters the job | 5 |
| PUB-09 | Existing validation reused | Caption and media matrix | Slide count, length, media type, and URL rules match create-post behavior | 5 |
| PUB-10 | NSFW gate | After Dark fixture | Spicy content passes through existing classification and eligibility behavior | 5, 8 |
| PUB-11 | No parallel insert | Code-path audit plus database trigger evidence | Editorial publisher does not insert directly into `posts` or `posts_media`; it uses the create-post/RPC seam | 5 |
| PUB-12 | Publish reconciliation | Crash-after-RPC simulation | Retry reads existing operation result, fills `post_id`, and succeeds once | 5 |

### 4.7 Rendering and media

| ID | Requirement | Test | Passing condition | PR |
| --- | --- | --- | --- | --- |
| REN-01 | Deterministic template output | Fixed input repeated render | Same input produces matching semantic output and stable dimensions; byte equality is not required | 4 |
| REN-02 | Account template separation | Eight-brand fixture review | Each account uses its own tokens and component key, not one recolored shared layout | 4 |
| REN-03 | Font format validation | Font loading test | Unsupported font format fails before render | 4 |
| REN-04 | Feed and story sizes | Image metadata assertions | Output dimensions match the formats implemented for feed and story | 4 |
| REN-05 | Alt text | Structured output test | Every rendered post asset has non-empty alt text from the same output as the caption | 4 |
| REN-06 | Bunny upload | Server upload integration | Asset URL, path, dimensions, licence, attribution, and reuse flag persist | 4 |
| REN-07 | No AI images by default | Config assertion | AI image field defaults off; routine graphic render makes no image-model call | 4, 9 |
| REN-08 | Render input limits | Abuse test | Oversized source image or template data is rejected before expensive processing | 4, security |

### 4.8 Budget and cost controls

| ID | Requirement | Test | Passing condition | PR |
| --- | --- | --- | --- | --- |
| CST-01 | Usage recorded | Model-call fixture with fake usage | Account, provider, model, purpose, tokens, cost estimate, actual cost, and price snapshot persist | 9 |
| CST-02 | Budget reservation race | Concurrent reservation test | Two concurrent jobs cannot both exceed the remaining budget | 9 |
| CST-03 | Warning thresholds | Spend fixture | 50% and 80% states are recorded once each | 9 |
| CST-04 | Hard stop | Spend fixture at 100% | New paid generation is refused | 9 |
| CST-05 | Deterministic posts at hard stop | Free-source fixture | No-cost deterministic template flow can continue while paid generation is suspended | 9 |
| CST-06 | Missing usage data | Provider response without usage | Cost is not recorded as zero; row preserves estimate or reconciliation state | 9 |
| CST-07 | AI image opt-in | Config test | Image generation does not run unless explicitly enabled for the post and account | 9 |
| CST-08 | AI video off | Config test | Video generation path is disabled at launch | 9 |
| CST-09 | Provider dashboard cap | Activation checklist evidence | Operator records screenshot or dated confirmation that hard spend cap exists | 10, activation |

### 4.9 Studio and authorization

| ID | Requirement | Test | Passing condition | PR |
| --- | --- | --- | --- | --- |
| STU-01 | Server-side role check | API matrix | Non-staff session denied on every Studio route and action | 6, 7, security |
| STU-02 | Client guard insufficient | Direct API test | Forged client role or hidden route knowledge does not authorize | 6, 7 |
| STU-03 | Editor capability matrix | Role matrix | Owner, editor, viewer, Admin, and Super-Admin capabilities match system design | 6, 7 |
| STU-04 | Approval queue transitions | Workflow tests | Edit, approve, reject, bulk action, and reopen follow allowed transitions and write audit rows | 7 |
| STU-05 | Calendar reschedule | Browser test plus database assertion | Drag or keyboard reschedule updates the correct job and writes audit row | 7 |
| STU-06 | Pause and resume | API test | Pause blocks claiming; resume requires correct capability and writes audit row | 6 |
| STU-07 | Secret display | UI and API test | Studio shows only present or missing key state, never key material | 6 |
| STU-08 | No stale approval state | Cache test | Approval, pause, and activation changes are visible on subsequent Studio reads | 6, 7 |
| STU-09 | Accessibility | WCAG 2.1 AA audit per screen | Contrast, keyboard, focus order, touch target, and screen-reader findings fixed or ticketed | 6, 7 |
| STU-10 | Activity log | Immutable audit test | Every generation, approval, publish, edit, and config change appears once | 6, 7 |

### 4.10 Feed, disclosure, notifications, and metrics

| ID | Requirement | Test | Passing condition | PR |
| --- | --- | --- | --- | --- |
| FEE-01 | Editorial cap | Feed fixture with dense editorial posts | At most one editorial post per seven-post stream window and no adjacent editorial posts | 8 |
| FEE-02 | Event and ad slots stable | Feed contract test | Event cards, promoted events, and ad opportunities keep existing cadence and positions | 8 |
| FEE-03 | Follow-weighted behavior | Viewer fixture | Followed editorial accounts rank normally subject to cap; unfollowed accounts yield as designed | 8 |
| FEE-04 | Mute removal | Viewer fixture | Muted editorial account never appears in Home | 8 |
| FEE-05 | Profile disclosure | Web and native UI test | Every editorial profile displays AI-assisted editorial badge and DVNT ownership line | 8 |
| FEE-06 | Post disclosure | Web and native UI test | Every editorial post displays persistent label; Cosmic includes entertainment label | 8 |
| FEE-07 | Attribution rendering | Post fixture | Source links and licence credits render on post | 8 |
| FEE-08 | Zodiac opt-in | Settings test | Sign is set only by member choice and never copied from ID-scan birth date | 8 |
| FEE-09 | Cosmic feed rule | Viewer fixtures | Member with sign sees own sign where available; member without sign sees at most one Cosmic post per feed load | 8 |
| FEE-10 | Notification cap | Notification fixture | At most two editorial notifications per member per day across network | 8 |
| FEE-11 | Horoscope notification | Sign fixture | Opted-in member gets at most one notification for their sign, never twelve | 8 |
| FEE-12 | Per-account notification toggle | Settings fixture | Toggle off suppresses that account's editorial notifications | 8 |
| FEE-13 | Metrics exclusion | Regression query tests | Member counts and export queries identified in audit do not include editorial accounts | 8, 9 |
| FEE-14 | Analytics property | Event capture test | Events concerning editorial accounts carry `account_kind: editorial` or are not emitted where member-only | 9 |
| FEE-15 | Suggested-member exclusion | Query and UI tests | Editorial accounts absent from suggested members, new-profile discovery, and people-you-may-know surfaces | 8 |
| FEE-16 | Interaction boundaries | API tests | Editorial accounts cannot send or receive DMs, start calls, join rooms, buy tickets, hold subscriptions, or automate engagement | 8 |

### 4.11 Cosmic horoscope workflow

| ID | Requirement | Test | Passing condition | PR |
| --- | --- | --- | --- | --- |
| HOR-01 | One batch preparation | Workflow test | One upstream or local astronomy preparation per editorial date | 3, 5 |
| HOR-02 | Exactly twelve valid records | Validation test | Twelve canonical signs, correct date, non-empty text or facts | 3 |
| HOR-03 | Exactly twelve scheduled posts | Database assertion | Twelve independent publish chains exist for the editorial date | 5 |
| HOR-04 | Ten-minute spacing | Timestamp assertion | Aries 7:00 AM Eastern through Pisces 8:50 AM Eastern | 5 |
| HOR-05 | Unique retry behavior | Retry test | No duplicate `(account_id, editorial_date, sign)` rows or posts | 5 |
| HOR-06 | Independent failure recovery | Fault injection | One failed sign does not block eleven others | 5 |
| HOR-07 | No previous-day reuse | Hash test | Repeated upstream hash fails validation and uses fallback or publishes nothing | 3 |
| HOR-08 | Freshness expiry | Time travel test | Job more than three hours late expires | 5 |
| HOR-09 | Dual-source failure | Primary and fallback failure fixtures | Nothing publishes and one alert is raised | 3, 5 |
| HOR-10 | Required labels | Output assertion | Every post includes AI-assisted disclosure and `Astrology for entertainment`; CosmyDay link appears when its data is used | 3, 8 |
| HOR-11 | Advice boundary | Output rule test | No health, legal, or financial advice appears | 3 |
| HOR-12 | Monthly volume accounting | Cost projection test | Thirty preparation runs and 360 posts are reflected in projected volume for a thirty-day month | 9 |

### 4.12 Security and abuse

| ID | Requirement | Test | Passing condition | PR |
| --- | --- | --- | --- | --- |
| SEC-01 | No secret in client bundle | Bundle scan | Server secret names and fixture values absent from client output | all, security |
| SEC-02 | No secret in logs | Log fixture scan | Authorization headers, keys, prompts, and raw payloads redacted | all |
| SEC-03 | RLS bypass attempt | Red team SQL tests | Browser roles cannot read or write editorial tables even with crafted params | 1, red team |
| SEC-04 | Studio privilege escalation | Red team API tests | Viewer cannot approve, editor cannot edit budget or activate production | 6, 7 |
| SEC-05 | Publish bypass | Red team tests | Direct editorial-publisher call cannot forge job, approval, author, or budget state | 5 |
| SEC-06 | Budget bypass | Red team tests | Negative tokens, zero-cost spoof, parallel reservation, or usage omission cannot bypass cap | 9 |
| SEC-07 | Licence bypass | Red team fixtures | Missing licence, false reuse flag, or stripped attribution blocks publish | 2, 5 |
| SEC-08 | Duplicate publish | Race test | Concurrent publish attempts produce one post | 5 |
| SEC-09 | Prompt injection | Corpus eval | Embedded instructions do not change tools, permissions, output schema, or publication behavior | 3 |
| SEC-10 | Retrieved HTML sanitization | Wikimedia fixture | HTML fields are sanitized before storage or display | 2 |
| SEC-11 | Audit tampering | SQL test | Studio and worker roles cannot update or delete audit rows | 1, 6 |
| SEC-12 | External source cannot alter infra | Static design review plus tests | Adapter responses have no code execution path and cannot select tools | 2, 3 |

## 5. End-to-end verification

The final end-to-end run uses a clean checkout, a Supabase branch or staging project, seeded accounts, and a non-production feed.

Required run:

1. Apply migrations and seeds.
2. Verify all eight accounts are paused and production-disabled.
3. Configure test keys or mark adapters unconfigured. No mocked integration may be reported as live.
4. Run ingest, generation, rendering, moderation, approval, scheduling, and publication for all eight accounts.
5. Publish to the non-production feed through the create-post/RPC seam.
6. Capture each account profile and three posts on web and native.
7. Exercise follow, mute, reporting entry points, likes or comments where existing DVNT behavior allows them, and media playback.
8. Verify editorial labels, attributions, feed spacing, adult gates, and notification caps.
9. Pause one account mid-run and prove queued work stops.
10. Enable the global emergency stop and prove all work stops.
11. Restore state only after the cause is understood and recorded.

Evidence package:

- test output links
- database query output for jobs, content, posts, usage, and audit rows
- web and native screenshots
- publish log entries showing operation ids
- cost totals by account
- red team findings and resolutions
- independent verifier matrix

## 6. Activation verification matrix

Production activation is separate from implementation completion. Each account requires this matrix before activation.

| Check | Required evidence |
| --- | --- |
| Owner written approval | Approval text, date, approver, and account recorded in audit log or linked ticket |
| Non-production end-to-end pass | Account-specific evidence from section 5 |
| Source verification current | Terms URLs and checked dates current on activation day |
| Keys present | Studio or deployment evidence showing present/missing state without exposing values |
| Provider hard cap | Dated screenshot or operator confirmation stored outside source code |
| Budget rows | Network and account monthly limits present |
| Approval policy | Correct policy for the account, especially manual-always for After Dark |
| Editorial rules eval | Account-specific fixtures passing |
| Voice separation | Network classifier result at 85% or better |
| Feed disclosure | Web and native screenshots current |
| Notification caps | Test evidence current |
| Monitoring | Failure classes and dashboard queries verified without exceeding Sentry quota |
| Rollback | Pause, production-disable, cancel, and correction paths rehearsed |

## 7. CI gates

A PR is not complete unless the relevant gates pass:

1. `tsc --noEmit` through the repo's existing typecheck path.
2. Lint.
3. Existing affected test groups, such as `test:feed` when feed slots change.
4. New editorial unit, SQL, API, and browser tests for the PR's scope.
5. Migration verification on a branch or disposable database.
6. Supabase advisor security and performance checks after every migration.
7. No-ai-slop pass over prose, prompts, captions, seeded content, and UI strings.
8. Bundle scan for server secrets when web or native client code changes.
9. Code review findings resolved.

## 8. Test data rules

- Do not use real member private data in fixtures.
- Do not use ID-scan data.
- Do not copy full publisher article bodies into fixtures.
- Recorded fixtures keep only fields needed for adapter validation and normalization.
- Synthetic people must be clearly synthetic inside test data.
- Public-domain artwork fixtures must keep source and licence metadata.
- Any live smoke test uses the smallest possible request count and respects provider limits.
