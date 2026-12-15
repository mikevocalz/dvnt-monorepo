// Synthetic schema and migration chain for the Sneaky Lynk event seat tests
// (test-sneaky-lynk-event-seats.cjs on PGlite, test-sneaky-lynk-event-seat-race-postgres.cjs
// on a disposable local PostgreSQL). Never points at a live database.
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

const migration = (name) => readFileSync(resolve(
  __dirname, '../apps/mobile/supabase/migrations', name,
), 'utf8');
const WS5 = '20261210180000_sneaky_lynk_event_seats.sql';
const AUDIO = '20261211161614_sneaky_lynk_event_door_and_free_audio.sql';
const SEAT_CAP = '20261214230000_lynk_room_seat_cap_everywhere.sql';
const FOLLOWUPS = '20261215001000_lynk_seat_cap_followups.sql';
const SKIP_LOCKED = '20261215030000_lynk_seat_reconcile_skip_locked.sql';
// LYNK_SEAT_SKIP_LOCKED_BASELINE=1 leaves out 20261215030000 to show race case 11 deadlock.
const SKIP_LOCKED_BASELINE = !!process.env.LYNK_SEAT_SKIP_LOCKED_BASELINE;
const BASELINE = !!process.env.LYNK_EVENT_SEATS_BASELINE;
// LYNK_SEAT_FOLLOWUPS_BASELINE=1 leaves out only the #355 review follow-ups,
// to show which cases fail on the 20261214 rules.
const FOLLOWUPS_BASELINE = !!process.env.LYNK_SEAT_FOLLOWUPS_BASELINE;
const MIGRATIONS = [
  '20261015031100_lynk_atomic_member_admission.sql',
  '20261107150000_event_lynk_atomic_admission_window.sql',
  '20261107151000_event_lynk_terminal_start.sql',
  '20261202213000_sneaky_lynk_event_ticket_inventory.sql',
  '20261203100000_sneaky_lynk_event_conversion_inventory.sql',
  '20261204040000_sneaky_lynk_combined_seat_cap.sql',
  '20261204041000_event_lynk_claim_no_show.sql',
  '20261207163000_event_lynk_refund_and_seat_entitlement.sql',
  '20261202220000_lynk_release_stale_seats.sql',
  '20261210023309_lynk_seat_model.sql',
  ...(BASELINE ? [] : [WS5, AUDIO, SEAT_CAP]),
  ...(BASELINE || FOLLOWUPS_BASELINE ? [] : [FOLLOWUPS]),
  ...(BASELINE || FOLLOWUPS_BASELINE || SKIP_LOCKED_BASELINE ? [] : [SKIP_LOCKED]),
];
const NEVER_STARTED = 'The host did not start this Sneaky Lynk within 15 minutes of its start time.';
const SHORT_SESSION = 'The Sneaky Lynk ended within 10 minutes of going live and the host did not restart it.';

// Column sets mirror the production tables these functions read.
const SCHEMA = `
  DO $$ BEGIN
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  CREATE SCHEMA IF NOT EXISTS auth;
  DO $$ BEGIN
    IF to_regprocedure('auth.jwt()') IS NULL THEN
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
        $f$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $f$;
    END IF;
  END $$;
  CREATE TABLE public.video_rooms (
    id serial PRIMARY KEY, uuid uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    room_kind text NOT NULL DEFAULT 'lynk', status varchar DEFAULT 'open', created_by text DEFAULT 'owner',
    is_public boolean DEFAULT false, max_participants integer DEFAULT 5, participant_count integer DEFAULT 0,
    has_video boolean NOT NULL DEFAULT true, app_only boolean DEFAULT false,
    created_at timestamptz DEFAULT now(), ends_at timestamptz, ended_at timestamptz
  );
  CREATE TABLE public.events (
    id serial PRIMARY KEY, title text DEFAULT 'Fixture event', host_id text DEFAULT 'owner', location_type text DEFAULT 'physical',
    lynk_room_id uuid, ticketing_enabled boolean DEFAULT true, status text DEFAULT 'published',
    start_date timestamptz DEFAULT now() + interval '1 hour', end_date timestamptz DEFAULT now() + interval '3 hours',
    cancelled_at timestamptz, cancel_reason text, price numeric, max_attendees integer,
    share_slug text, visibility text DEFAULT 'public', is_hidden boolean DEFAULT false, publish_at timestamptz
  );
  CREATE TABLE public.event_invites (event_id integer, invited_user_id text, status text);
  CREATE TABLE public.event_co_organizers (
    id serial PRIMARY KEY, event_id integer REFERENCES public.events(id), user_id text,
    accepted boolean DEFAULT false, role text DEFAULT 'admin'
  );
  CREATE TABLE public.organizer_accounts (host_id text PRIMARY KEY, stripe_account_id text, charges_enabled boolean);
  CREATE TABLE public.ticket_types (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id integer REFERENCES public.events(id),
    category text DEFAULT 'admission', price_cents integer DEFAULT 1500, quantity_total integer,
    quantity_sold integer DEFAULT 0, quantity_reserved_comp integer NOT NULL DEFAULT 0, is_active boolean DEFAULT true,
    price_schedule jsonb DEFAULT '[]', sub_allocations jsonb DEFAULT '[]'
  );
  CREATE TABLE public.ticket_addons (event_id integer REFERENCES public.events(id), price_cents integer);
  CREATE TABLE public.tickets (
    id serial PRIMARY KEY, event_id integer REFERENCES public.events(id), ticket_type_id uuid REFERENCES public.ticket_types(id),
    user_id text, category text DEFAULT 'admission', purchase_amount_cents integer, status text DEFAULT 'active'
  );
  CREATE TABLE public.ticket_holds (ticket_type_id uuid, quantity integer, status text DEFAULT 'active', expires_at timestamptz);
  CREATE TABLE public.cart_holds (tier_id uuid, qty integer, released boolean DEFAULT false, expires_at timestamptz);
  CREATE TABLE public.event_lynk_lifecycle (
    event_id integer PRIMARY KEY REFERENCES public.events(id), room_uuid uuid NOT NULL,
    state text NOT NULL DEFAULT 'scheduled', scheduled_start timestamptz, scheduled_end timestamptz,
    live_at timestamptz, started_by text, ended_at timestamptz, updated_at timestamptz DEFAULT now()
  );
  CREATE TABLE public.event_lynk_waiting (event_id integer, user_id text, admitted_at timestamptz);
  CREATE TABLE public.video_room_members (
    id serial PRIMARY KEY, room_id integer NOT NULL, user_id text NOT NULL,
    role varchar DEFAULT 'participant', status varchar DEFAULT 'active',
    joined_at timestamptz DEFAULT now(), left_at timestamptz, last_seen_at timestamptz,
    hand_raised boolean NOT NULL DEFAULT false, is_anonymous boolean NOT NULL DEFAULT false,
    anon_label text, UNIQUE (room_id, user_id)
  );
  CREATE TABLE public.video_room_bans (room_id integer NOT NULL, user_id text NOT NULL, expires_at timestamptz);
  CREATE TABLE public.lynk_cohost_invites (
    id serial PRIMARY KEY, room_id integer NOT NULL, inviter_id text NOT NULL,
    invitee_id text NOT NULL, status text NOT NULL DEFAULT 'pending', responded_at timestamptz
  );
  GRANT SELECT ON public.lynk_cohost_invites TO anon, authenticated;
  CREATE POLICY lynk_cohost_invites_select ON public.lynk_cohost_invites FOR SELECT TO public USING (true);
`;

module.exports = { migration, WS5, AUDIO, SEAT_CAP, FOLLOWUPS, SKIP_LOCKED, SKIP_LOCKED_BASELINE, BASELINE, FOLLOWUPS_BASELINE, MIGRATIONS, NEVER_STARTED, SHORT_SESSION, SCHEMA };
