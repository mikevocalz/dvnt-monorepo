-- See docs/events/attendee-privacy.md. No existing event/ticket/RSVP rows rewritten.
BEGIN;

ALTER TABLE public.events ADD COLUMN IF NOT EXISTS hide_attendees boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.events.hide_attendees IS
  'Organizer opt-out from social Who''s Going. Does not remove organizer access, private RSVP/ticket access, or change attendance totals.';

CREATE OR REPLACE FUNCTION public.guard_event_attendee_opt_out()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.hide_attendees AND NOT (
      COALESCE(auth.jwt()->>'role', '') = 'service_role'
      OR (COALESCE(auth.jwt()->>'role', '') = 'authenticated'
        AND NEW.host_id IS NOT DISTINCT FROM NULLIF(auth.jwt()->>'sub', '')
        AND NULLIF(auth.jwt()->>'sub', '') IS NOT NULL)
    ) THEN
      RAISE EXCEPTION 'Only the organizer may set attendee privacy' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.hide_attendees IS DISTINCT FROM OLD.hide_attendees
      AND NOT public.can_manage_event_attendance(OLD.id) THEN
    RAISE EXCEPTION 'Only the organizer may change attendee privacy' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_event_attendee_opt_out() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_event_attendee_opt_out ON public.events;
CREATE TRIGGER guard_event_attendee_opt_out BEFORE INSERT OR UPDATE OF hide_attendees ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.guard_event_attendee_opt_out();

-- Extend existing verified definitions, rather than replacing any admission,
-- visibility, permissions, or co-organizer rules from earlier releases.
DO $migration$
DECLARE
  target record;
  target_oid oid;
  original text;
  revised text;
BEGIN
  FOR target IN
    SELECT * FROM (VALUES
      ('public.event_attendees_visible(integer)', 'AND (NOT (COALESCE(NULLIF(e.event_type', 'AND e.hide_attendees IS NOT TRUE' || chr(10) || '    AND (NOT (COALESCE(NULLIF(e.event_type', false),
      ('public.get_event_detail(integer,integer)', 'e.show_attendees,', 'e.show_attendees, e.hide_attendees,', false),
      ('public.get_events_home(integer,integer,integer,integer,boolean,boolean,boolean,text,text,text)', 'e.show_attendees,', 'e.show_attendees, e.hide_attendees,', false),
      ('public.get_events_home(integer,integer,integer,integer,boolean,boolean,boolean,text,text,text,boolean)', 'e.show_attendees,', 'e.show_attendees, e.hide_attendees,', false),
      ('public.get_events_for_you(integer,integer,integer)', 'e.show_attendees,', 'e.show_attendees, e.hide_attendees,', false),
      -- The legacy owner guard has no field allowlist. If installed, only the
      -- accepted co-host guard's exact allowlist receives the new content field.
      ('public.enforce_event_owner_write()', '''publish_at'', ''show_attendees'',', '''publish_at'', ''show_attendees'', ''hide_attendees'',', true)
    ) AS edits(signature, before_text, after_text, handles_legacy_guard)
  LOOP
    target_oid := to_regprocedure(target.signature);
    IF target_oid IS NULL AND target.handles_legacy_guard THEN CONTINUE; END IF;
    IF target_oid IS NULL THEN RAISE EXCEPTION 'Missing event privacy prerequisite: %', target.signature; END IF;
    original := pg_get_functiondef(target_oid);
    IF length(original) - length(replace(original, target.after_text, '')) = length(target.after_text)
       AND length(original) - length(replace(original, target.before_text, '')) = length(target.before_text) THEN
      CONTINUE; -- already applied
    END IF;
    IF target.handles_legacy_guard AND position('v_content' IN original) = 0 THEN CONTINUE; END IF;
    IF length(original) - length(replace(original, target.before_text, '')) <> length(target.before_text)
       OR position(target.after_text IN original) <> 0 THEN
      RAISE EXCEPTION 'Event privacy definition drift: %', target.signature;
    END IF;
    revised := replace(original, target.before_text, target.after_text);
    EXECUTE revised;
    IF to_regprocedure(target.signature) IS DISTINCT FROM target_oid OR pg_get_functiondef(target_oid) <> revised THEN
      RAISE EXCEPTION 'Unexpected event privacy replacement: %', target.signature;
    END IF;
  END LOOP;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
