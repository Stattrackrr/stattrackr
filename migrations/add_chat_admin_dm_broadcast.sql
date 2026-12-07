-- Service-role / admin helper to open a DM and send one private message (no community post).
-- Used by scripts/dm-paying-subscribers.ts for subscriber feedback blasts.

CREATE OR REPLACE FUNCTION public.prepare_chat_message()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  sender_profile public.profiles%ROWTYPE;
  target_room public.chat_rooms%ROWTYPE;
  recent_message_count_5s INTEGER;
  recent_message_count INTEGER;
  skip_auth BOOLEAN := COALESCE(current_setting('stattrackr.skip_chat_auth', true), '') = '1';
BEGIN
  IF NOT skip_auth AND auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NEW.user_id IS NULL THEN
    IF skip_auth THEN
      RAISE EXCEPTION 'user_id required for broadcast send';
    END IF;
    NEW.user_id := auth.uid();
  END IF;

  IF NOT skip_auth AND NEW.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'You can only send messages as yourself';
  END IF;

  IF skip_auth AND NOT public.chat_user_is_admin(NEW.user_id) THEN
    RAISE EXCEPTION 'Broadcast send must use the admin account';
  END IF;

  SELECT *
  INTO sender_profile
  FROM public.profiles
  WHERE id = NEW.user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found';
  END IF;

  SELECT *
  INTO target_room
  FROM public.chat_rooms
  WHERE id = NEW.room_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Chat room not found';
  END IF;

  IF COALESCE(target_room.kind, 'channel') = 'dm' THEN
    IF NOT public.chat_user_is_room_participant(target_room.id, NEW.user_id) THEN
      RAISE EXCEPTION 'Private chat access denied';
    END IF;
  ELSIF target_room.is_premium AND NOT public.chat_user_has_premium_access(NEW.user_id) THEN
    RAISE EXCEPTION 'Premium chat requires an active premium subscription';
  END IF;

  NEW.body := btrim(COALESCE(NEW.body, ''));
  NEW.image_url := NULLIF(btrim(COALESCE(NEW.image_url, '')), '');

  IF NEW.image_url IS NOT NULL THEN
    IF NOT public.chat_user_is_admin(NEW.user_id) THEN
      RAISE EXCEPTION 'Only admins can post photos';
    END IF;

    IF NEW.image_url !~ '^https://[a-z0-9]+\.supabase\.co/storage/v1/object/public/chat-images/' THEN
      RAISE EXCEPTION 'Invalid photo';
    END IF;
  END IF;

  IF NEW.body = '' AND NEW.image_url IS NULL THEN
    RAISE EXCEPTION 'Message cannot be empty';
  END IF;

  IF char_length(NEW.body) > 1500 THEN
    RAISE EXCEPTION 'Message cannot exceed 1500 characters';
  END IF;

  IF NOT skip_auth THEN
    SELECT COUNT(*)
    INTO recent_message_count_5s
    FROM public.chat_messages
    WHERE user_id = NEW.user_id
      AND created_at > NOW() - INTERVAL '5 seconds';

    IF recent_message_count_5s >= 3 THEN
      RAISE EXCEPTION 'Message cooldown, wait 5 seconds.';
    END IF;

    SELECT COUNT(*)
    INTO recent_message_count
    FROM public.chat_messages
    WHERE user_id = NEW.user_id
      AND created_at > NOW() - INTERVAL '30 seconds';

    IF recent_message_count >= 6 THEN
      RAISE EXCEPTION 'You are sending messages too quickly';
    END IF;
  END IF;

  NEW.display_name := COALESCE(
    NULLIF(sender_profile.username, ''),
    NULLIF(sender_profile.full_name, ''),
    NULLIF(split_part(COALESCE(sender_profile.email, ''), '@', 1), ''),
    'Member'
  );
  NEW.avatar_url := NULLIF(sender_profile.avatar_url, '');
  NEW.updated_at := NOW();

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_send_dm_message(
  target_user_id UUID,
  message_body TEXT
)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  admin_id UUID;
  peer_id UUID := target_user_id;
  room_slug TEXT;
  room public.chat_rooms%ROWTYPE;
  peer_label TEXT;
  created public.chat_messages%ROWTYPE;
  is_service BOOLEAN := COALESCE(auth.jwt() ->> 'role', '') = 'service_role';
BEGIN
  IF NOT is_service AND NOT public.chat_user_is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only admins can broadcast private messages';
  END IF;

  IF peer_id IS NULL THEN
    RAISE EXCEPTION 'Invalid recipient';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = peer_id) THEN
    RAISE EXCEPTION 'User not found';
  END IF;

  SELECT u.id
  INTO admin_id
  FROM auth.users u
  WHERE lower(COALESCE(u.email, '')) = 'admin@stattrackr.co'
    AND u.email_confirmed_at IS NOT NULL
  ORDER BY u.created_at ASC
  LIMIT 1;

  IF admin_id IS NULL THEN
    RAISE EXCEPTION 'Admin account not found';
  END IF;

  IF peer_id = admin_id THEN
    RAISE EXCEPTION 'Cannot DM the admin account';
  END IF;

  room_slug := 'dm:' || peer_id::text;

  SELECT *
  INTO room
  FROM public.chat_rooms
  WHERE slug = room_slug
  LIMIT 1;

  IF NOT FOUND THEN
    SELECT COALESCE(
      NULLIF(p.username, ''),
      NULLIF(p.full_name, ''),
      NULLIF(split_part(COALESCE(p.email, ''), '@', 1), ''),
      'Member'
    )
    INTO peer_label
    FROM public.profiles p
    WHERE p.id = peer_id;

    INSERT INTO public.chat_rooms (slug, name, description, is_premium, kind)
    VALUES (
      room_slug,
      COALESCE(peer_label, 'Member'),
      'Private message with StatTrackr',
      false,
      'dm'
    )
    RETURNING *
    INTO room;
  END IF;

  INSERT INTO public.chat_room_participants (room_id, user_id)
  VALUES (room.id, admin_id), (room.id, peer_id)
  ON CONFLICT DO NOTHING;

  PERFORM set_config('stattrackr.skip_chat_auth', '1', true);

  INSERT INTO public.chat_messages (room_id, user_id, body)
  VALUES (room.id, admin_id, btrim(message_body))
  RETURNING *
  INTO created;

  RETURN created;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_send_dm_message(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_send_dm_message(UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_send_dm_message(UUID, TEXT) TO authenticated;
