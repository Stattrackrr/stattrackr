-- Records every Stripe webhook event we have handled, so a re-delivered event
-- (Stripe retries, or the CLI resending) is skipped instead of processed twice.
-- Only the service role (the webhook route) touches this table.

CREATE TABLE IF NOT EXISTS public.stripe_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.stripe_webhook_events ENABLE ROW LEVEL SECURITY;
-- No policies: anon/authenticated clients get no access. service_role bypasses RLS.

-- Profiles are matched to Stripe checkout emails case-insensitively.
CREATE INDEX IF NOT EXISTS profiles_email_lower_idx ON public.profiles (lower(email));
