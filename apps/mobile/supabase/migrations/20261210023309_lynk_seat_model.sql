-- Sneaky Lynk seat model (docs/adr/006-lynk-seat-model.md).
--
-- A room has at most 50 seats: 1 host + 49 guests, or 2 hosts (the host and
-- one co-host) + 48 guests. The host seat is always held. The co-host seat is
-- held from the moment a co-host is named (role 'co-host') or invited (a
-- pending invite from a current host). Guests are admitted only into guest
-- seats, so a host or co-host coming back never finds the room full.
--
-- New migration on top of 20261107150000_event_lynk_atomic_admission_window.sql
-- and 20261202220000_lynk_release_stale_seats.sql; historical files are not
-- edited. Every function that writes takes the video_rooms row lock first, the
-- same order lynk_admit_member_atomic and release_stale_lynk_seats use.
BEGIN;

-- People who hold or have been offered the co-host seat, other than
-- p_except_user. A kicked or banned co-host holds nothing. A pending invite
-- counts while its inviter still has a hosting role in the room (active or
-- briefly disconnected) and the invitee is not the host.
CREATE OR REPLACE FUNCTION public.lynk_cohost_claims(
  p_room_id integer,
  p_except_user text DEFAULT NULL
) RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT count(DISTINCT claim.user_id)::integer
  FROM (
    SELECT m.user_id
      FROM public.video_room_members m
     WHERE m.room_id = p_room_id
       AND m.role = 'co-host'
       AND m.status NOT IN ('kicked', 'banned')
    UNION
    SELECT i.invitee_id
      FROM public.lynk_cohost_invites i
     WHERE i.room_id = p_room_id
       AND i.status = 'pending'
       AND EXISTS (
         SELECT 1 FROM public.video_room_members inviter
          WHERE inviter.room_id = p_room_id
            AND inviter.user_id = i.inviter_id
            AND inviter.role IN ('host', 'co-host')
            AND inviter.status NOT IN ('kicked', 'banned'))
       AND NOT EXISTS (
         SELECT 1 FROM public.video_room_members invitee
          WHERE invitee.room_id = p_room_id
            AND invitee.user_id = i.invitee_id
            AND invitee.role = 'host')
  ) claim
  WHERE p_except_user IS NULL OR claim.user_id IS DISTINCT FROM p_except_user;
$function$;
REVOKE ALL ON FUNCTION public.lynk_cohost_claims(integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lynk_cohost_claims(integer, text) TO service_role;

-- The seat rule, in one place. total_seats is max_participants capped at 50
-- (a NULL max means the 50-seat ceiling). host_seats is 1, or 2 once a co-host
-- is named or invited. guest_seats is the rest. No row for a missing room or a
-- personal call. Admission reads it under the room lock; the event ticket cap
-- and room sizer are meant to read the same function (WS-5).
CREATE OR REPLACE FUNCTION public.lynk_room_seats(p_room_id integer)
RETURNS TABLE (total_seats integer, host_seats integer, guest_seats integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_total integer;
  v_hosts integer;
BEGIN
  SELECT greatest(least(coalesce(r.max_participants, 50), 50), 0)
    INTO v_total
    FROM public.video_rooms r
   WHERE r.id = p_room_id AND r.room_kind IS DISTINCT FROM 'call';
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_hosts := least(
    v_total,
    CASE WHEN public.lynk_cohost_claims(p_room_id) > 0 THEN 2 ELSE 1 END
  );
  total_seats := v_total;
  host_seats := v_hosts;
  guest_seats := v_total - v_hosts;
  RETURN NEXT;
END;
$function$;
REVOKE ALL ON FUNCTION public.lynk_room_seats(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lynk_room_seats(integer) TO service_role;

-- Admission with the seat rule. p_cohost_seat is true only when
-- lynk_accept_cohost_atomic admits an invitee into the co-host seat it has
-- just checked under the same lock. Ban recheck, stable reconnects and
-- anonymous aliases are unchanged from 20261107150000.
CREATE OR REPLACE FUNCTION public.lynk_admit_member_seated(
  p_room_id integer,
  p_user_id text,
  p_anonymous boolean,
  p_cohost_seat boolean
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_room public.video_rooms%ROWTYPE;
  v_member public.video_room_members%ROWTYPE;
  v_total integer;
  v_host_seats integer;
  v_guest_seats integer;
  v_current integer;
  v_guests integer;
  v_hosting boolean;
  v_label text;
  v_next_label integer;
  v_anonymous boolean;
BEGIN
  IF p_room_id IS NULL OR nullif(btrim(p_user_id), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_input');
  END IF;

  SELECT * INTO v_room
    FROM public.video_rooms
    WHERE id = p_room_id
    FOR UPDATE;
  IF NOT FOUND OR v_room.room_kind = 'call' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'room_not_found');
  END IF;
  IF v_room.status IS DISTINCT FROM 'open'
     OR NOT public.lynk_admission_window_open(v_room.id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'room_ended');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.video_room_bans b
    WHERE b.room_id = p_room_id AND b.user_id = p_user_id
      AND (b.expires_at IS NULL OR b.expires_at > now())
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'member_banned');
  END IF;

  SELECT * INTO v_member
    FROM public.video_room_members
    WHERE room_id = p_room_id AND user_id = p_user_id
    FOR UPDATE;
  IF v_member.id IS NOT NULL AND v_member.status = 'banned' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'member_banned');
  END IF;

  SELECT count(*)::integer INTO v_current
    FROM public.video_room_members
    WHERE room_id = p_room_id AND status = 'active';
  SELECT s.total_seats, s.host_seats, s.guest_seats
    INTO v_total, v_host_seats, v_guest_seats
    FROM public.lynk_room_seats(p_room_id) s;

  -- The host and a named co-host take the seat held for them and are never
  -- refused for capacity. An active member reconnecting already has a seat.
  -- Everyone else needs a free guest seat.
  v_hosting := v_member.id IS NOT NULL
    AND v_member.status IS DISTINCT FROM 'kicked'
    AND v_member.role IN ('host', 'co-host');
  IF (v_member.id IS NULL OR v_member.status IS DISTINCT FROM 'active')
     AND NOT v_hosting THEN
    IF coalesce(p_cohost_seat, false) THEN
      -- The caller checked the pending invite, so the co-host seat is held.
      -- Only a room filled before the hold existed (old allocator) is full.
      IF v_current >= v_total THEN
        RETURN jsonb_build_object(
          'ok', false, 'reason', 'room_full',
          'current', v_current, 'max', v_room.max_participants,
          'hostSeats', v_host_seats, 'guestSeats', v_guest_seats
        );
      END IF;
    ELSE
      SELECT count(*)::integer INTO v_guests
        FROM public.video_room_members
        WHERE room_id = p_room_id AND status = 'active'
          AND role NOT IN ('host', 'co-host');
      IF v_guests >= v_guest_seats THEN
        RETURN jsonb_build_object(
          'ok', false, 'reason', 'room_full',
          'current', v_current, 'max', v_room.max_participants,
          'hostSeats', v_host_seats, 'guestSeats', v_guest_seats
        );
      END IF;
    END IF;
  END IF;

  v_anonymous := CASE
    WHEN v_member.id IS NOT NULL AND v_member.status = 'active'
      THEN v_member.is_anonymous
    ELSE coalesce(p_anonymous, false)
  END;

  IF v_anonymous THEN
    IF nullif(btrim(v_member.anon_label), '') IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.video_room_members other
         WHERE other.room_id = p_room_id
           AND other.id IS DISTINCT FROM v_member.id
           AND other.is_anonymous
           AND lower(btrim(other.anon_label)) = lower(btrim(v_member.anon_label))
       )
    THEN
      v_label := v_member.anon_label;
    ELSE
      SELECT coalesce(max(
        regexp_replace(lower(btrim(m.anon_label)), '^anon( lynk)? ', '')::integer
      ), 0) + 1
      INTO v_next_label
      FROM public.video_room_members m
      WHERE m.room_id = p_room_id
        AND lower(btrim(m.anon_label)) ~ '^anon( lynk)? [0-9]{1,8}$';
      v_label := 'Anon ' || v_next_label::text;
    END IF;
  ELSE
    v_label := NULL;
  END IF;

  IF v_member.id IS NOT NULL THEN
    -- A kicked co-host who is let back in returns as a guest. Keeping the old
    -- role would seat a second co-host beside one named after the kick.
    UPDATE public.video_room_members
    SET status = 'active',
        role = CASE WHEN status = 'kicked' AND role = 'co-host'
                    THEN 'participant' ELSE role END,
        joined_at = CASE WHEN status = 'active' THEN joined_at ELSE now() END,
        left_at = NULL,
        hand_raised = CASE WHEN status = 'active' THEN hand_raised ELSE false END,
        is_anonymous = v_anonymous,
        anon_label = v_label
    WHERE id = v_member.id
    RETURNING * INTO v_member;
  ELSE
    INSERT INTO public.video_room_members (
      room_id, user_id, role, status, hand_raised, is_anonymous, anon_label
    ) VALUES (
      p_room_id, p_user_id, 'participant', 'active', false, v_anonymous, v_label
    ) RETURNING * INTO v_member;
  END IF;

  SELECT count(*)::integer INTO v_current
    FROM public.video_room_members
    WHERE room_id = p_room_id AND status = 'active';
  UPDATE public.video_rooms
    SET participant_count = v_current
    WHERE id = p_room_id;

  RETURN jsonb_build_object(
    'ok', true, 'memberRole', v_member.role,
    'isAnonymous', v_member.is_anonymous, 'anonLabel', v_member.anon_label,
    'current', v_current, 'max', v_room.max_participants,
    'hostSeats', v_host_seats, 'guestSeats', v_guest_seats
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.lynk_admit_member_seated(integer, text, boolean, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lynk_admit_member_seated(integer, text, boolean, boolean)
  TO service_role;

-- Same signature and grants as before. video_join_room and
-- admitWithSeatRecovery call it unchanged.
CREATE OR REPLACE FUNCTION public.lynk_admit_member_atomic(
  p_room_id integer,
  p_user_id text,
  p_anonymous boolean DEFAULT false
) RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT public.lynk_admit_member_seated(p_room_id, p_user_id, p_anonymous, false);
$function$;
REVOKE ALL ON FUNCTION public.lynk_admit_member_atomic(integer, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lynk_admit_member_atomic(integer, text, boolean)
  TO service_role;

-- Accepting an invite: the checks from 20261107150000, plus the one-co-host
-- check under the room lock, then admission into the held co-host seat.
-- lynk_cohost_claims is not used here: with two legacy pending invites each
-- would count the other, and neither could ever be accepted.
CREATE OR REPLACE FUNCTION public.lynk_accept_cohost_atomic(
  p_invite_id integer,
  p_user_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_room_id integer;
  v_room public.video_rooms%ROWTYPE;
  v_invite public.lynk_cohost_invites%ROWTYPE;
  v_admission jsonb;
BEGIN
  IF p_invite_id IS NULL OR nullif(btrim(p_user_id), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_input');
  END IF;
  SELECT room_id INTO v_room_id
  FROM public.lynk_cohost_invites WHERE id = p_invite_id;
  IF v_room_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invite_not_found');
  END IF;
  SELECT * INTO v_room FROM public.video_rooms
    WHERE id = v_room_id FOR UPDATE;
  IF NOT FOUND OR v_room.room_kind IS DISTINCT FROM 'lynk'
     OR v_room.status IS DISTINCT FROM 'open'
     OR NOT public.lynk_admission_window_open(v_room.id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'room_ended');
  END IF;
  SELECT * INTO v_invite FROM public.lynk_cohost_invites
    WHERE id = p_invite_id FOR UPDATE;
  IF v_invite.id IS NULL OR v_invite.room_id IS DISTINCT FROM v_room_id
     OR v_invite.invitee_id IS DISTINCT FROM p_user_id THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invite_not_found');
  END IF;
  IF v_invite.status IS DISTINCT FROM 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invite_resolved');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.video_room_members m
    WHERE m.room_id = v_room_id
      AND m.user_id = v_invite.inviter_id
      AND m.status = 'active'
      AND m.role IN ('host', 'co-host')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'inviter_unavailable');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.video_room_members
    WHERE room_id = v_room_id AND user_id = p_user_id
      AND status IN ('banned', 'kicked')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'member_banned');
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.video_room_members
    WHERE room_id = v_room_id AND user_id = p_user_id
      AND status = 'active' AND role = 'host'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_host');
  END IF;
  -- Never more than one co-host. The invite stays pending, so it can still be
  -- accepted if the host demotes the named co-host.
  IF EXISTS (
    SELECT 1 FROM public.video_room_members m
    WHERE m.room_id = v_room_id AND m.role = 'co-host'
      AND m.status NOT IN ('kicked', 'banned')
      AND m.user_id IS DISTINCT FROM p_user_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'cohost_taken');
  END IF;

  v_admission := public.lynk_admit_member_seated(v_room_id, p_user_id, false, true);
  IF coalesce((v_admission->>'ok')::boolean, false) IS NOT TRUE THEN
    RETURN v_admission;
  END IF;

  UPDATE public.video_room_members SET role = 'co-host'
    WHERE room_id = v_room_id AND user_id = p_user_id
      AND role IS DISTINCT FROM 'host';
  UPDATE public.lynk_cohost_invites
    SET status = 'accepted', responded_at = now()
    WHERE id = p_invite_id;
  -- Rooms may still carry several pending invites written before this
  -- migration. The first one accepted takes the seat; the rest are closed.
  UPDATE public.lynk_cohost_invites
    SET status = 'declined', responded_at = now()
    WHERE room_id = v_room_id AND status = 'pending';

  RETURN jsonb_build_object(
    'ok', true, 'role', 'co-host', 'roomId', v_room.uuid,
    'current', v_admission->'current'
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.lynk_accept_cohost_atomic(integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lynk_accept_cohost_atomic(integer, text)
  TO service_role;

-- Inviting a co-host. Only the active host invites. A pending invite holds the
-- co-host seat, so the invite is refused when there is no seat to hold: an
-- outside invitee needs a free seat, while an active guest moves from a guest
-- seat to the co-host seat. A new invite replaces an unanswered one and never
-- replaces a named co-host.
CREATE OR REPLACE FUNCTION public.lynk_invite_cohost_atomic(
  p_room_id integer,
  p_inviter_id text,
  p_invitee_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_room public.video_rooms%ROWTYPE;
  v_invitee public.video_room_members%ROWTYPE;
  v_total integer;
  v_other_guests integer;
  v_replaced integer[];
  v_invite_id integer;
BEGIN
  IF p_room_id IS NULL OR nullif(btrim(p_inviter_id), '') IS NULL
     OR nullif(btrim(p_invitee_id), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_input');
  END IF;
  IF p_inviter_id = p_invitee_id THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_host');
  END IF;

  SELECT * INTO v_room FROM public.video_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND OR v_room.room_kind IS DISTINCT FROM 'lynk' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'room_not_found');
  END IF;
  IF v_room.status IS DISTINCT FROM 'open'
     OR NOT public.lynk_admission_window_open(v_room.id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'room_ended');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.video_room_members m
    WHERE m.room_id = p_room_id AND m.user_id = p_inviter_id
      AND m.status = 'active' AND m.role = 'host'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_host');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.video_room_bans b
    WHERE b.room_id = p_room_id AND b.user_id = p_invitee_id
      AND (b.expires_at IS NULL OR b.expires_at > now())
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'member_banned');
  END IF;
  SELECT * INTO v_invitee FROM public.video_room_members
    WHERE room_id = p_room_id AND user_id = p_invitee_id FOR UPDATE;
  IF v_invitee.id IS NOT NULL AND v_invitee.status IN ('kicked', 'banned') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'member_banned');
  END IF;
  IF v_invitee.role = 'host' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_host');
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.lynk_cohost_invites i
    WHERE i.room_id = p_room_id AND i.invitee_id = p_invitee_id
      AND i.status = 'pending'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_invited');
  END IF;
  -- A named co-host, the invitee included, keeps the seat until the host
  -- demotes them through video_change_role.
  IF EXISTS (
    SELECT 1 FROM public.video_room_members m
    WHERE m.room_id = p_room_id AND m.role = 'co-host'
      AND m.status NOT IN ('kicked', 'banned')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'cohost_taken');
  END IF;

  SELECT s.total_seats INTO v_total FROM public.lynk_room_seats(p_room_id) s;
  SELECT count(*)::integer INTO v_other_guests
    FROM public.video_room_members m
    WHERE m.room_id = p_room_id AND m.status = 'active'
      AND m.role NOT IN ('host', 'co-host')
      AND m.user_id IS DISTINCT FROM p_invitee_id;
  IF v_total < 2 OR v_other_guests > v_total - 2 THEN
    RETURN jsonb_build_object(
      'ok', false, 'reason', 'room_full',
      'current', v_other_guests, 'max', v_room.max_participants
    );
  END IF;

  WITH replaced AS (
    UPDATE public.lynk_cohost_invites
       SET status = 'declined', responded_at = now()
     WHERE room_id = p_room_id AND status = 'pending'
    RETURNING id
  )
  SELECT coalesce(array_agg(id ORDER BY id), ARRAY[]::integer[])
    INTO v_replaced FROM replaced;

  INSERT INTO public.lynk_cohost_invites (room_id, inviter_id, invitee_id)
    VALUES (p_room_id, p_inviter_id, p_invitee_id)
    RETURNING id INTO v_invite_id;

  RETURN jsonb_build_object(
    'ok', true, 'inviteId', v_invite_id,
    'replacedInviteIds', to_jsonb(v_replaced)
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.lynk_invite_cohost_atomic(integer, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lynk_invite_cohost_atomic(integer, text, text)
  TO service_role;

-- video_change_role's write, under the room lock. Only the active host changes
-- roles. Promotion needs an active member and is refused while another co-host
-- is named; it replaces an unanswered invite. The target already holds a seat,
-- so promotion never needs a new one. Demotion also works on a co-host who has
-- dropped out, so the host can free a seat held for someone not coming back.
CREATE OR REPLACE FUNCTION public.lynk_change_role_atomic(
  p_room_id integer,
  p_actor_id text,
  p_target_id text,
  p_new_role text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_room public.video_rooms%ROWTYPE;
  v_target public.video_room_members%ROWTYPE;
  v_replaced integer[] := ARRAY[]::integer[];
BEGIN
  IF p_room_id IS NULL OR nullif(btrim(p_actor_id), '') IS NULL
     OR nullif(btrim(p_target_id), '') IS NULL
     OR p_new_role IS NULL OR p_new_role NOT IN ('co-host', 'participant') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_input');
  END IF;
  IF p_actor_id = p_target_id THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'self_target');
  END IF;

  SELECT * INTO v_room FROM public.video_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND OR v_room.room_kind = 'call' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'room_not_found');
  END IF;
  IF v_room.status IS DISTINCT FROM 'open' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'room_ended');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.video_room_members m
    WHERE m.room_id = p_room_id AND m.user_id = p_actor_id
      AND m.status = 'active' AND m.role = 'host'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_host');
  END IF;

  SELECT * INTO v_target FROM public.video_room_members
    WHERE room_id = p_room_id AND user_id = p_target_id FOR UPDATE;
  IF v_target.id IS NULL OR v_target.status IN ('kicked', 'banned') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'target_not_member');
  END IF;
  IF v_target.role = 'host' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'target_is_host');
  END IF;
  IF v_target.role IS NOT DISTINCT FROM p_new_role THEN
    RETURN jsonb_build_object(
      'ok', true, 'changed', false,
      'oldRole', v_target.role, 'newRole', p_new_role,
      'replacedInviteIds', to_jsonb(v_replaced)
    );
  END IF;

  IF p_new_role = 'co-host' THEN
    IF v_target.status IS DISTINCT FROM 'active' THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'target_not_active');
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.video_room_members m
      WHERE m.room_id = p_room_id AND m.role = 'co-host'
        AND m.status NOT IN ('kicked', 'banned')
        AND m.user_id IS DISTINCT FROM p_target_id
    ) THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'cohost_taken');
    END IF;
    WITH replaced AS (
      UPDATE public.lynk_cohost_invites
         SET status = 'declined', responded_at = now()
       WHERE room_id = p_room_id AND status = 'pending'
         AND invitee_id IS DISTINCT FROM p_target_id
      RETURNING id
    )
    SELECT coalesce(array_agg(id ORDER BY id), ARRAY[]::integer[])
      INTO v_replaced FROM replaced;
  ELSIF v_target.status IS DISTINCT FROM 'active'
        AND v_target.role IS DISTINCT FROM 'co-host' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'target_not_active');
  END IF;

  UPDATE public.video_room_members SET role = p_new_role
    WHERE id = v_target.id;

  RETURN jsonb_build_object(
    'ok', true, 'changed', true,
    'oldRole', v_target.role, 'newRole', p_new_role,
    'replacedInviteIds', to_jsonb(v_replaced)
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.lynk_change_role_atomic(integer, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lynk_change_role_atomic(integer, text, text, text)
  TO service_role;

COMMIT;
