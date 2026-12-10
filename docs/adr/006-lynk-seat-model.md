# ADR 006: Sneaky Lynk seat model

Status: proposed (draft PR, migration not applied anywhere)
Date: 2026-12-09

## Context

Decided by Mike on 2026-12-09 (build prompt section 2): a Sneaky Lynk room is
50 people, as 1 host + 49 guests or 2 hosts + 48 guests, never more than two
hosts. Sneaky Lynk events use the same 50.

At master `9c95264` nothing in SQL knew about hosts:

- `lynk_admit_member_atomic` counted every active member against one number,
  with no seat held by role
  (`apps/mobile/supabase/migrations/20261107150000_event_lynk_atomic_admission_window.sql:112-127`).
  A host who dropped out of a full room came back to `room_full`.
- `lynk_accept_cohost_atomic` had no co-host count check (same file, L277-284),
  and `video_change_role` promoted without counting
  (`apps/mobile/supabase/functions/video_change_role/index.ts:174-179`), so a
  room could have any number of co-hosts. The stage draws two host tiles, and a
  third host landed in the crowd.
- An invite reserved nothing. At 1 + 49 the invitee's accept failed, and the
  client copy said so: "a seat is not reserved"
  (`packages/app/features/sneaky-lynk/cohost-invite-policy.ts:52`).
- `video_leave_room` recounted, wrote a `member_left` event, revoked tokens and
  could end the room even when the caller had no active row
  (`apps/mobile/supabase/functions/video_leave_room/index.ts:121-243`). With a
  held host seat, a stray leave from someone else could end a room whose host
  had only dropped.

## Decision 1: one function says how many seats each side has

`public.lynk_room_seats(room_id)` returns `total_seats`, `host_seats` and
`guest_seats` (migration `20261210023309_lynk_seat_model.sql`).

- `total_seats` is `max_participants`, capped at 50. A NULL max is 50. Plan
  limits still set `max_participants` (`video_create_room`); this ADR does not
  change any plan.
- `host_seats` is 1, or 2 once the co-host seat is held. Never more than 2.
- `guest_seats` is `total_seats - host_seats`.

A free 5-seat room is 1 + 4, or 2 + 3 with a co-host. A 50-seat room is
1 + 49 or 2 + 48.

The co-host seat is held when either is true:

1. a member has role `co-host` and is not kicked or banned. A co-host who
   dropped out (`left`) keeps the seat;
2. a pending `lynk_cohost_invites` row exists whose inviter still holds a
   hosting role in the room, and whose invitee is not the host.

`lynk_cohost_claims(room_id, except_user)` counts those, and both the seat
function and the write paths below use the same definition.

## Decision 2: admission seats guests in guest seats only

`lynk_admit_member_atomic` keeps its signature and grants, and now calls
`lynk_admit_member_seated`, which runs under the same `video_rooms` row lock:

- the host, or a named co-host, coming back is admitted without a capacity
  check. A host or co-host re-entering never gets `room_full`;
- an active member reconnecting keeps their seat, as before;
- anyone else is a guest and needs `active guests < guest_seats`.

Because guests never fill a held seat, the host or co-host always fits when
they return. The refusal carries `hostSeats` and `guestSeats` beside
`current` and `max`.

A kicked co-host who is let back in returns as a participant. Keeping the old
role would seat a second co-host beside one named after the kick.

## Decision 3: never more than one co-host, checked under the room lock

Every path that makes a co-host takes the room lock and refuses with
`cohost_taken` while another co-host is named:

- `lynk_accept_cohost_atomic` (accepting an invite). The invite stays pending,
  so it can be accepted if the host frees the seat. Accepting closes any other
  pending invite in the room; rooms may hold several from before this change.
- `lynk_change_role_atomic`, the new SQL path `video_change_role` calls. Only
  the active host changes roles. Promotion needs an active member. Demotion
  also works on a co-host who has dropped out, so the host can free a seat
  held for someone who is not coming back.
- `lynk_invite_cohost_atomic`, the new SQL path `lynk-cohost-invite` calls for
  `invite`. Only the active host invites; a co-host can no longer invite,
  because the only seat they could offer is their own.

An invite holds the co-host seat, so it needs one to hold. An outside invitee
is refused with `room_full` at 1 + 49. An active guest can always be invited:
they move from a guest seat to the co-host seat when they accept.

A new nomination (an invite, or a promotion) replaces an unanswered invite and
returns its id in `replacedInviteIds`. It never replaces a named co-host; the
host demotes them first. The replaced invite is marked `declined`, and its
invitee gets `invite_resolved` if they try to accept.

## Decision 4: a leave that changed nothing does nothing

`video_leave_room` returns `{ left: false, roomEnded: false }` before any
recount, event, token write or auto-end unless its update moved an `active`
row to `left`. Personal calls share the function and keep the earlier
behaviour; the call screen relies on a leave ending an empty call.

## Decision 5: rate limits on leave, heartbeat, role change and invite

The edge functions already have two helpers. No dependency was added.

| Function | Helper | Key | Limit |
| --- | --- | --- | --- |
| `video_leave_room` (Lynk rooms) | `_shared/rate-limit.ts` `checkRateLimit` (per isolate) | user + room | 10 a minute |
| `video_heartbeat` | `checkRateLimit` | user + room | 6 a minute (the client sends one every ~30 s) |
| `video_change_role` | `_shared/db-rate-limit.ts` `consumeDbRateLimit` (shared table) | user | 20 a minute |
| `lynk-cohost-invite` `invite` | `consumeDbRateLimit` | user | 10 per 10 minutes |

Leave and heartbeat are frequent and cheap after the early return, so the
in-memory limiter is enough and adds no write per call. Role change and invite
notify other people, so their count is shared across isolates and fails
closed.

## Consequences

- Sneaky Lynk events: the 2026-12-04 seat cap sells 49 tickets and the
  2026-12-07 sizer sets the room to `least(50, tickets + 1)`. Neither is in
  production (docs/00-baseline.md, "Deployed state"). With this migration a
  co-host in such a room leaves `tickets - 1` guest seats, so one ticket holder
  could be refused. WS-5 replaces both with reads of `lynk_room_seats`
  (tickets sellable = 50 - host seats; room size = tickets + host seats). Ship
  this migration together with, or before, WS-5, and never apply the
  2026-12-04/2026-12-07 sizer alone.
- Rooms filled under the old allocator can hold more guests than
  `guest_seats`. New guests are refused until enough leave; returning hosts
  are still admitted, so such a room can briefly exceed `max_participants`
  by the excess. Fishjam caps the media room at the same number: on the
  preview branch, peer 51 at `maxPeers = 50` got
  `409 {"errors":"Reached peers limit in room …"}`. The RTC join maps that
  to `media_unavailable` and leaves the room alone. The extra member stays
  admitted with no media until someone leaves; a returning host still gets
  media, because their old peer is revoked first.
- An accepted event co-organizer who starts the room still joins as a
  participant (audit, "Sneaky Lynk Events", P1 flow defect). WS-5 admits them
  as co-host; under this model they then hold the co-host seat.
- The co-host invite copy no longer says a seat is not reserved.

## Rollback

The migration only uses `CREATE OR REPLACE FUNCTION`; it adds no table or
column. To roll back, re-run the function bodies of
`20261107150000_event_lynk_atomic_admission_window.sql` in a new migration,
drop `lynk_admit_member_seated`, `lynk_room_seats`, `lynk_cohost_claims`,
`lynk_invite_cohost_atomic` and `lynk_change_role_atomic`, and redeploy the
four edge functions from master. Deploy order going forward: migration first,
then `video_change_role` and `lynk-cohost-invite` (they call the new RPCs),
then `video_leave_room` and `video_heartbeat`.

## Tests

- `scripts/test-lynk-seat-model.cjs`: the real migrations in PGlite, plus
  concurrent accepts, joins and promotions against a throwaway Postgres
  (`LYNK_SEAT_PG_URL`; the `seat-model` job in
  `.github/workflows/lynk-room-regressions.yml` runs a `postgres:14` service).
- `apps/mobile/supabase/functions/video_leave_room/index.test.cjs` and
  `apps/mobile/supabase/functions/video_change_role/index.test.cjs`: the real
  handlers against a synthetic database.
