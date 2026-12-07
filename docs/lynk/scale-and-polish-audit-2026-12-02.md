# Sneaky Lynk: scale and polish audit (2026-12-02)

Scope: discovery, create, prejoin, room, paid event Lynks, code health and test
coverage, on web and native. Findings come from reading the code at `f0736f1`.
Nothing here was checked against the production database, Stripe, RevenueCat
or a physical device; items that need one say so.

Targets agreed for this work:

- Room size: a small stage on camera and mic, an audience in the hundreds.
- Seven-account test (host + 6) against an isolated Supabase branch.
- Paid dated Lynk: one engine behind both a quick "schedule a paid Lynk" and a
  ticketed event.

## Shipped in pass 1

| Change | Files |
|---|---|
| Heartbeats no longer reload the roster. Each member's 30 s `last_seen_at` write used to make every client refetch the whole roster. | `packages/app/features/sneaky-lynk/api/room-snapshot-sync.ts` |
| Roster and chat reloads are paced under sustained churn (five immediate reads, then one per 400 ms / 250 ms). Isolated changes still show at once. | same, `packages/app/features/video/api.ts`, `packages/app/features/sneaky-lynk/api/comments.ts` |
| Web stage grid scales with width: host + 6 guests fit one page from tablet width up (3 + 3), up to 4 x 2 per page, stage up to 1280 px. Phones keep 2 x 2 pages. | `packages/app/features/sneaky-lynk/ui/guest-gallery-layout.ts` |
| Web dock: muted mic and camera-off are red-tinted; on-state toggles are the brighter ones (they were inverted). Camera button says what it will do. | `packages/app/features/sneaky-lynk/ui/web/room-stage.tsx`, `screens/room.web.tsx` |
| Host + 6 guests test on the real roster and chat modules: seven rosters agree, anonymity masking holds, heartbeats cost zero roster reads, hand raise, chat fan-out and a leave reach every client. | `packages/app/features/sneaky-lynk/api/room-realtime.integration.test.ts` |

## Shipped in pass 2

| Change | Files |
|---|---|
| Abandoned seats are recovered. When a join is refused as full, guests whose heartbeat has been silent for three minutes are marked left and admission is tried once more. Hosts and co-hosts are never released. | `migrations/20261202220000_lynk_release_stale_seats.sql`, `supabase/functions/_shared/lynk-seat-recovery.ts`, `video_join_room/index.ts` |
| `video_join_room` read `room.host_id`, a column `video_rooms` does not have, so `isHost` in full-room and expired responses was always false. It now reads `created_by`. | `video_join_room/index.ts` |
| Leaving a room returns to the Lynks tab on web and native instead of whichever inbox tab was last open. | `screens/room.web.tsx`, `routes/screens/(protected)/sneaky-lynk/room/[id].tsx`, `messages/messages.web.tsx` |
| Web hosts confirm before removing a guest or muting everyone. | `screens/room.web.tsx`, `stores/room-ui-store.ts` |
| `create-test-user` no longer carries its secret in source. It reads `TEST_USER_SECRET` (32+ characters) and is off when that is unset. The old value is in git history and must be treated as public. | `supabase/functions/create-test-user/index.ts` |

## Shipped in batch 2

| Change | Files |
|---|---|
| Web tiles are full-bleed: the 44 px Focus bar is gone and tile controls appear on hover, keyboard focus, or a small corner button on touch. Remote tiles show a raised hand. Remote mute is not shown because that state does not reach other web clients. | `ui/web/RoomStage.tsx`, `ui/web/room-stage.tsx`, `ui/guest-gallery-layout.ts` |
| Web can report a Lynk, with the same row native writes (`reports_video_rooms`), behind a confirm. | `api/report-room.ts`, `ui/web/room-header.tsx`, `screens/room.web.tsx` |
| Creating an app-only Lynk on web says the host cannot host from the browser and ends on an open-in-the-app hand-off instead of a refused room. | `screens/create.web.tsx` |
| The event page's Lynk card gives a guest of a ticketed Sneaky Lynk event one state each: get a ticket, starts in, live now with Join, ended or cancelled (a no-show says tickets are refunded). The lobby tells ticket holders their ticket is their seat and states the 15 minute refund rule. | `events/ui/event-lynk-card-model.ts`, `events/ui/EventLynkCard*.tsx`, `sneaky-lynk/ui/event-waiting-copy.ts`, `supabase/functions/event-lynk-room/index.ts` |
| Ticket holders are told when the host starts (in-app and push, once per start, opening the event page). The three-hour reminder for a Sneaky Lynk event links to the event page and no longer talks about a door. | `supabase/functions/_shared/event-lynk-live-notice.ts`, `_shared/event-lynk-start.ts`, `_shared/event-reminder-delivery.ts` |

## Shipped in batch 3

| Change | Files |
|---|---|
| From 1024 px the web room's chat, participants, hand queue and device panels dock beside the stage as a non-modal column: no backdrop, no focus trap, and the dock stays usable. Below 1024 px they are the modal sheets they were. | `ui/web/room-panels.tsx`, `screens/room.web.tsx` |
| A host and six guests through the production web room in Chromium, from both seats, at seven viewports: seven on stage, roster, raised hand, chat fan-in, leave and rejoin, host actions with confirmations, guest restrictions. It uses a fixture: no live backend, no real media. | `scripts/test-lynk-layout-browser.cjs` (`party` suite) |

## Why 50 is not the real limit

The room is a full mesh with an O(N²) control plane.

1. Every joiner is a publisher and every client decodes everyone
   (`sneaky-lynk/publish-roles.ts:19`, `supabase/functions/lynk-moq-token/index.ts:106`,
   `sneaky-lynk/ui/web/RoomStage.tsx:152`, `sneaky-lynk/ui/RoomVideoPlayback.tsx:31-68`).
   One HD rendition, no simulcast, no active-speaker gating
   (`lib/lynk/useLynkBroadcast.web.ts:359-362`).
2. One chat message made every client refetch 200 comments, the room id, the
   roster and author profiles: four reads per message per client. Fixed on the
   client: an inserted or deleted row is applied from its realtime payload
   (`sneaky-lynk/api/comment-feed.ts`), so a message costs no read unless its
   author is new to that client (roster + profile, once). Reconnects, edits,
   rejected payloads and the 15 s poll still take a snapshot, now three reads.
   Delivery is still one `postgres_changes` RLS check per subscriber per
   message on the database; the server broadcast in the table below removes
   that.
3. MoQ tokens live 120 s and each renewal runs full admission
   (`supabase/functions/_shared/lynk-moq-access.ts:3`).
4. Native appears to redial the relay on every token renewal because the
   session is keyed on a URL that embeds the JWT
   (`lib/lynk/useNativeMoqSession.ts:11-16`). Needs a device to confirm.
5. Any member DELETE in any room invalidates every client in every room
   (`sneaky-lynk/api/room-snapshot-sync.ts`, DELETE binding has no filter).
   Comment deletions no longer do: a chat client drops the id if it has it.
6. Lynk joins still create a Fishjam room and peer and fail if that fails; the
   client never uses the token (`supabase/functions/video_join_room/index.ts:457-636`).
7. Seats leaked: capacity counts every `active` row with no staleness check and
   web has no `pagehide` leave. Recovered on demand since pass 2.
8. A host leaving ends the room for everyone
   (`supabase/functions/video_leave_room/index.ts:121-202`).

## Path to hundreds: stage + audience

| Step | What changes |
|---|---|
| Roles | Default join role becomes a non-publishing audience member; a stage cap (8 to 12) separate from room capacity; raise hand promotes to stage. `publish-roles.ts`, `lynk-moq-token`, admission SQL, `video_change_role`, `HandQueueSheet`. |
| Media | Audience opens a subscribe-only connection to stage tracks; add a low rendition and choose by tile size. `useLynkBroadcast.*`, `useLynkViewer.*`, stage components. |
| Admission | Audience joins must not take the room row lock or call Fishjam. `video_join_room`, new SQL beside `lynk_admit_member_atomic`. |
| Presence | Audience is a count, not rows everyone subscribes to. `video_heartbeat`, `useRoomHeartbeat`, `video_list_rooms`. |
| Roster | Stage roster pushed in full; audience roster paged and searched on demand. `lynk_room_roster`, `video/api.ts`, participants sheets. |
| Chat | Server broadcasts the inserted message; clients append; history by cursor; durable rate limit. `lynk-room-comment`, `comments.ts`, `useRoomChat`. |
| Tokens | Audience tokens longer-lived; revocation by event. |

Relay capacity for hundreds of subscribers per room is a question for the MoQ
provider; the repo neither configures nor evidences it.

## Paid dated Lynk: where the chain breaks

Today a paid dated Lynk exists only as a full ticketed event with "Add an event
Lynk" on. That path works on web and native: room at publish, admission reads
`tickets`, waiting room, host start, expiry, cancel with refund.

1. No standalone scheduled or priced Lynk; the create form has no date or
   price (`sneaky-lynk/stores/create-store.ts:19-43`).
2. Native sells every ticket through Stripe PaymentSheet, including Lynk-only
   events (`lib/hooks/use-ticket-checkout.ts:69-71`). App Store guideline 3.1.1
   risk for a digital live experience.
3. Overselling: room seats come from the host's plan (5 to 50) while a ticket
   tier defaults to 200 and checkout holds against the tier only. Late payers
   get "Room is full" with no refund.
4. A free-plan host gets 5 seats and 5 minutes on a paid event.
5. Purchase skips verification; waiting and joining enforce it. Guest checkout
   can buy but cannot join until the ticket is claimed by an account.
6. Host no-show or early end: no refund, no notice.
7. Guest card shows no price, date, ticket state or countdown; non-holders have
   no buy action.
8. No "host is live" push; the reminder email has no join link.
9. The $2.99 `sneaky_access` paywall is dead: flag off, not mounted on web, and
   no admission code reads its table.

### Rules set by the owner (2026-12-02)

1. A Lynk that costs money is paid for through the event: the admission
   ticket is the pass.
2. The host onboards as an event organizer (connected payout account).
3. A ticket holder may view that Lynk without any Sneaky Lynk subscription.
4. A host no-show refunds ticket holders after an allowed grace time.
5. Events that are not Sneaky Lynk events keep their existing rules.
6. A live Sneaky Lynk event appears in the live Lynks list and opens its event
   page, where a guest pays.
7. Paid Lynk events are scheduled from Events, not from Lynk create.
8. Ordinary Sneaky Lynks between users are unchanged.

Overselling is closed for Sneaky Lynk events: they sell at most 49 admission
tickets (50 seats with the host), enforced by a `ticket_types` trigger
(`migrations/20261202213000_sneaky_lynk_event_ticket_inventory.sql`) and
checked before publish on web and native. Turning an existing ticketed event
into a Sneaky Lynk event after its tiers exist is not re-checked.

A Sneaky Lynk event is an event held in its Lynk room: `location_type` is
`virtual` and it has a `lynk_room_id` (`isSneakyLynkEvent` in
`supabase/functions/_shared/event-access.ts`). An in-person event with a
companion Lynk is not one.

Where the code stands against them:

| Rule | State |
|---|---|
| 1 | Already true. Admission reads `tickets` (`supabase/functions/_shared/event-access.ts`). The dead $2.99 paywall should be deleted. |
| 2 | Already gated at publish on web and native (`events/event-create.web.tsx`, `routes/screens/(protected)/events/create.tsx`): a paid event cannot be published until the organizer's payout account can take charges and payouts. Checkout re-checks server-side. |
| 3 | Guests were never asked for a subscription, but the room carried the host's Sneaky Lynk plan: five seats and five minutes on the free plan. Fixed in `_shared/event-lynk-entitlement.ts`: a paid event's room seats its admission inventory plus the host (capped at 50 until stage + audience ships) and runs for the event's window. Applied when the host starts and by the lifecycle sweep. Free and invite-only event Lynks keep the host's plan. |
| 5 | The paid-event room limits apply only to Sneaky Lynk events. An in-person event with a companion Lynk keeps the host's plan and is never listed to people without admission. |
| 6 | `video_list_rooms` lists a live, public, published Sneaky Lynk event to everyone, marked `ticketRequired` for people without admission. Web and native cards read "Get tickets" or "View event" and open the event page (`sneaky-lynk/discovery-event-entry.ts`). Private, hidden, unpublished, cancelled and not-yet-live events are never shown to non-holders. |
| 4 | Built. Grace is 15 minutes after the scheduled start (`_shared/event-lynk-no-show.ts`). The lifecycle sweep calls `event-cancel` with the cron secret; `event-cancel` re-derives the no-show from the event and its Lynk lifecycle before cancelling, refunds through its existing batched, idempotent sweep, and tells ticket holders the host did not start. A room that went live, even briefly, is not a no-show. |

## UX defects still open

- Paywall copy contradicts itself: "free limit of 7 participants"
  (`components/SneakyPaywallModal.tsx:176-178`) vs "Up to 5 people"
  (`components/SneakySubscriptionModal.tsx:95-99`).
- Plan tables disagree. The native modal shows 15 people / $15 and "Unlimited" /
  $25 (`components/SneakySubscriptionModal.tsx:90-125`); the server enforces 10
  and 50 (`supabase/functions/_shared/lynk-subscription.ts:20-21`); other
  sources say 25 / $14.99 and 50 / $24.99. Live prices unverified.
- Discovery cards that are not joinable are disabled, so the explanation toast
  can never show (`ui/LiveRoomCard.tsx:31`).
- Web can create an app-only room its host cannot enter
  (`screens/create.web.tsx:477-484`).
- Prejoin defaults differ: web starts camera and mic on
  (`stores/room-ui-store.ts:126-127`), native starts both off.
- Web: Remove and Mute everyone have no confirmation; there is no Report.
- Web panels are modal on desktop, so you cannot mute or react with chat open.
- Each group tile loses 44 px to a "Focus" bar and carries two permanent 44 px
  overlay buttons (`ui/web/RoomStage.tsx:177-191`, `ui/web/room-stage.tsx:435-459`).
- No remote mute or raised-hand indicator on web tiles; no active-speaker focus.
- Design tokens in `packages/app/lib/theme/tokens.ts` are not imported by the
  feature; `#3FDCFF` appears 133 times although the tokens replaced it.
- Vocabulary drifts across Lynk / room / session / space / lobby / seats / screens.
- Reconnect-exhausted has no Rejoin (`ui/RoomConnectionNotice.tsx:31,47`).

## Code health

- `ServerRoom` is 1,547 lines (`routes/screens/(protected)/sneaky-lynk/room/[id].tsx:1039-2586`)
  and `RoomInner` 1,369 (`sneaky-lynk/screens/room.web.tsx:372-1741`).
- Removed in pass 3 (1,492 lines, nothing rendered or imported them):
  `VideoStage`, `SpeakerGrid`, `ListenerGrid`, `VideoThumbnailRow`,
  `TopicPills`, `stores/pin-store.ts`, `mocks/data.ts`.
- 146 `useState` sites in the Lynk surface against the Zustand-only rule.
- 26 tests match the room screens' source text with regular expressions, so
  reformatting or splitting those files breaks them. They need replacing with
  behavioural tests before the big components can be split.
- `packages/app/eslint.config.mjs:76-82` turns off every `@typescript-eslint`
  and `react-hooks` rule; lint is not a CI gate; no formatter is configured.
- `video_rooms.host_id` is read in `video_join_room/index.ts:408,435,441` but the
  audit found no such column, which would make `isHost` always false there.
- `sneaky-billing-checkout/index.ts:130` allows a second subscription while
  `trialing` or `past_due`; no Stripe idempotency keys.
- `supabase/functions/create-test-user/index.ts:79` has a secret in source.

## Seven-account live test: prerequisites

The live run needs things only the owner can provide.

1. Supabase access to the DVNT project (`npfjanxturvmjyevoyfo`) so a branch can
   be created. The migrations in the repo do not create the base tables, so a
   fresh local stack will not boot.
2. Seven accounts that pass verified admission: profile photo and a first post
   each; accounts created on or after 2026-10-09 also need a verified email and
   a passed ID check. There is no test bypass.
3. The host on a plan with at least 7 seats (free is 5 seats and 5 minutes).
4. MoQ relay and Fishjam credentials for the branch environment.

The existing two-client Playwright spec (`apps/web/e2e/specs/lynk-moq.spec.ts`)
expects a guest to be a listener, but participants now publish; it needs
updating before it is extended to seven.

## Not verified

Physical iOS and Android, Safari, Bluetooth routing, real audibility, relay
behaviour under load, and whether `video_room_members` is in the realtime
publication (no migration in the repo adds it).
