# Protected event attendance

Only canonical `sex_party` events or events linked through `lynk_room_id` are
protected by default. An unlinked Virtual Session, an NSFW flag, a title, or
another adult event type does not opt an event into this policy.

`events.show_attendees` is an organizer-controlled boolean. Only `true` opens a
protected event's social attendee list; `false`, `NULL`, and pre-feature records
remain hidden. The owner and accepted admin/editor can change the setting.
Ordinary events retain their prior behavior and do not retain a latent opt-in.
Duplicating an event starts with a new, off attendance choice.

When enabled, protected lists still require the authenticated viewer to be the
host, an accepted co-organizer, an attendee with a going RSVP, or a holder of an
active/scanned ticket. Existing event visibility continues to apply. Anonymous,
nonattending, and pending co-organizer callers cannot use the opt-in as an access
bypass. Counts, ticket tiers, personal tickets/RSVP state, and separately authorized
organizer management remain available.

## Covered boundaries

- Direct avatar and paginated attendee RPCs, event-detail embedded avatars.
- Both discovery home overloads and personalized event results. Friend-attendance
  counts and their scoring contribution are suppressed when the list is hidden.
- Direct RSVP reads under a restrictive policy, preserving self and authorized
  manager access even while the social list is hidden.
- Service-role bootstrap responses, using verified session identity and explicit
  attendance checks rather than a caller-supplied viewer ID.
- Native/web event details, native card previews, paged-store late responses,
  optimistic/realtime caches, and persisted native query cache invalidation.

## Release ordering (not performed by this change)

This PR contains migration source only. Do not consider production protected
until both database and Edge Function changes are released and verified.

1. Release `bootstrap-events` and its shared helper first. It is compatible with
   the pre-column schema and treats a missing setting as off for protected types.
2. Review and apply `20261023231057_sensitive_event_attendee_privacy.sql` through
   the normal migration process. Unexpected existing RPC-definition drift aborts
   the transaction rather than replacing an unknown function body.
3. Release `create-event` and `event-drafts`, then web/native clients. Creation
   writes the new column, so its new server implementation needs the migration.
4. Verify the anonymous/attendee/organizer matrix in a non-production fixture and
   perform authorized read-only production verification. Do not create live RSVP
   or ticket fixtures as part of verification.

The migration changes no existing attendance or ticket rows, acceptance statuses,
financial data, or counter-maintenance behavior. Never revert to the old backend
identity responses as a casual rollback; preserve a closed privacy boundary.

## Offline verification

The dedicated GitHub Actions workflow installs isolated pinned fixture tools.
`test-event-attendee-privacy-sql.cjs` runs published repository RPC bodies and the
actual migration against synthetic PostgreSQL/PGlite rows. Bootstrap tests run
the actual handler. Organizer tests mount web controls and DOM-adapted native
controls and execute real stores. These are not physical-device acceptance tests.

## Organizer opt-out on any event (web)

In Event Edit → Visibility or Create → Visibility & audience, turn off
**Who’s Going**. This hides the social section and its profile previews without
changing event visibility, RSVP, admission, the organizer roster, or aggregate
totals elsewhere. Standard events keep their existing default (on); Sex Party
and linked Sneaky Lynk events still require explicit opt-in and eligible viewers.
An explicit hide wins over protected opt-in and carries forward to copies.
Users cannot gain organizer edit access by setting or clearing the toggle.

Release the tested changes together, in this order:
1. Release the updated bootstrap-events reader using its new shared helper. It
   works before the new column exists. Do not revert to a reader that ignores
   `hide_attendees` after organizers can start using the control.
2. Preflight the current read function definitions and the organizer write guard
   against the migration anchors. Apply `20261210033000_event_attendee_opt_out.sql`
   through the approved migration process. This adds a false-by-default column,
   a write guard, and extends the current projections and privacy decision
   without rewriting attendance rows or replacing admission rules.
3. Release create-event and event-drafts, then the web editor/detail build.
   Existing clients omit the new field and don't overwrite an organizer's hide.
4. Verify organizer save and reload on phone and desktop; check signed-in member
   and logged-out event pages for absence of the section when off. Verify
   attendee management and own tickets/RSVP are unchanged. Do not create real
   tickets/RSVPs or change a real event's privacy without owner's direction.
