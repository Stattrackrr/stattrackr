-- Track failed OTP attempts so verify-email-otp can lock out after too many tries.
ALTER TABLE public.email_verification_codes
  ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
