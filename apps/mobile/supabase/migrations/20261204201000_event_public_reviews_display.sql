-- A display preference only: keep existing reviews, scores, and private feedback unchanged.
BEGIN;
ALTER TABLE public.event_private_feedback_settings
  ADD COLUMN show_public_reviews boolean NOT NULL DEFAULT true;

CREATE FUNCTION public.get_event_feedback_settings(p_event_id integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN public.can_view_event(p_event_id) OR public.can_manage_event_feedback(p_event_id)
    THEN jsonb_build_object(
      'privateFeedback', COALESCE((SELECT s.enabled FROM public.event_private_feedback_settings s WHERE s.event_id = p_event_id), false),
      'showPublicReviews', COALESCE((SELECT s.show_public_reviews FROM public.event_private_feedback_settings s WHERE s.event_id = p_event_id), true)
    )
    ELSE NULL END;
$$;
REVOKE ALL ON FUNCTION public.get_event_feedback_settings(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_event_feedback_settings(integer) TO anon, authenticated;

CREATE FUNCTION public.set_event_public_reviews_visible(p_event_id integer, p_visible boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(749101, p_event_id);
  IF public.can_manage_event_feedback(p_event_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Not authorized to change public review display' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.event_private_feedback_settings(event_id, enabled, show_public_reviews)
    VALUES (p_event_id, false, p_visible)
    ON CONFLICT (event_id) DO UPDATE SET show_public_reviews = excluded.show_public_reviews;
  RETURN p_visible;
END;
$$;
REVOKE ALL ON FUNCTION public.set_event_public_reviews_visible(integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_event_public_reviews_visible(integer, boolean) TO authenticated;
COMMIT;
