-- Append-only quote log for AI pick legs + closing metadata.
-- Lets us rebuild same-book / fair CLV without relying on a single overwritten close.

-- ---------------------------------------------------------------------------
-- Closing / availability metadata on legs
-- ---------------------------------------------------------------------------
ALTER TABLE public.ai_pick_legs
  ADD COLUMN IF NOT EXISTS price_5m NUMERIC(10, 3),
  ADD COLUMN IF NOT EXISTS price_5m_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS price_5m_book TEXT,
  ADD COLUMN IF NOT EXISTS closing_captured_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS closing_source TEXT
    CHECK (
      closing_source IS NULL
      OR closing_source IN (
        'same_book',
        'best_fallback',
        'interpolated',
        'grade_backfill',
        'missing'
      )
    ),
  ADD COLUMN IF NOT EXISTS closing_missing_reason TEXT;

COMMENT ON COLUMN public.ai_pick_legs.price_5m IS 'Same-book price ~5 minutes after the pick was posted.';
COMMENT ON COLUMN public.ai_pick_legs.closing_source IS 'How closing_price was obtained; missing means none stored.';
COMMENT ON COLUMN public.ai_pick_legs.closing_missing_reason IS 'Why close is missing (book_gone, line_gone, no_board, stale, …).';

-- ---------------------------------------------------------------------------
-- Append-only per-book quotes (all books, including sharp)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_pick_leg_quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  leg_id UUID NOT NULL REFERENCES public.ai_pick_legs(id) ON DELETE CASCADE,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Truncated minute used for 5-min cron dedupe (unique with leg/book/kind).
  bucket_minute TIMESTAMPTZ NOT NULL,
  book TEXT NOT NULL,
  line NUMERIC(8, 2),
  price NUMERIC(10, 3) NOT NULL CHECK (price > 1),
  side TEXT,
  kind TEXT NOT NULL DEFAULT 'scan'
    CHECK (kind IN ('scan', 'post_5m', 'pre_tip', 'close')),
  is_sharp BOOLEAN NOT NULL DEFAULT FALSE,
  source TEXT NOT NULL DEFAULT 'board',
  meta JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_ai_pick_leg_quotes_leg_time
  ON public.ai_pick_leg_quotes (leg_id, captured_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_pick_leg_quotes_captured
  ON public.ai_pick_leg_quotes (captured_at DESC);

-- Dedupe identical quotes in the same minute; a changed price or line must still insert.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ai_pick_leg_quotes_dedupe'
  ) THEN
    ALTER TABLE public.ai_pick_leg_quotes DROP CONSTRAINT ai_pick_leg_quotes_dedupe;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ai_pick_leg_quotes_dedupe_v2'
  ) THEN
    ALTER TABLE public.ai_pick_leg_quotes
      ADD CONSTRAINT ai_pick_leg_quotes_dedupe_v2
      UNIQUE NULLS NOT DISTINCT (leg_id, book, kind, bucket_minute, price, line);
  END IF;
END $$;

ALTER TABLE public.ai_pick_leg_quotes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admin can read AI pick leg quotes" ON public.ai_pick_leg_quotes;
CREATE POLICY "Admin can read AI pick leg quotes"
  ON public.ai_pick_leg_quotes FOR SELECT TO authenticated
  USING (public.chat_user_is_admin(auth.uid()));

-- Service role writes; no insert/update policies for authenticated.
