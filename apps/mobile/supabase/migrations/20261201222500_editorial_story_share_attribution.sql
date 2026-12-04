BEGIN;

-- Permit verified, published editorial feed posts as attributed Story sources.
-- Preserve source visibility, privacy, bans, blocks and all existing grants.

CREATE OR REPLACE FUNCTION public.resolve_story_share_source(
  p_source_type text, p_source_id bigint, p_viewer_auth_id text
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_source jsonb;
  v_author public.users%ROWTYPE;
  v_settings jsonb;
  v_viewer_id integer;
  v_media_url text;
  v_media_type text := 'image';
  v_thumbnail_url text;
  v_caption text;
  v_title text;
  v_avatar text;
BEGIN
  IF p_source_id IS NULL OR p_source_id <= 0 OR p_viewer_auth_id IS NULL THEN RETURN NULL; END IF;
  SELECT id INTO v_viewer_id FROM public.users WHERE auth_id = p_viewer_auth_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_source_type = 'post' THEN
    SELECT to_jsonb(p) INTO v_source FROM public.posts p WHERE p.id = p_source_id;
    IF v_source IS NULL OR COALESCE(v_source->>'visibility', 'public') <> 'public'
       OR COALESCE(v_source->>'is_nsfw', 'false') <> 'false'
       OR COALESCE(v_source->>'moderation_status', 'approved') NOT IN ('approved', 'clean', 'published')
       OR COALESCE(v_source->>'status', 'published') NOT IN ('published', 'active')
       OR v_source->>'deleted_at' IS NOT NULL OR v_source->>'archived_at' IS NOT NULL
       OR COALESCE(v_source->>'is_deleted', 'false') <> 'false'
       OR COALESCE(v_source->>'is_hidden', 'false') <> 'false' THEN RETURN NULL; END IF;
    SELECT * INTO v_author FROM public.users WHERE id = (v_source->>'author_id')::integer;
    IF v_source->>'post_kind' = 'text' THEN
      SELECT content INTO v_caption FROM public.post_text_slides
      WHERE post_id = p_source_id ORDER BY slide_index LIMIT 1;
    END IF;
    v_caption := left(COALESCE(NULLIF(v_caption, ''), v_source->>'content', ''), 2000);
    SELECT pm.url, CASE WHEN pm.type::text IN ('video', 'animated_video') THEN 'video' ELSE 'image' END,
           to_jsonb(pm)->>'thumbnail'
      INTO v_media_url, v_media_type, v_thumbnail_url
      FROM public.posts_media pm WHERE pm._parent_id = p_source_id
        AND pm.type::text IN ('image', 'video', 'animated_video', 'gif', 'livePhoto')
      ORDER BY pm._order, pm.id LIMIT 1;
  ELSIF p_source_type = 'event' THEN
    SELECT to_jsonb(e) INTO v_source FROM public.events e WHERE e.id = p_source_id;
    IF v_source IS NULL OR COALESCE(v_source->>'visibility', 'public') <> 'public'
       OR COALESCE(v_source->>'status', 'active') NOT IN ('active', 'published', 'postponed')
       OR COALESCE(v_source->>'is_hidden', 'false') <> 'false'
       OR v_source->>'deleted_at' IS NOT NULL
       OR (NULLIF(v_source->>'publish_at', '') IS NOT NULL AND
           (v_source->>'publish_at')::timestamptz > now()) THEN RETURN NULL; END IF;
    -- host_id is the canonical Better Auth id. Attendees/co-host input cannot
    -- claim the attribution or receive the primary organizer's notification.
    SELECT * INTO v_author FROM public.users WHERE auth_id = v_source->>'host_id';
    v_title := left(v_source->>'title', 300);
    v_media_url := v_source->>'cover_image_url';
  ELSE RETURN NULL;
  END IF;

  IF v_author.id IS NULL
     OR NULLIF(v_author.username, '') IS NULL
     OR to_jsonb(v_author)->>'banned_at' IS NOT NULL
     OR COALESCE(to_jsonb(v_author)->>'is_private', 'false') <> 'false'
     OR COALESCE(to_jsonb(v_author)->>'private_account', 'false') <> 'false' THEN RETURN NULL; END IF;
  -- Managed editorial authors have a public profile but no login/inbox.
  -- Require canonical provenance for this exact post; account_kind alone
  -- never grants a login-less profile the right to be a share source.
  IF NULLIF(v_author.auth_id, '') IS NULL THEN
    IF p_source_type <> 'post'
       OR COALESCE(v_author.account_kind::text, '') <> 'editorial'
       OR NOT EXISTS (
         SELECT 1
         FROM public.editorial_accounts ea
         JOIN public.editorial_content ec ON ec.account_id = ea.id
         WHERE ea.user_id = v_author.id
           AND ea.status = 'active'
           AND ec.status = 'published'
           AND ec.published_post_id = p_source_id
       ) THEN RETURN NULL; END IF;
  ELSE
    SELECT settings INTO v_settings FROM public.user_settings WHERE auth_id = v_author.auth_id;
  END IF;
  IF COALESCE(v_settings #>> '{privacy,privateAccount}', 'false') <> 'false' THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.blocks b
    WHERE (b.blocker_id = v_viewer_id AND b.blocked_id = v_author.id)
       OR (b.blocker_id = v_author.id AND b.blocked_id = v_viewer_id)) THEN RETURN NULL; END IF;
  SELECT url INTO v_avatar FROM public.media WHERE id = v_author.avatar_id;
  IF v_media_url IS NOT NULL AND v_media_url !~ '^https?://' THEN v_media_url := NULL; END IF;
  IF v_thumbnail_url IS NOT NULL AND v_thumbnail_url !~ '^https?://' THEN v_thumbnail_url := NULL; END IF;
  RETURN jsonb_build_object(
    'sharedSource', jsonb_build_object(
      'type', p_source_type, 'id', p_source_id::text,
      'author', jsonb_build_object('id', v_author.id::text, 'username', v_author.username,
        'name', COALESCE(NULLIF(v_author.first_name, ''), v_author.username), 'avatar', v_avatar)) ||
      jsonb_strip_nulls(jsonb_build_object('title', v_title, 'caption', NULLIF(v_caption, ''))),
    'authorAuthId', v_author.auth_id,
    'mediaUrl', COALESCE(v_media_url, ''), 'mediaType', COALESCE(v_media_type, 'image'),
    'thumbnailUrl', v_thumbnail_url
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.publish_story_share(
  p_auth_id text, p_operation_id uuid, p_source_type text, p_source_id bigint,
  p_visibility text DEFAULT 'public', p_expected_viewer_id text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_sender public.users%ROWTYPE;
  v_request public.story_share_requests%ROWTYPE;
  v_story public.stories%ROWTYPE;
  v_story_input public.stories%ROWTYPE;
  v_media public.media%ROWTYPE;
  v_media_id public.media.id%TYPE;
  v_thumbnail_id public.media.id%TYPE;
  v_source jsonb;
  v_payload jsonb;
  v_response jsonb;
  v_notification jsonb;
  v_author_id integer;
  v_author_auth_id text;
  v_settings jsonb;
  v_conversation_id public.conversations.id%TYPE;
  v_message_id public.messages.id%TYPE;
  v_sender_avatar text;
BEGIN
  -- Legacy story audience policies are not a restricted-audience boundary.
  -- Keep new attributed shares public-only without changing ordinary stories.
  IF NULLIF(p_auth_id, '') IS NULL OR p_operation_id IS NULL OR p_source_id IS NULL OR p_source_id <= 0
     OR p_source_type IS NULL OR p_source_type NOT IN ('post', 'event')
     OR p_visibility IS DISTINCT FROM 'public' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'validation_error', 'message', 'Invalid story share');
  END IF;
  SELECT * INTO v_sender FROM public.users WHERE auth_id = p_auth_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'unauthorized', 'message', 'User not found'); END IF;
  IF p_expected_viewer_id IS NOT NULL AND p_expected_viewer_id <> v_sender.id::text THEN
    RETURN jsonb_build_object('ok', false, 'code', 'viewer_changed', 'message', 'The signed-in account changed. Please try again.');
  END IF;
  -- A sender-scoped transaction lock serializes retries and the durable burst
  -- limit, including requests handled by different Edge Function instances.
  PERFORM pg_advisory_xact_lock(190007, v_sender.id);
  v_payload := jsonb_build_object('type', p_source_type, 'id', p_source_id::text, 'visibility', p_visibility);
  SELECT * INTO v_request FROM public.story_share_requests
    WHERE sender_id = v_sender.id AND operation_id = p_operation_id;
  IF FOUND THEN
    IF v_request.request_payload IS DISTINCT FROM v_payload THEN
      RETURN jsonb_build_object('ok', false, 'code', 'idempotency_conflict', 'message', 'This operation already belongs to another story');
    END IF;
    IF v_request.story_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.stories
      WHERE id = v_request.story_id AND expires_at > now()) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'story_unavailable', 'message', 'This shared story expired or was removed');
    END IF;
    v_source := public.resolve_story_share_source(p_source_type, p_source_id, p_auth_id);
    IF v_source IS NULL OR v_source #>> '{sharedSource,author,id}' IS DISTINCT FROM
       v_request.response #>> '{story,sharedSource,author,id}' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'source_unavailable', 'message', 'This source can no longer be shared');
    END IF;
    RETURN jsonb_set(v_request.response, '{story,sharedSource,author}', v_source #> '{sharedSource,author}');
  END IF;
  IF EXISTS (SELECT 1 FROM public.messages WHERE sender_id = v_sender.id AND operation_id = p_operation_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'idempotency_conflict', 'message', 'This operation already belongs to another message');
  END IF;
  IF (SELECT count(*) FROM public.story_share_requests
      WHERE sender_id = v_sender.id AND created_at > now() - interval '1 minute') >= 30 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'rate_limited', 'message', 'Too many shares. Try again shortly.');
  END IF;

  -- Hold the canonical source row until the story and message both commit.
  IF p_source_type = 'post' THEN
    PERFORM 1 FROM public.posts WHERE id = p_source_id FOR SHARE;
  ELSE
    PERFORM 1 FROM public.events WHERE id = p_source_id FOR SHARE;
  END IF;
  v_source := public.resolve_story_share_source(p_source_type, p_source_id, p_auth_id);
  IF v_source IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'source_unavailable', 'message', 'This source cannot be shared to a story');
  END IF;
  v_author_id := (v_source #>> '{sharedSource,author,id}')::integer;
  v_author_auth_id := v_source->>'authorAuthId';
  IF NULLIF(v_source->>'mediaUrl', '') IS NOT NULL THEN
    v_media := jsonb_populate_record(NULL::public.media, jsonb_build_object(
      'url', v_source->>'mediaUrl', 'type', v_source->>'mediaType',
      'mime_type', CASE WHEN v_source->>'mediaType' = 'video' THEN 'video/mp4' ELSE 'image/jpeg' END));
    INSERT INTO public.media(url,type,mime_type) VALUES(v_media.url,v_media.type,v_media.mime_type) RETURNING id INTO v_media_id;
  END IF;
  IF NULLIF(v_source->>'thumbnailUrl', '') IS NOT NULL THEN
    v_media := jsonb_populate_record(NULL::public.media, jsonb_build_object(
      'url', v_source->>'thumbnailUrl', 'type', 'image', 'mime_type', 'image/jpeg'));
    INSERT INTO public.media(url,type,mime_type) VALUES(v_media.url,v_media.type,v_media.mime_type) RETURNING id INTO v_thumbnail_id;
  END IF;
  v_story_input := jsonb_populate_record(NULL::public.stories, jsonb_build_object('visibility', p_visibility));
  INSERT INTO public.stories(author_id,media_id,thumbnail_id,expires_at,visibility,shared_source)
    VALUES(p_auth_id,v_media_id,v_thumbnail_id,now() + interval '24 hours',v_story_input.visibility,v_source->'sharedSource')
    RETURNING * INTO v_story;

  IF v_author_id = v_sender.id THEN
    v_notification := jsonb_build_object('status', 'skipped_self');
  ELSIF NULLIF(v_author_auth_id, '') IS NULL THEN
    -- There is no recipient inbox for a managed editorial account. Keep the
    -- existing skipped notification contract; publishing the story still succeeds.
    v_notification := jsonb_build_object('status', 'skipped_privacy');
  ELSE
    SELECT settings INTO v_settings FROM public.user_settings WHERE auth_id = v_author_auth_id;
    -- The existing inbox partitions non-followed senders into Requests.
    -- Honor either direct-message consent, request consent (default true),
    -- or the recipient's own follow. Both disabled means no stranger DM.
    IF COALESCE(v_settings #>> '{messages,allowAll}', 'false') <> 'true'
       AND COALESCE(v_settings #>> '{messages,messageRequests}', 'true') <> 'true'
       AND NOT EXISTS (SELECT 1 FROM public.follows
         WHERE follower_id = v_author_id AND following_id = v_sender.id) THEN
      v_notification := jsonb_build_object('status', 'skipped_privacy');
    ELSE
      -- Distinct operation IDs for the same pair still reuse one private DM.
      PERFORM pg_advisory_xact_lock(hashtextextended('story-share-dm:' ||
        least(p_auth_id, v_author_auth_id) || ':' || greatest(p_auth_id, v_author_auth_id), 0));
      SELECT c.id INTO v_conversation_id FROM public.conversations c
        WHERE NOT COALESCE(c.is_group, false)
          AND (SELECT count(*) FROM public.conversations_rels r WHERE r.parent_id = c.id AND r.users_id IS NOT NULL) = 2
          AND EXISTS (SELECT 1 FROM public.conversations_rels r WHERE r.parent_id = c.id AND r.path = 'participants' AND r.users_id = p_auth_id)
          AND EXISTS (SELECT 1 FROM public.conversations_rels r WHERE r.parent_id = c.id AND r.path = 'participants' AND r.users_id = v_author_auth_id)
        ORDER BY c.id LIMIT 1 FOR UPDATE;
      IF v_conversation_id IS NULL THEN
        INSERT INTO public.conversations(is_group,last_message_at) VALUES(false,now()) RETURNING id INTO v_conversation_id;
        INSERT INTO public.conversations_rels(parent_id,users_id,path) VALUES
          (v_conversation_id,p_auth_id,'participants'), (v_conversation_id,v_author_auth_id,'participants');
      END IF;
      INSERT INTO public.messages(conversation_id,sender_id,content,operation_id,metadata)
        VALUES(v_conversation_id,v_sender.id,'Shared your ' || p_source_type || ' to their story.',p_operation_id,
          jsonb_strip_nulls(jsonb_build_object('type','story_share','storyId',v_story.id::text,
            'sourceType',p_source_type,'sourceId',p_source_id::text,'sourceTitle',v_source #>> '{sharedSource,title}')))
        RETURNING id INTO v_message_id;
      UPDATE public.conversations SET last_message_at = now() WHERE id = v_conversation_id;
      v_notification := jsonb_build_object('status','sent','messageId',v_message_id::text,'conversationId',v_conversation_id::text);
    END IF;
  END IF;
  SELECT url INTO v_sender_avatar FROM public.media WHERE id = v_sender.avatar_id;
  v_response := jsonb_build_object('ok',true,'notification',v_notification,
    'story',jsonb_build_object('id',v_story.id::text,'authorId',v_sender.id::text,
      'mediaUrl',v_source->>'mediaUrl','mediaType',v_source->>'mediaType','thumbnailUrl',v_source->>'thumbnailUrl',
      'createdAt',v_story.created_at,'expiresAt',v_story.expires_at,'visibility',v_story.visibility,
      'sharedSource',v_story.shared_source,
      'author',jsonb_build_object('id',v_sender.id::text,'username',v_sender.username,
        'name',COALESCE(NULLIF(v_sender.first_name,''),v_sender.username),'avatar',v_sender_avatar)));
  INSERT INTO public.story_share_requests(sender_id,operation_id,request_payload,story_id,response)
    VALUES(v_sender.id,p_operation_id,v_payload,v_story.id,v_response);
  -- Intentionally no exception swallowing: ANY failed media/story/DM/receipt
  -- write rolls the whole function back. Retry the same operation safely.
  RETURN v_response;
END;
$$;

COMMIT;
