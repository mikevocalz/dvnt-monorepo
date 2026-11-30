# AI Editorial Network traceability

Status: initial matrix. No implementation PR exists yet. Rows marked `drafted` have documentation in this repository but still need implementation, tests, and evidence. Rows marked `planned` have no implementation evidence. Rows marked `blocked` need owner input, a missing key, or an external approval. Add or split rows when a PR exposes a requirement that is not atomic enough to verify.

Status values:

- `docs-drafted`: document written, implementation not started
- `docs-existing`: document existed before this matrix
- `planned`: implementation and verification pending
- `blocked`: owner decision, key, partner approval, or unknown external requirement blocks completion

## Documentation and decisions

| ID | Requirement | Source | Planned PR | Verification | Status and evidence |
| --- | --- | ---: | --- | --- |
| DOC-01 | Produce repository discovery with file and symbol citations | Master prompt Part 2 | 0 | Review citations against repo | `docs-existing`: `00-discovery.md` |
| DOC-02 | Produce eight ADRs and wait for owner approval before Phase 1 | Master prompt Part 2 | 0 | Owner approval recorded | `docs-existing`: `01-decisions.md`; owner approval not recorded here |
| DOC-03 | Produce system design covering data model, job state machine, adapter contract, failure modes | Master prompt Appendix C and Part 5 | 0 | This document plus implementation review | `docs-drafted`: `02-system-design.md` |
| DOC-04 | Produce test plan before PR 1 | Master prompt Part 11 | 0 | Test matrix links to future tests | `docs-drafted`: `TEST-PLAN.md` |
| DOC-05 | Produce operations runbook covering daily operation, pausing, key rotation, source outage, budget stop | Master prompt Appendix C | 0 and 10 | Runbook rehearsal in non-production | `docs-drafted`: `RUNBOOK.md` |
| DOC-06 | Maintain one traceability row per requirement with PR, test, evidence | Master prompt Part 10 | all | Final matrix has merged PR, test, evidence per row | `docs-drafted`: this file |

## Operating rules and scope

| ID | Requirement | Source | Planned PR | Verification | Status and evidence |
| --- | --- | ---: | --- | --- |
| OPS-01 | No placeholders, mocks, invented APIs, invented data, speculative abstractions, or assertion-free tests | Part 0 rule 1 | all | Code review and definition of done | `planned` |
| OPS-02 | Cite every existing seam before use | Part 0 rule 2 | all | PR descriptions cite file and symbol | `planned` |
| OPS-03 | Recheck third-party API documentation on build day | Part 0 rule 2 and Part 4 rule 7 | 2 | Source verifier files updated with date and URL | `planned` |
| OPS-04 | Stop and ask before uncertain API shape, licence term, or product decision | Part 0 rule 3 and Part 10 | all | Open questions recorded; no silent assumption | `planned` |
| OPS-05 | Use Zustand only for client state | Part 0 rule 6 | 6 to 8 | Static review of Studio client components | `planned` |
| OPS-06 | Reuse DVNT components, tables, upload paths, notification paths, and cron conventions before creating new ones | Part 0 rule 7 | all | Design review and code inspection | `planned` |
| OPS-07 | Build web first, then native through shared screens | Part 0 rule 8 | 6 to 10 | Web evidence before native evidence | `planned` |
| OPS-08 | Diagnose failing checks rather than blind re-running | Part 0 rule 9 | all | Debug note for every failing check | `planned` |
| OPS-09 | Secrets never reach clients, logs, Sentry, or PostHog | Part 0 rule 11 | all | SEC-01 and SEC-02 in `TEST-PLAN.md` | `planned` |
| OPS-10 | Retrieved content cannot change tools, prompts, permissions, or infrastructure | Part 0 rule 12 | 2 and 3 | GEN-02, GEN-03, SEC-09, SEC-12 | `planned` |
| SCO-01 | Build one editorial engine with eight account configurations | Part 1 | 1 to 9 | Eight accounts use shared pipeline with isolated config | `planned` |
| SCO-02 | Seed all eight accounts paused | Part 1 and Part 3 | 1 | SCH-03 | `planned` |
| SCO-03 | Activate Cosmic, Legacy, Culture first, then remaining accounts one at a time | Part 1 | 10 | Activation evidence in runbook order | `planned` |
| SCO-04 | Production activation requires owner written approval | Part 1 and Part 10 | 10 | Activation checklist evidence | `planned` |
| NGO-01 | No AI Hot Guys or Hot Girls account or recreation of that concept | Part 1 non-goals | 1 to 10 | Account registry and content review | `planned` |
| NGO-02 | No editorial account poses as a human member | Part 1 non-goals | 1 and 8 | FEE-05 and FEE-06 | `planned` |
| NGO-03 | No automated likes, follows, comments, DMs, or replies from editorial accounts | Part 1 non-goals | 8 | FEE-16 | `planned` |
| NGO-04 | Editorial accounts never count as members in counts, growth metrics, demographic exports, or funder exports | Part 1 and Part 8 | 8 and 9 | FEE-13 and FEE-14 | `planned` |
| NGO-05 | No member private data, DMs, private profile fields, or ID-scan data as generation input | Part 1 non-goals | 3 | Data lineage inspection and red team review | `planned` |
| NGO-06 | No paid subscription, paid API tier, or production activation without owner written approval | Part 1 and Part 10 | 10 | Runbook approval evidence | `blocked` until each approval exists |

## Identity, architecture, and data model

| ID | Requirement | Source | Planned PR | Verification | Status and evidence |
| --- | --- | ---: | --- | --- | --- |
| ARC-01 | Add server-enforced `users.account_kind` with member default and editorial value | ADR 2 and user direction | 1 | SCH-01, SCH-09 | `docs-drafted`: design section 5.1 |
| ARC-02 | Editorial accounts use real user rows so post, profile, follow, and mute systems work unchanged | ADR 2 | 1 | SCH-02 plus follow/mute integration tests | `docs-drafted`: design sections 1 and 5 |
| ARC-03 | Editorial tables live in public schema with RLS | user direction and Part 9 | 1 | SCH-04, SCH-05, SCH-06 | `docs-drafted`: design sections 5 and 8 |
| ARC-04 | Jobs table uses `FOR UPDATE SKIP LOCKED` and pg_cron dispatcher | ADR 3 and user direction | 5 | QUE-01 through QUE-14 | `docs-drafted`: design sections 2 and 4 |
| ARC-05 | Generation and rendering run in `apps/web` Node runtime | ADR 4 and user direction | 3 and 4 | API/runtime inspection plus render tests | `docs-drafted`: design sections 2 and 7 |
| ARC-06 | Publishing uses existing create-post/RPC seam with idempotency | ADR 3, user direction, `create_post_idempotent` | 5 | PUB-01 through PUB-12 | `docs-drafted`: design section 3.3 |
| ARC-07 | AI SDK through Vercel AI Gateway with provider abstraction | ADR 5 | 3 and 9 | Provider config test and usage rows | `planned` |
| ARC-08 | astronomy-engine is Cosmic's primary factual source, with CosmyDay cross-check or fallback under licence rules | ADR 6 | 2 and 3 | HOR-01, HOR-02, HOR-07 | `planned` |
| ARC-09 | Editorial feed insertion follows ADR 7 cap without moving event or ad slots | ADR 7 | 8 | FEE-01 through FEE-04 | `planned` |
| ARC-10 | Metrics exclusion uses `account_kind` in data and queries | ADR 8 | 8 and 9 | FEE-13 and FEE-14 | `planned` |
| DAT-01 | Implement candidate editorial tables with foreign keys, indexes, lifecycle states, and RLS | Part 5 data model | 1 | Schema test matrix SCH-01 through SCH-10 | `docs-drafted`: design section 5 |
| DAT-02 | Add account-source assignment table because approved sources are account-specific | Part 3 and Part 4 | 1 and 2 | Foreign-key and registry tests | `docs-drafted`: design section 5.5 |
| DAT-03 | Store isolated per-account memory and cross-account dedupe signals | Part 5 memory | 3 | GEN-12 through GEN-15 | `docs-drafted`: design section 5.18 |
| DAT-04 | Audit log is append-only | Part 9 | 1, 6, 7 | SCH-07 and SEC-11 | `docs-drafted`: design section 5.22 |
| DAT-05 | pgvector embeddings support exact and semantic dedupe | Part 2 ADR 8 and Part 5 | 3 | SCH-10, GEN-13, GEN-14 | `blocked` until pgvector availability is verified |

## Account configuration and editorial rules

| ID | Requirement | Source | Planned PR | Verification | Status and evidence |
| --- | --- | ---: | --- | --- | --- |
| ACC-01 | Seed DVNT Cosmic with approved handle, voice, visual identity, cadence, and launch approval mode | Part 3 | 1 | Seed inspection plus account activation checklist | `planned` |
| ACC-02 | Seed DVNT Wire with approved handle, voice, visual identity, cadence, and manual approval mode | Part 3 | 1 | Seed inspection plus activation checklist | `planned` |
| ACC-03 | Seed DVNT Legacy with approved handle, voice, visual identity, cadence, and sensitive-claim manual routing | Part 3 | 1 | Seed inspection plus activation checklist | `planned` |
| ACC-04 | Seed DVNT Unseen with approved handle, voice, visual identity, cadence, and launch approval mode | Part 3 | 1 | Seed inspection plus activation checklist | `planned` |
| ACC-05 | Seed DVNT Multiverse with approved handle, voice, visual identity, cadence, and launch approval mode | Part 3 | 1 | Seed inspection plus activation checklist | `planned` |
| ACC-06 | Seed DVNT Culture with approved handle, voice, visual identity, cadence, and privacy-sensitive manual routing | Part 3 | 1 | Seed inspection plus activation checklist | `planned` |
| ACC-07 | Seed DVNT Escapes with approved handle, voice, visual identity, cadence, and launch approval mode | Part 3 | 1 | Seed inspection plus activation checklist | `planned` |
| ACC-08 | Seed DVNT After Dark with approved handle, voice, visual identity, cadence, and manual-always approval | Part 3 | 1 | Seed inspection plus activation checklist | `planned` |
| ACC-09 | Every account owns identity, artwork, prompt, vocabulary, banned phrases, tokens, templates, categories, sources, schedule, cap, approval policy, budget, memory, analytics, pause and resume | Part 3 | 1 to 9 | Studio and schema verification | `planned` |
| ACC-10 | Accounts remain visually and verbally distinct | Part 3 and Part 11 | 3, 4, 10 | GEN-05 and REN-02 | `planned` |
| RUL-01 | Never state or imply a living person's sexuality, gender identity, HIV status, or relationships unless self-stated publicly and linked | Part 3 hard rule 1 | 3 and 5 | GEN-07 | `planned` |
| RUL-02 | Never generate fictional archival photograph, quote, or document; Legacy AI imagery is labelled illustration | Part 3 hard rule 2 | 3 and 4 | GEN-11 | `planned` |
| RUL-03 | Unseen labels documented science, theory, or folklore and never presents folklore as fact | Part 3 hard rule 3 | 3 | GEN-09 | `planned` |
| RUL-04 | Wire requires two independent sources for material claims, manual approval for allegations, and no quota filler | Part 3 hard rule 4 | 3 and 5 | GEN-08 | `planned` |
| RUL-05 | Escapes labels AI-generated concepts and never presents them as real or bookable | Part 3 hard rule 5 | 3 and 4 | GEN-10 | `planned` |
| RUL-06 | After Dark uses public-domain or licensed art, age/spicy gates, and no photoreal AI imagery of people | Part 3 hard rule 6 | 3 to 5 and 8 | PUB-10 plus account activation checks | `planned` |
| RUL-07 | No fabricated quotes from real people | Part 3 hard rule 7 | 3 | GEN-06 | `planned` |
| RUL-08 | Summaries are original and short; never republish article bodies; link sources | Part 3 hard rule 8 | 2 and 3 | Adapter fixture and generation output tests | `planned` |

## Source registry and adapters

| ID | Requirement | Source | Planned PR | Verification | Status and evidence |
| --- | --- | ---: | --- | --- | --- |
| SRC-01 | Build one registry with one adapter per provider | Part 4 | 2 | Adapter inventory and registry foreign keys | `planned` |
| SRC-02 | Every adapter implements auth, User-Agent, request accounting, validation, cache, retry, circuit breaker, health check, freshness, licence extraction, and fallback | Part 4 | 2 | ADP-01 through ADP-15 | `docs-drafted`: design section 6 |
| SRC-03 | Publisher refuses items missing terms metadata or reuse permission | Part 4 | 2 and 5 | ADP-08, ADP-15, SEC-07 | `planned` |
| SRC-04 | A failing or forbidden source is skipped and never replaced with invented content | Part 4 | 2 and 3 | Source outage tests and incident runbook rehearsal | `planned` |
| SRC-05 | Every stored media asset keeps source URL, licence, author, attribution, fetched date, and reuse flag | Part 4 rule 6 | 2 and 4 | REN-06 and licence tests | `planned` |
| SRC-06 | Digital Transgender Archive and NYC LGBT Historic Sites Project are citation targets only, never ingested | Part 4 rule 1 | 2 and 3 | Source registry assertion and Legacy fixture test | `planned` |
| SRC-07 | TMDB, Comic Vine, Unsplash, Swiss Ephemeris, ArtCraft, and Prokerala free tier are excluded for launch pipelines | Appendix A and Part 4 rule 2 | 2 | Registry exclusion assertions | `planned` |
| SRC-08 | GDELT is discovery only, one request per five seconds or stricter, never sole verification | Part 4 rule 3 | 2 | ADP-12 and GEN-08 | `planned` |
| SRC-09 | Wikimedia calls use registered User-Agent and at most three concurrent requests | Part 4 rule 4 | 2 | ADP-13 | `planned` |
| SRC-10 | Blocked publisher feeds are skipped and reported without browser spoofing | Part 4 rule 5 | 2 | ADP-11 | `planned` |
| SRC-11 | CosmyDay commercial-use link requirement and no-SLA risk are recorded | Part 4 and Part 6 | 2 | Source file updated on build day | `docs-existing`: `sources/cosmyday.md`; recheck pending |
| SRC-12 | Free Horoscope API remains secondary only because upstream text ownership is unclear | Part 4 and Appendix A | 2 | Registry state test | `docs-existing`: `sources/free-horoscope-api.md`; recheck pending |
| SRC-13 | astronomy-engine local fallback is MIT licensed and used for Cosmic facts | Part 4 and ADR 6 | 2 and 3 | Cosmic fixture tests | `docs-existing`: `sources/astronomy-engine.md`; recheck pending |
| SRC-14 | Publisher RSS feeds are headline, short original summary, link, and credit only | Part 4 | 2 and 3 | RSS fixture and output tests | `docs-existing`: `sources/publisher-rss.md`; recheck pending |
| SRC-15 | Government sources link primary documents | Part 4 | 2 and 3 | NYC Council and Congress fixture tests | `docs-existing`: `sources/nyc-congress.md`; recheck pending |
| SRC-16 | Library of Congress items require clear per-item rights | Part 4 | 2 and 5 | Rights fixture tests | `docs-existing`: `sources/library-of-congress.md`; recheck pending |
| SRC-17 | Wikipedia on-this-day is a lead source with original text, credit, and link | Part 4 | 2 and 3 | Fixture and attribution tests | `docs-existing`: `sources/wikipedia-on-this-day.md`; recheck pending |
| SRC-18 | Smithsonian media is CC0 only and remains unconfigured without `SI_API_KEY` | Part 4 | 2 | Missing-key and rights tests | `blocked` until key decision |
| SRC-19 | NASA assets follow per-asset copyright, credit, no insignia, and no endorsement rules | Part 4 | 2 and 4 | NASA fixture tests | `blocked` for APOD until `NASA_API_KEY`; keyless NASA sources planned |
| SRC-20 | IGDB stays unconfigured until commercial approval; metadata only unless image rights are confirmed | Part 4 and Appendix A | 2 | Registry state and activation checklist | `blocked` pending partner decision |
| SRC-21 | MusicBrainz uses CC0 core data only and no Cover Art Archive images | Part 4 | 2 and 4 | Music fixture tests | `docs-existing`: `sources/musicbrainz.md`; recheck pending |
| SRC-22 | NHTSA vPIC uses vehicle metadata only and no images | Part 4 | 2 and 4 | Vehicle fixture tests | `docs-existing`: `sources/nhtsa-vpic.md`; recheck pending |
| SRC-23 | Art Institute of Chicago uses public-domain items only and respects description licence | Part 4 | 2 and 4 | Rights fixture tests | `docs-existing`: `sources/art-institute-chicago.md`; recheck pending |
| SRC-24 | Met, Cleveland, and Rijksmuseum adapters enforce their per-object public-domain, CC0, or credit rules | Part 4 | 2 and 4 | Rights fixture tests | `docs-existing`: source files; recheck pending |
| SRC-25 | Wikidata uses CC0 facts with rate and concurrency controls | Part 4 | 2 | Adapter tests | `docs-existing`: `sources/wikidata.md`; recheck pending |
| SRC-26 | Wikimedia Commons licence is per file, with author/source stored, HTML sanitized, ShareAlike honored, and identifiable living people skipped unless rights are clear | Part 4 | 2 and 4 | SEC-10 and licence fixtures | `docs-existing`: `sources/wikimedia-commons.md`; recheck pending |
| SRC-27 | Openverse and Pexels remain optional and use commercial-permitting licences only | Part 4 | 2 | Optional adapter tests when enabled | `blocked` until owner enables and keys exist |

## Pipeline, scheduler, rendering, and models

| ID | Requirement | Source | Planned PR | Verification | Status and evidence |
| --- | --- | ---: | --- | --- | --- |
| PIP-01 | Implement plan, ingest, select, write, verify, render, moderate, schedule, publish, measure stages | Part 5 | 2 to 9 | End-to-end run in `TEST-PLAN.md` section 5 | `docs-drafted`: design section 3 |
| PIP-02 | Use one-minute pg_cron dispatcher over `timestamptz` jobs to remove DST errors | Part 5 scheduler | 5 | TIM-01 through TIM-05 | `docs-drafted`: design section 3.2 |
| PIP-03 | Every job has idempotency key and publish is idempotent on it | Part 5 scheduler | 5 | PUB-07, PUB-08, QUE-11 | `docs-drafted`: design sections 3.3 and 4 |
| PIP-04 | Implement job states `pending`, `claimed`, `running`, `succeeded`, `failed`, `dead`, `cancelled`, `expired` | Part 5 scheduler | 5 | QUE state-machine tests | `docs-drafted`: design section 4 |
| PIP-05 | Support reschedule, cancel, per-account pause, global stop, freshness expiry, and no post-downtime burst | Part 5 scheduler | 5 and 7 | QUE-05 through QUE-09 | `docs-drafted`: design sections 4 and 11 |
| PIP-06 | Satori templates render deterministic SVG and raster output with correct formats and fonts | Part 5 rendering | 4 | REN-01 through REN-08 | `planned` |
| PIP-07 | Each account has distinct templates, fonts, tokens, and no shared recolored layout | Part 5 rendering and Part 3 | 4 | REN-02 plus design review | `planned` |
| PIP-08 | Every image gets alt text from the same structured output as caption | Part 5 rendering | 4 | REN-05 | `planned` |
| PIP-09 | FFmpeg is used only for approved animated posts and outside Edge Functions; video off at launch | Part 5 rendering and Part 9 | 4 and 10 | CST-08 and activation review | `planned` |
| PIP-10 | Use current AI SDK major with structured outputs and provider abstraction | Part 5 models | 3 | GEN-01 and dependency review | `planned` |
| PIP-11 | Recheck model IDs and prices on build day; use low-cost tier for routine work and stronger tier for Wire synthesis and fact verification | Part 5 models | 3 and 9 | Model config and cost rows | `blocked` until build-day docs check |
| PIP-12 | Moderation endpoint checks text and rendered images where supported | Part 5 models | 3 and 4 | Moderation fixtures and provider capability verification | `planned` |
| PIP-13 | Dedupe embeddings use the selected embedding model and pgvector after cost and dimensions are verified | Part 5 models | 3 | GEN-13, GEN-14, SCH-10 | `blocked` until provider docs and pgvector verified |
| PIP-14 | Invalid, refused, or incomplete model output fails cleanly | Part 5 models | 3 | GEN-01 | `planned` |
| PIP-15 | Pre-publish moderation checks cover source validity, factual consistency, licence, duplicates, classification, links, image suitability, privacy, unsupported claims, hard rules, and media quality | Part 5 moderation | 3 to 5 | Generation, licence, privacy, publish matrices | `planned` |

## Cosmic horoscope workflow

| ID | Requirement | Source | Planned PR | Verification | Status and evidence |
| --- | --- | ---: | --- | --- | --- |
| COS-01 | Cosmic publishes twelve separate posts, one per sign, ten minutes apart, never one carousel or all at once | Part 6 | 3 to 5 | HOR-03 and HOR-04 | `planned` |
| COS-02 | Validate exactly twelve signs, correct date, non-empty content, validation flags, and no previous-day repeat | Part 6 | 3 | HOR-02 and HOR-07 | `planned` |
| COS-03 | Use local sky facts as primary under ADR 6, with CosmyDay only as permitted cross-check or fallback | ADR 6 and Part 6 | 2 and 3 | Cosmic fixture tests and source audit | `planned` |
| COS-04 | Derive retrogrades from day-over-day geocentric ecliptic longitude and never use Swiss Ephemeris without licence | Part 6 | 2 and 3 | astronomy unit tests and dependency audit | `planned` |
| COS-05 | Unique constraint prevents duplicate `(account_id, editorial_date, sign)` records | Part 6 | 1, 3, 5 | HOR-05 | `docs-drafted`: design section 5.17 |
| COS-06 | Each sign fails and recovers independently | Part 6 | 5 | HOR-06 | `planned` |
| COS-07 | Jobs more than three hours late expire | Part 6 | 5 | HOR-08 | `docs-drafted`: design sections 3.2 and 4.5 |
| COS-08 | If primary and fallback fail, publish nothing and raise one alert | Part 6 | 3 and 5 | HOR-09 | `planned` |
| COS-09 | Every post shows entertainment and AI-assisted labels plus CosmyDay link when CosmyDay data is used | Part 6 | 3 and 8 | HOR-10 | `planned` |
| COS-10 | No health, legal, or financial advice in readings | Part 6 | 3 | HOR-11 | `planned` |
| COS-11 | Monthly volume expectation is measured as thirty preparation runs, thirty model calls, 360 posts, 360 graphics, zero routine AI images for a thirty-day month | Part 6 | 9 | HOR-12 | `planned` |

## Studio and design workflow

| ID | Requirement | Source | Planned PR | Verification | Status and evidence |
| --- | --- | ---: | --- | --- | --- |
| STU-01 | Dashboard shows account status, posts, approvals, failed jobs, source health, spend, and engagement | Part 7 | 6 and 9 | Browser and database assertions | `planned` |
| STU-02 | Accounts screens edit identity, artwork, prompt, voice, categories, sources, schedule, caps, approval policy, budget, pause and resume | Part 7 | 6 | STU-06 and workflow tests | `planned` |
| STU-03 | Creation studio supports account, topic, format, source pull, copy generation, media selection or render, real feed preview, editing, attribution review, publish or schedule, and component regeneration | Part 7 | 7 | Browser end-to-end tests | `planned` |
| STU-04 | Approval queue supports review, edit, approve, reject with reason, bulk actions, keyboard shortcuts | Part 7 | 7 | STU-04 | `planned` |
| STU-05 | Calendar supports week and month in `America/New_York` plus rescheduling | Part 7 | 7 | STU-05 and time tests | `planned` |
| STU-06 | Sources screen shows registry, key presence, quota use, licence record, health, circuit state, never key values | Part 7 | 6 | STU-07 | `planned` |
| STU-07 | Templates screen shows per-account gallery with live sample preview | Part 7 | 7 | Browser tests and render fixtures | `planned` |
| STU-08 | Media screen shows asset licence, author, source URL, reuse flags | Part 7 | 7 | Browser and database assertions | `planned` |
| STU-09 | Analytics screen shows account and network views from approved PostHog taxonomy | Part 7 | 9 | PostHog taxonomy review and dashboard tests | `blocked` until taxonomy audit |
| STU-10 | Activity screen shows immutable audit of generation, approval, publish, edit, and config change | Part 7 | 6 and 7 | STU-10 and SEC-11 | `planned` |
| STU-11 | Settings screen manages budgets, emergency stop, automation switches, editor roles | Part 7 | 6 and 9 | Role matrix and budget tests | `planned` |
| STU-12 | Poll format is built only if DVNT posts support polls today | Part 7 | 7 and 8 | Create-post capability inspection and product test | `blocked`; discovery did not verify poll support |
| STU-13 | Every Studio screen completes user research, Mobbin references, token reuse, frontend design, UX copy, accessibility review, critique, handoff, and code review outputs | Part 7 design workflow | 6 and 7 | Files under `docs/ai-editorial/design/<screen>/` | `planned` |
| STU-14 | Eight brand template sets are designed as separate passes so they do not converge | Part 7 | 4 | REN-02 plus design output review | `planned` |

## Feed, disclosure, notifications, and product boundaries

| ID | Requirement | Source | Planned PR | Verification | Status and evidence |
| --- | --- | ---: | --- | --- | --- |
| FED-01 | Editorial posts are ordinary DVNT posts written through the existing post server path so existing engagement and profile behavior works | Part 8 | 5 and 8 | PUB tests plus end-to-end evidence | `docs-drafted`: design section 3.3 |
| FED-02 | Editorial profiles carry AI-assisted badge and DVNT ownership bio line | Part 8 | 8 | FEE-05 | `planned` |
| FED-03 | Every editorial post carries persistent label; Cosmic adds entertainment label | Part 8 | 8 | FEE-06 | `planned` |
| FED-04 | Source attribution and licence credit render with outbound links | Part 8 | 8 | FEE-07 | `planned` |
| FED-05 | Editorial posts never take event-card or ad slots | Part 8 | 8 | FEE-02 | `planned` |
| FED-06 | At most one editorial post per eight feed items in the original default rule, implemented concretely as the ADR 7 seven-post stream cap or corrected after owner review | Part 8 and ADR 7 | 8 | FEE-01 and owner-approved rule comparison | `planned`; ADR and master numeric wording need reconciliation |
| FED-07 | Never show two adjacent editorial posts | Part 8 | 8 | FEE-01 | `planned` |
| FED-08 | Cosmic posts appear individually on profile, with viewer-sign-aware Home feed behavior | Part 8 | 8 | FEE-09 | `planned` |
| FED-09 | Members can follow, unfollow, or mute each editorial account; mute removes it from Home | Part 8 | 8 | FEE-04 | `planned` |
| FED-10 | Editorial accounts are excluded from suggested members, new-profile discovery, and people-you-may-know | Part 8 | 8 | FEE-15 | `planned` |
| FED-11 | Zodiac sign is opt-in and never derived from ID-scan birth date | Part 8 | 8 | FEE-08 | `blocked` until storage location verified |
| FED-12 | Opted-in member receives one notification for their sign, never twelve | Part 8 | 8 | FEE-11 | `planned` |
| FED-13 | Editorial notifications use existing notification paths, respect preferences and per-account toggles, and cap at two per member per day network-wide | Part 8 | 8 | FEE-10 and FEE-12 | `planned` |
| FED-14 | Editorial accounts cannot send or receive DMs, start calls, join Sneaky Lynk rooms, buy tickets, or hold subscriptions | Part 8 | 8 | FEE-16 | `planned` |
| FED-15 | Server-side exclusion from member counts, verified counts, growth dashboards, and demographic/funder exports has regression coverage | Part 8 | 8 and 9 | FEE-13 | `blocked` until metrics audit enumerates surfaces |

## Security, cost, and observability

| ID | Requirement | Source | Planned PR | Verification | Status and evidence |
| --- | --- | ---: | --- | --- | --- |
| SEC-01 | Studio access is server-checked on every route, action, and function; no username literal or client-only guard | Part 9 | 6 and 7 | STU-01, STU-02, STU-03 | `planned` |
| SEC-02 | Members read published posts only through existing post path; config, prompts, drafts, jobs, usage, audit rows are admin-only | Part 9 | 1 and 8 | SCH and SEC matrices | `planned` |
| SEC-03 | Provider keys live only in server env or function secrets; Studio displays present or missing | Part 9 | 6 and 9 | STU-07 and SEC-01 | `planned` |
| SEC-04 | Retrieved text is sanitized, length-capped, and passed as quoted data outside instruction blocks | Part 9 | 2 and 3 | GEN-02, SEC-10 | `planned` |
| SEC-05 | Models receive no tools that publish, change config, or read secrets | Part 9 | 3 | SEC-09 and SEC-12 | `planned` |
| SEC-06 | Every publish rechecks account status, approval, budget, licence flags, and global stop | Part 9 | 5 | PUB-04, PUB-05, CST-04, SEC-07 | `docs-drafted`: design section 3.3 |
| SEC-07 | Supabase advisor security and performance checks run after every migration | Part 9 | 1, 5, others | Advisor output attached to migration PRs | `planned` |
| CST-01 | Budgets exist per account, per provider, and network-wide with default network ceiling 5,000 cents per month | Part 9 | 9 | Budget schema and CST tests | `docs-drafted`: design sections 5.19 and 9 |
| CST-02 | Warn at 50% and 80%, hard stop at 100% | Part 9 | 9 | CST-03 and CST-04 | `planned` |
| CST-03 | Paid generation suspends at hard stop while deterministic free-data template posts can continue | Part 9 | 9 | CST-05 | `planned` |
| CST-04 | Record estimated and actual cost for every model call with account, provider, model, tokens, images, video seconds | Part 9 | 9 | CST-01 and CST-06 | `planned` |
| CST-05 | Cheapest passing model is used for routine work; stronger model reserved for Wire synthesis and fact verification | Part 9 | 3 and 9 | Model routing tests and cost review | `planned` |
| CST-06 | Batch pricing is used for suitably prepared work where provider support is verified | Part 9 | 9 | Provider documentation and batch usage rows | `blocked` until build-day verification |
| CST-07 | AI image generation is opt-in per post and defaults off | Part 9 | 4 and 9 | CST-07 | `planned` |
| CST-08 | AI video is off at launch and needs owner approval per account | Part 9 | 4 and 10 | CST-08 and activation evidence | `planned` |
| CST-09 | External source responses are centrally cached and never called per member | Part 9 | 2 | ADP-04 | `planned` |
| CST-10 | Provider dashboard hard spend cap is set independent of application code | Part 9 and Appendix A | 10 | CST-09 activation evidence | `blocked` until owner creates and confirms cap |
| OBS-01 | Sentry emits one issue per failure class through fingerprinting, never one per job or sign | Part 9 | 9 | Sentry event review and volume estimate | `planned` |
| OBS-02 | No session replay, no profiling, near-zero trace sampling for Studio and editorial functions | Part 9 | 9 | Config inspection and measured event volume | `planned` |
| OBS-03 | Use Sentry cron monitors only if they fit quota; otherwise use database heartbeats and Studio alerts | Part 9 | 9 | Owner quota decision and monitoring test | `blocked` pending Sentry quota decision |
| OBS-04 | Operational detail lives in jobs, publish logs, usage rows, and Studio dashboard | Part 9 | 5, 6, 9 | Dashboard and database tests | `docs-drafted`: design section 12 |
| OBS-05 | Keys, prompts, and source payloads are redacted from every event | Part 9 | all | SEC-02 and QUE-12 | `planned` |
| OBS-06 | PostHog events follow existing taxonomy and track required editorial engagement and cost measures | Part 9 | 9 | Taxonomy audit plus event tests | `blocked` until PostHog MCP audit |
| OBS-07 | Content is never tuned for outrage or raw engagement at the cost of accuracy | Part 9 | 9 and 10 | Editorial review and correction metrics | `planned` |

## Process, verification, and final delivery

| ID | Requirement | Source | Planned PR | Verification | Status and evidence |
| --- | --- | ---: | --- | --- | --- |
| PRC-01 | Use required subagents for repo discovery, architecture, source verification, adapters, brands, queue, Studio, red team, and independent verification | Part 10 | all | Subagent outputs recorded in PRs or docs | `planned` |
| PRC-02 | Keep PRs focused in the sequence 0 through 10 | Part 10 | all | PR list matches sequence or owner-approved deviation | `planned` |
| PRC-03 | Each PR passes typecheck, lint, tests, and code review before merge | Part 10 | all | CI links and review notes | `planned` |
| PRC-04 | Red team tests prompt injection, RLS bypass, budget bypass, duplicate publish, and licence violation | Part 10 | security passes in 1 to 9 | SEC matrix and findings file | `planned` |
| PRC-05 | Independent verifier runs Part 11 end to end from clean checkout | Part 10 and Part 11 | 10 | Independent pass/fail matrix | `planned` |
| TST-01 | Adapter tests cover fixtures, cache, rate accounting, retry, circuit, fallback, licence, attribution | Part 11 | 2 | ADP matrix passes | `planned` |
| TST-02 | Generation tests cover schemas, voice isolation, banned phrases, prompt injection | Part 11 | 3 | GEN matrix passes | `planned` |
| TST-03 | Dedupe tests cover exact and semantic duplicates inside and across accounts | Part 11 | 3 | GEN-13 and GEN-14 pass | `planned` |
| TST-04 | Scheduler tests cover concurrency, idempotency, retry, dead-letter, cancel, reschedule, pause, stop, expiry | Part 11 | 5 | QUE matrix passes | `planned` |
| TST-05 | Time tests cover normal, spring-forward, and fall-back days | Part 11 | 5 | TIM matrix passes | `planned` |
| TST-06 | Security tests cover RLS, server-side roles, non-admin denial, and client bundle secret scan | Part 11 | 1, 6, 7, security passes | SCH, STU, SEC matrices pass | `planned` |
| TST-07 | Budget tests cover warnings, hard limit, paid suspension, deterministic continuation | Part 11 | 9 | CST matrix passes | `planned` |
| TST-08 | Product tests cover feed balance, mute, age/spicy gates, notification caps, zodiac opt-in, metrics exclusion | Part 11 | 8 and 9 | FEE matrix passes | `planned` |
| TST-09 | Blind voice classifier reaches 85% or better across eight accounts | Part 11 | 3 and 10 | GEN-05 evidence | `planned` |
| TST-10 | Horoscope workflow tests cover batch preparation, twelve records, spacing, retries, independent failure, freshness, notification cap | Part 11 | 3, 5, 8 | HOR matrix passes | `planned` |
| TST-11 | End-to-end run covers all eight accounts against non-production feed with web and native screenshots | Part 11 | 10 | Evidence package in `TEST-PLAN.md` section 5 | `planned` |
| DOD-01 | Every traceability row has merged PR, passing test, and evidence | Part 11 | 10 | Final matrix audit | `planned` |
| DOD-02 | Typecheck, lint, and full suite pass in CI with failures traced and fixed | Part 11 | 10 | CI links and debug notes | `planned` |
| DOD-03 | Independent verifier and red team report no open findings | Part 11 | 10 | Final reports linked | `planned` |
| DOD-04 | No mocked, simulated, or unconfigured integration is reported complete | Part 11 | 10 | Final report distinguishes live, fixture, and unconfigured states | `planned` |
| DOD-05 | Sentry volume fits existing fixed quota with measured estimate | Part 11 | 10 | Measured estimate linked | `blocked` pending quota decision |
| DOD-06 | Production publishing remains off for all accounts until owner approves each one | Part 11 | 10 | Activation matrix and database evidence | `planned` |
| REP-01 | Final delivery report includes PRs, migrations, routes, account previews, source statuses, env presence, costs, tests, schedule verification, security verification, blockers, activation runbook | Part 11 | 10 | Final report reviewed against required fields | `planned` |

## Owner decisions currently blocking completion

| ID | Decision needed | Why it blocks | Status |
| --- | --- | --- | --- |
| OWN-01 | Create required launch keys and set OpenAI hard spend limit | Model, NASA, Smithsonian, and optional IGDB paths cannot activate without keys | `blocked` |
| OWN-02 | Decide whether to email IGDB partner contact | Multiverse IGDB use remains unconfigured | `blocked` |
| OWN-03 | Confirm everything-claude-code installation source | Required skill provenance is uncertain in master prompt | `blocked` |
| OWN-04 | Confirm whether a paid Mobbin plan exists | Mobbin design workflow may need manual fallback | `blocked` |
| OWN-05 | Resolve Sentry fixed-quota decision brief | Monitoring shape depends on available quota | `blocked` |
| OWN-06 | Approve ADR list in `01-decisions.md` | Phase 1 waits for owner approval | `blocked` |
| OWN-07 | Reconcile master prompt's one editorial post per eight feed items with ADR 7's one per seven-post stream cap | Feed cap implementation and test fixture need one exact owner-approved rule | `blocked` |
