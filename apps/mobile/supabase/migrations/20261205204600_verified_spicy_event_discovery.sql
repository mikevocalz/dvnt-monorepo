-- Home now requests Spicy events for admitted viewers. Enforce the existing
-- verified-adult rule with the same JWT and statement that returns event rows.
-- Keep the current function's publication, visibility, and ticket projections.
DO $$
DECLARE
  definition text := pg_get_functiondef(
    'public.get_events_home(integer,integer,integer,integer,boolean,boolean,boolean,text,text,text,boolean)'::regprocedure
  );
  mode_filter constant text := '(COALESCE(e.nsfw, false) = COALESCE(p_nsfw, false))';
  adult_filter constant text := '(NOT COALESCE(e.nsfw, false) OR (SELECT public.viewer_is_verified_adult()))';
BEGIN
  IF position(adult_filter IN definition) > 0 THEN RETURN; END IF;
  IF (length(definition) - length(replace(definition, mode_filter, ''))) <> length(mode_filter) THEN
    RAISE EXCEPTION 'Unexpected Spicy event discovery predicate; review the live function before applying';
  END IF;
  EXECUTE replace(definition, mode_filter, mode_filter || ' AND ' || adult_filter);
END $$;
