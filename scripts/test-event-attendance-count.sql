-- Execute in a disposable empty PostgreSQL database with psql -v ON_ERROR_STOP=1.
CREATE TABLE public.events (
  id integer PRIMARY KEY, event_type text, category text, lynk_room_id uuid,
  total_attendees integer, show_attendees boolean
);
CREATE FUNCTION public.enforce_event_owner_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_content text[] := ARRAY['visibility', 'is_hidden', 'publish_at', 'show_attendees', 'age_restriction'];
BEGIN
  IF (to_jsonb(OLD) - v_content) <> (to_jsonb(NEW) - v_content) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER owner_guard BEFORE UPDATE ON public.events FOR EACH ROW EXECUTE PROCEDURE public.enforce_event_owner_write();
CREATE FUNCTION public.get_event_detail(integer,integer) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('event', row_to_json(ev), 'attendees',
    json_build_object('total', COALESCE(ev.total_attendees, 0), 'rsvp_count', COALESCE(ev.total_attendees, 0)))
  FROM (SELECT COALESCE(e.total_attendees, 0) AS total_attendees, e.show_attendees FROM events e WHERE e.id=$1) ev;
$$;
CREATE FUNCTION public.get_events_for_you(integer,integer,integer) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_agg(ev ORDER BY ev.id) FROM (
    SELECT e.id, COALESCE(e.total_attendees, 0) AS total_attendees, COALESCE(att.attendee_count, 0) AS rsvp_count, e.show_attendees
    FROM events e LEFT JOIN LATERAL (SELECT 42 AS attendee_count) att ON true
  ) ev;
$$;
CREATE FUNCTION public.get_events_home(integer,integer,integer,integer,boolean,boolean,boolean,text,text,text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_agg(ev ORDER BY ev.id) FROM (
    SELECT e.id, COALESCE(e.total_attendees, 0) AS total_attendees, COALESCE(att.attendee_count, 0)   AS rsvp_count, e.show_attendees
    FROM events e LEFT JOIN LATERAL (SELECT 42 AS attendee_count) att ON true
  ) ev;
$$;
CREATE FUNCTION public.get_events_home(integer,integer,integer,integer,boolean,boolean,boolean,text,text,text,boolean) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_agg(ev ORDER BY ev.id) FROM (
    SELECT e.id, COALESCE(e.total_attendees, 0) AS total_attendees, COALESCE(att.attendee_count, 0) AS rsvp_count, e.show_attendees
    FROM events e LEFT JOIN LATERAL (SELECT 42 AS attendee_count) att ON true
  ) ev;
$$;

INSERT INTO public.events VALUES (1,'party','music',null,50,false),
 (2,'sex_party','music',null,1,true),
 (3,'virtual_session',null,'aaaaaaaa-0000-0000-0000-000000000000',4,false);
\ir ../apps/mobile/supabase/migrations/20261204200000_event_attendance_count_display.sql
\ir ../apps/mobile/supabase/migrations/20261204200000_event_attendance_count_display.sql

DO $$
DECLARE
  home json := get_events_home(20,0,null,null,null,false,false,null,null,null,true);
  legacy json := get_events_home(20,0,null,null,null,false,false,null,null,null);
  for_you json := get_events_for_you(null,20,0);
BEGIN
  IF home::jsonb IS DISTINCT FROM legacy::jsonb OR home::jsonb IS DISTINCT FROM for_you::jsonb THEN RAISE EXCEPTION 'projection mismatch'; END IF;
  IF (home->0->>'total_attendees')::int IS DISTINCT FROM 50
    OR home->1->>'total_attendees' IS NOT NULL
    OR home->1->>'rsvp_count' IS NOT NULL
    OR home->2->>'total_attendees' IS NOT NULL THEN RAISE EXCEPTION 'discovery defaults wrong: %', home; END IF;
  IF get_event_detail(2,null)->'attendees'->>'total' IS NOT NULL THEN RAISE EXCEPTION 'nested detail total exposed'; END IF;
  UPDATE events SET show_attendance_count=false WHERE id=1;
  UPDATE events SET show_attendance_count=true WHERE id=2;
  IF get_event_detail(1,null)->'event'->>'total_attendees' IS NOT NULL
    OR (get_event_detail(2,null)->'attendees'->>'total')::integer IS DISTINCT FROM 1
    OR (SELECT total_attendees FROM events WHERE id=1) IS DISTINCT FROM 50
    OR (SELECT show_attendees FROM events WHERE id=1) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'overrides, staff totals, or attendee identities changed incorrectly';
  END IF;
END
$$;
