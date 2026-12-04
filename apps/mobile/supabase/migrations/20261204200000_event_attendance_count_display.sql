-- Public event page/card presentation, independent from attendee identities.
-- Do not mutate existing tickets, RSVP counters, or organizer reporting.
BEGIN;

ALTER TABLE public.events ADD COLUMN IF NOT EXISTS show_attendance_count boolean;
COMMENT ON COLUMN public.events.show_attendance_count IS
  'Optional public attendance-count display override. NULL defaults off for sensitive events and on elsewhere. Does not change staff counters or guest-list access.';

CREATE OR REPLACE FUNCTION public.event_attendance_count_display(p_override boolean, p_type text, p_category text, p_linked boolean)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT COALESCE(p_override, COALESCE(NULLIF(p_type, ''), p_category, '') <> 'sex_party' AND NOT COALESCE(p_linked, false));
$$;

DO $patch$
DECLARE
  sig text;
  src text;
  updated text;
  before text;
  after text;
  predicate constant text := 'public.event_attendance_count_display(e.show_attendance_count, e.event_type::text, e.category::text, e.lynk_room_id IS NOT NULL)';
BEGIN
  FOREACH sig IN ARRAY ARRAY[
    'public.get_event_detail(integer,integer)',
    'public.get_events_home(integer,integer,integer,integer,boolean,boolean,boolean,text,text,text)',
    'public.get_events_home(integer,integer,integer,integer,boolean,boolean,boolean,text,text,text,boolean)',
    'public.get_events_for_you(integer,integer,integer)'
  ] LOOP
    src := pg_get_functiondef(sig::regprocedure);
    IF position(predicate IN src) > 0 THEN CONTINUE; END IF;
    before := 'COALESCE(e.total_attendees, 0) AS total_attendees,';
    after := 'CASE WHEN ' || predicate || ' THEN COALESCE(e.total_attendees, 0) END AS total_attendees, e.show_attendance_count,';
    IF (length(src) - length(replace(src, before, ''))) <> length(before) THEN
      RAISE EXCEPTION 'Unexpected event count projection in %', sig;
    END IF;
    updated := replace(src, before, after);
    IF sig LIKE 'public.get_event_detail%' THEN
      -- The nested metadata duplicates the already redacted projection.
      updated := replace(updated, 'COALESCE(ev.total_attendees, 0)', 'ev.total_attendees');
    ELSE
      before := 'COALESCE\(att\.attendee_count, 0\)[[:space:]]+AS rsvp_count,';
      IF (SELECT count(*) FROM regexp_matches(updated, before, 'g')) <> 1 THEN
        RAISE EXCEPTION 'Unexpected RSVP count projection in %', sig;
      END IF;
      updated := regexp_replace(updated, before, 'CASE WHEN ' || predicate || ' THEN COALESCE(att.attendee_count, 0) END AS rsvp_count,');
    END IF;
    EXECUTE updated;
  END LOOP;

  src := pg_get_functiondef('public.enforce_event_owner_write()'::regprocedure);
  before := '''publish_at'', ''show_attendees'',';
  after := '''publish_at'', ''show_attendees'', ''show_attendance_count'',';
  IF position(after IN src) = 0 THEN
    IF (length(src) - length(replace(src, before, ''))) <> length(before) THEN
      RAISE EXCEPTION 'Unexpected event content allowlist';
    END IF;
    EXECUTE replace(src, before, after);
  END IF;
END
$patch$;
COMMIT;
