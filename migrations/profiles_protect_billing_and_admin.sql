-- Stop clients self-granting Pro / spoofing chat admin via profiles UPDATE.
-- Service-role jobs (Stripe webhooks) still update billing columns.

CREATE OR REPLACE FUNCTION public.profiles_protect_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Service role / backend jobs may update anything.
  IF coalesce(auth.jwt() ->> 'role', '') = 'service_role' THEN
    RETURN NEW;
  END IF;

  -- Clients may change display/prefs only — never billing, stripe, referral payout, or email.
  NEW.email := OLD.email;
  NEW.subscription_status := OLD.subscription_status;
  NEW.subscription_tier := OLD.subscription_tier;
  NEW.subscription_billing_cycle := OLD.subscription_billing_cycle;
  NEW.subscription_current_period_end := OLD.subscription_current_period_end;
  NEW.stripe_customer_id := OLD.stripe_customer_id;
  NEW.stripe_subscription_id := OLD.stripe_subscription_id;
  NEW.has_used_trial := OLD.has_used_trial;
  NEW.trial_used_at := OLD.trial_used_at;
  NEW.referral_discount_locked := OLD.referral_discount_locked;
  NEW.referral_coupon_percent := OLD.referral_coupon_percent;
  NEW.pending_referral_coupon_percent := OLD.pending_referral_coupon_percent;
  NEW.referred_by_user_id := OLD.referred_by_user_id;
  NEW.subscription_ended_at := OLD.subscription_ended_at;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_protect_sensitive_columns ON public.profiles;
CREATE TRIGGER profiles_protect_sensitive_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.profiles_protect_sensitive_columns();

-- Admin must come from auth identity, not a self-editable profiles.email column.
CREATE OR REPLACE FUNCTION public.chat_user_is_admin(target_user UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT
    lower(COALESCE(auth.jwt() ->> 'email', '')) = 'admin@stattrackr.co'
    OR EXISTS (
      SELECT 1
      FROM auth.users u
      WHERE u.id = COALESCE(target_user, auth.uid())
        AND lower(COALESCE(u.email, '')) = 'admin@stattrackr.co'
        AND u.email_confirmed_at IS NOT NULL
    );
$$;

REVOKE ALL ON FUNCTION public.chat_user_is_admin(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.chat_user_is_admin(UUID) TO authenticated;

-- Email→UUID oracle used by OTP routes: service role only.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'get_auth_user_id_by_email'
  ) THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.get_auth_user_id_by_email(text) FROM PUBLIC';
    EXECUTE 'REVOKE ALL ON FUNCTION public.get_auth_user_id_by_email(text) FROM anon, authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_auth_user_id_by_email(text) TO service_role';
  END IF;
END $$;
