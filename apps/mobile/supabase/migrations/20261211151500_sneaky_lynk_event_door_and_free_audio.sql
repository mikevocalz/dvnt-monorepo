BEGIN;

-- Keep the ticket relationship in one place. This function is private to
-- the two narrow read-only RPCs; clients cannot ask about another member.
CREATE FUNCTION public.lynk_event_user_has_admission(p_event_id integer, p_host text, p_actor text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_actor IS NOT NULL AND (
    coalesce(p_actor = p_host, false)
    OR EXISTS (SELECT 1 FROM public.event_co_organizers o
               WHERE o.event_id = p_event_id AND o.user_id = p_actor AND o.accepted IS TRUE)
    OR EXISTS (SELECT 1 FROM public.tickets t
               WHERE t.event_id = p_event_id AND t.user_id = p_actor
                 AND t.category = 'admission' AND t.status IN ('active', 'scanned'))

  );
$$;
REVOKE ALL ON FUNCTION public.lynk_event_user_has_admission(integer, text, text) FROM PUBLIC, anon, authenticated;

-- A room UUID is a shared door, not a room credential. Return only the
-- published ticket page token and this caller's own entitlement hint.
-- The normal event page and the media join endpoint still authorize access.
CREATE FUNCTION public.get_lynk_event_door(p_room_id uuid)
RETURNS TABLE (share_slug text, needs_ticket boolean, member_event_id integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH caller AS (SELECT nullif(auth.jwt()->>'sub', '') AS actor)
  SELECT CASE WHEN e.visibility IN ('public','link_only') THEN e.share_slug ELSE NULL END,
    NOT public.lynk_event_user_has_admission(e.id, e.host_id, caller.actor),
    CASE WHEN e.visibility = 'private' THEN e.id ELSE NULL END
  FROM public.events e
  JOIN public.video_rooms r ON r.uuid = e.lynk_room_id
  LEFT JOIN public.event_lynk_lifecycle life ON life.event_id = e.id
  CROSS JOIN caller
  WHERE e.lynk_room_id = p_room_id
    AND e.location_type = 'virtual'
    AND ((e.visibility IN ('public', 'link_only') AND e.share_slug ~ '^[a-f0-9]{32}$')
      OR (e.visibility = 'private' AND caller.actor IS NOT NULL AND (
        public.lynk_event_user_has_admission(e.id, e.host_id, caller.actor)
        OR EXISTS (SELECT 1 FROM public.event_invites i WHERE i.event_id = e.id AND i.invited_user_id = caller.actor
                   AND i.status IN ('pending', 'accepted'))
        OR EXISTS (SELECT 1 FROM public.event_co_organizers o WHERE o.event_id = e.id AND o.user_id = caller.actor)
      )))
    AND e.status::text IN ('active', 'published')
    AND e.is_hidden IS NOT TRUE
    AND (e.publish_at IS NULL OR e.publish_at <= now())
    AND r.status = 'open'
    AND r.app_only IS NOT TRUE
    AND r.room_kind IS DISTINCT FROM 'call'
    AND coalesce(life.state, 'scheduled') NOT IN ('ended', 'cancelled')
    AND now() < coalesce(e.end_date, e.start_date + interval '6 hours')
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_lynk_event_door(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_lynk_event_door(uuid) TO anon, authenticated;

-- Event ticket holders aren't yet members and intentionally cannot SELECT
-- the private video_rooms row. Allow only the two settings needed to render
-- entry; no event title, roster, provider ID, token, or media permissions.
CREATE FUNCTION public.get_lynk_event_room_preview(p_room_id uuid)
RETURNS TABLE (has_video boolean, room_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.has_video, r.status::text
  FROM public.events e
  JOIN public.video_rooms r ON r.uuid = e.lynk_room_id
  WHERE e.lynk_room_id = p_room_id
    AND e.location_type = 'virtual'
    AND e.status::text IN ('active', 'published')
    AND r.room_kind IS DISTINCT FROM 'call'
    AND public.lynk_event_user_has_admission(e.id, e.host_id, nullif(auth.jwt()->>'sub', ''))
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.get_lynk_event_room_preview(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_lynk_event_room_preview(uuid) TO authenticated;


-- Use the same event lock as inventory and conversion. Pricing must be safe
-- both when the audio room is attached and when checkout inventory is edited.
CREATE FUNCTION public.enforce_free_lynk_audio_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  audio boolean;
  guest_limit integer;
BEGIN
  IF NEW.location_type IS DISTINCT FROM 'virtual' OR NEW.lynk_room_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), NEW.id);
  SELECT r.has_video IS FALSE, least(r.max_participants, 50) - 1
    INTO audio, guest_limit
    FROM public.video_rooms r WHERE r.uuid = NEW.lynk_room_id FOR SHARE;
  IF audio IS NOT TRUE THEN RETURN NEW; END IF;
  IF coalesce(NEW.price, 0) <> 0
    OR EXISTS (SELECT 1 FROM public.ticket_types t WHERE t.event_id = NEW.id AND (
      t.price_cents <> 0 OR coalesce(t.price_schedule, '[]'::jsonb) <> '[]'::jsonb
      OR coalesce(t.sub_allocations, '[]'::jsonb) <> '[]'::jsonb))
    OR EXISTS (SELECT 1 FROM public.ticket_addons a WHERE a.event_id = NEW.id)
    OR EXISTS (SELECT 1 FROM public.tickets t WHERE t.event_id = NEW.id
               AND t.status IN ('active', 'scanned', 'transfer_pending')
               AND coalesce(t.purchase_amount_cents, 0) > 0)
  THEN
    RAISE EXCEPTION 'Audio-only Lynk events are free. Remove paid tickets, pricing schedules and add-ons.' USING ERRCODE = '23514';
  END IF;
  IF NEW.max_attendees > guest_limit OR (
    SELECT coalesce(sum(t.quantity_total), 0) FROM public.ticket_types t
    WHERE t.event_id = NEW.id AND t.category = 'admission' AND t.is_active IS NOT FALSE
  ) > guest_limit THEN
    RAISE EXCEPTION 'Audio-only Lynk events must stay within the hosting plan’s % guest seats.', guest_limit USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.enforce_free_lynk_audio_catalog()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  guest_limit integer;
  other_guests bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), NEW.event_id);
  SELECT least(r.max_participants, 50) - 1 INTO guest_limit
    FROM public.events e JOIN public.video_rooms r ON r.uuid = e.lynk_room_id
    WHERE e.id = NEW.event_id AND e.location_type = 'virtual' AND r.has_video IS FALSE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'ticket_types' THEN
    IF NEW.price_cents = 0 AND coalesce(NEW.price_schedule, '[]'::jsonb) = '[]'::jsonb
      AND coalesce(NEW.sub_allocations, '[]'::jsonb) = '[]'::jsonb THEN
      IF NEW.category = 'admission' AND NEW.is_active IS NOT FALSE THEN
        SELECT coalesce(sum(t.quantity_total), 0) INTO other_guests FROM public.ticket_types t
        WHERE t.event_id = NEW.event_id AND t.category = 'admission' AND t.is_active IS NOT FALSE
          AND t.id IS DISTINCT FROM NEW.id;
        IF other_guests + coalesce(NEW.quantity_total, 0) > guest_limit THEN
          RAISE EXCEPTION 'Audio-only Lynk events must stay within the hosting plan’s % guest seats.', guest_limit USING ERRCODE = '23514';
        END IF;
      END IF;
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Audio-only Lynk events are free. Paid tickets, pricing schedules and add-ons are unavailable.' USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION public.keep_lynk_event_room_mode()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.has_video IS DISTINCT FROM OLD.has_video AND EXISTS (
    SELECT 1 FROM public.events e WHERE e.lynk_room_id = OLD.uuid AND e.location_type = 'virtual'
  ) THEN
    RAISE EXCEPTION 'The room format cannot change after a Lynk event is created.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_free_lynk_audio_event() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_free_lynk_audio_catalog() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.keep_lynk_event_room_mode() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER free_lynk_audio_event BEFORE INSERT OR UPDATE OF lynk_room_id, location_type, price, max_attendees
ON public.events FOR EACH ROW EXECUTE FUNCTION public.enforce_free_lynk_audio_event();

CREATE TRIGGER free_lynk_audio_tiers BEFORE INSERT OR UPDATE OF event_id, price_cents, price_schedule, sub_allocations, quantity_total, category, is_active
ON public.ticket_types FOR EACH ROW EXECUTE FUNCTION public.enforce_free_lynk_audio_catalog();

CREATE TRIGGER free_lynk_audio_addons BEFORE INSERT OR UPDATE OF event_id
ON public.ticket_addons FOR EACH ROW EXECUTE FUNCTION public.enforce_free_lynk_audio_catalog();

CREATE TRIGGER keep_lynk_event_room_mode BEFORE UPDATE OF has_video
ON public.video_rooms FOR EACH ROW EXECUTE FUNCTION public.keep_lynk_event_room_mode();

COMMIT;
