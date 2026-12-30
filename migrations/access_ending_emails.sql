-- One row per "your Pro access ends in 3 days" email sent, so nobody gets it twice.
-- reminder_key is "<stripe subscription id>:<unix time access ends>".
-- Only the service role (the cron route) touches this table. Until it exists, no emails send.

CREATE TABLE IF NOT EXISTS public.access_ending_emails (
  reminder_key TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL,
  user_id UUID NOT NULL,
  access_ends_at TIMESTAMPTZ NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.access_ending_emails ENABLE ROW LEVEL SECURITY;
-- No policies: anon/authenticated clients get no access. service_role bypasses RLS.
