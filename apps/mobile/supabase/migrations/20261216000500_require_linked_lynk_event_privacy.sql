-- Apply event metadata rules on every write path, including signed-in
-- PostgREST edits. No backfill: existing untouched event rows are unchanged.
BEGIN;

CREATE OR REPLACE FUNCTION public.enforce_linked_lynk_event_privacy()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.lynk_room_id IS NOT NULL THEN
    NEW.age_restriction := CASE WHEN NEW.age_restriction = '21+' THEN '21+' ELSE '18+' END;
    NEW.hide_attendees := true;
    NEW.show_attendees := false;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_linked_lynk_event_privacy() FROM PUBLIC, anon, authenticated;

-- Run after the existing before-write owner and attendance permission
-- checks. The canonical values must not erase an unauthorized attempted edit
-- before those guards get a chance to reject it.
DROP TRIGGER IF EXISTS zz_enforce_linked_lynk_event_privacy ON public.events;
CREATE TRIGGER zz_enforce_linked_lynk_event_privacy
  BEFORE INSERT OR UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.enforce_linked_lynk_event_privacy();

COMMIT;
