-- Admin ↔ member 1:1 DMs (participant-scoped). Only admin@stattrackr.co can open threads.

ALTER TABLE public.chat_rooms
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'channel';

ALTER TABLE public.chat_rooms
  DROP CONSTRAINT IF EXISTS chat_rooms_kind_check;

ALTER TABLE public.chat_rooms
  ADD CONSTRAINT chat_rooms_kind_check CHECK (kind IN ('channel', 'dm'));

CREATE TABLE IF NOT EXISTS public.chat_room_participants (
  room_id UUID NOT NULL REFERENCES public.chat_rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_room_participants_user_id
  ON public.chat_room_participants(user_id);

ALTER TABLE public.chat_room_participants ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.chat_room_participants TO authenticated;

CREATE OR REPLACE FUNCTION public.chat_user_is_room_participant(target_room UUID, target_user UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.chat_room_participants p
    WHERE p.room_id = target_room
      AND p.user_id = COALESCE(target_user, auth.uid())
  );
$$;

REVOKE ALL ON FUNCTION public.chat_user_is_room_participant(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.chat_user_is_room_participant(UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.chat_user_can_access_room(target_room UUID, target_user UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.chat_rooms r
    WHERE r.id = target_room
      AND (
        (
          COALESCE(r.kind, 'channel') = 'channel'
          AND ((NOT r.is_premium) OR public.chat_user_has_premium_access(COALESCE(target_user, auth.uid())))
        )
        OR (
          COALESCE(r.kind, 'channel') = 'dm'
          AND (
            public.chat_user_is_admin(COALESCE(target_user, auth.uid()))
            OR public.chat_user_is_room_participant(r.id, COALESCE(target_user, auth.uid()))
          )
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.chat_user_can_access_room(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.chat_user_can_access_room(UUID, UUID) TO authenticated;

DROP POLICY IF EXISTS "Premium users can read chat rooms" ON public.chat_rooms;
CREATE POLICY "Users can read accessible chat rooms"
  ON public.chat_rooms
  FOR SELECT
  TO authenticated
  USING (public.chat_user_can_access_room(id, auth.uid()));

DROP POLICY IF EXISTS "Premium users can read chat messages" ON public.chat_messages;
CREATE POLICY "Users can read accessible chat messages"
  ON public.chat_messages
  FOR SELECT
  TO authenticated
  USING (public.chat_user_can_access_room(room_id, auth.uid()));

DROP POLICY IF EXISTS "Premium users can insert chat messages" ON public.chat_messages;
CREATE POLICY "Users can insert accessible chat messages"
  ON public.chat_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND deleted_at IS NULL
    AND public.chat_user_can_access_room(room_id, auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.chat_rooms
      WHERE chat_rooms.id = chat_messages.room_id
        AND (chat_rooms.slug <> 'picks' OR public.chat_user_is_admin(auth.uid()))
        AND (
          COALESCE(chat_rooms.kind, 'channel') <> 'dm'
          OR public.chat_user_is_room_participant(chat_rooms.id, auth.uid())
        )
    )
  );

DROP POLICY IF EXISTS "Participants can read dm membership" ON public.chat_room_participants;
CREATE POLICY "Participants can read dm membership"
  ON public.chat_room_participants
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR public.chat_user_is_admin(auth.uid())
  );

-- No direct client writes to participants / rooms — only via ensure_admin_dm_room.

CREATE OR REPLACE FUNCTION public.ensure_admin_dm_room(target_user_id UUID)
RETURNS public.chat_rooms
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  admin_id UUID;
  peer_id UUID := target_user_id;
  room_slug TEXT;
  existing public.chat_rooms%ROWTYPE;
  peer_label TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT public.chat_user_is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only admins can start private messages';
  END IF;

  IF peer_id IS NULL OR peer_id = auth.uid() THEN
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
    admin_id := auth.uid();
  END IF;

  room_slug := 'dm:' || peer_id::text;

  SELECT *
  INTO existing
  FROM public.chat_rooms
  WHERE slug = room_slug
  LIMIT 1;

  IF FOUND THEN
    INSERT INTO public.chat_room_participants (room_id, user_id)
    VALUES (existing.id, admin_id), (existing.id, peer_id)
    ON CONFLICT DO NOTHING;
    RETURN existing;
  END IF;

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
  INTO existing;

  INSERT INTO public.chat_room_participants (room_id, user_id)
  VALUES (existing.id, admin_id), (existing.id, peer_id)
  ON CONFLICT DO NOTHING;

  RETURN existing;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_admin_dm_room(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ensure_admin_dm_room(UUID) TO authenticated;

DROP POLICY IF EXISTS "Premium users can read chat reactions" ON public.chat_message_reactions;
CREATE POLICY "Users can read accessible chat reactions"
  ON public.chat_message_reactions
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.chat_messages m
      WHERE m.id = chat_message_reactions.message_id
        AND m.deleted_at IS NULL
        AND public.chat_user_can_access_room(m.room_id, auth.uid())
    )
  );

DROP POLICY IF EXISTS "Premium users can insert own chat reactions" ON public.chat_message_reactions;
CREATE POLICY "Users can insert accessible chat reactions"
  ON public.chat_message_reactions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.chat_messages m
      WHERE m.id = chat_message_reactions.message_id
        AND m.deleted_at IS NULL
        AND public.chat_user_can_access_room(m.room_id, auth.uid())
    )
  );

DROP POLICY IF EXISTS "Premium users can delete own chat reactions" ON public.chat_message_reactions;
CREATE POLICY "Users can delete accessible chat reactions"
  ON public.chat_message_reactions
  FOR DELETE
  TO authenticated
  USING (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.chat_messages m
      WHERE m.id = chat_message_reactions.message_id
        AND m.deleted_at IS NULL
        AND public.chat_user_can_access_room(m.room_id, auth.uid())
    )
  );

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
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NEW.user_id IS NULL THEN
    NEW.user_id := auth.uid();
  END IF;

  IF NEW.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'You can only send messages as yourself';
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
