// Test-only placeholder values. Nothing here is a real key, and Stripe is fully mocked.
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://supabase.test';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test-key';
process.env.STRIPE_SECRET_KEY = 'sk_test_placeholder_not_a_real_key';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_placeholder_secret';
process.env.STRIPE_PRICE_PRO_MONTHLY = 'price_test_monthly';
process.env.STRIPE_PRICE_PRO_SEMIANNUAL = 'price_test_semiannual';
process.env.STRIPE_PRICE_PRO_ANNUAL = 'price_test_annual';
process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
process.env.RESEND_API_KEY = 're_test_placeholder';
process.env.RESEND_FROM_EMAIL = 'hello@stattrackr.test';
delete process.env.PUSHOVER_TOKEN;
delete process.env.PUSHOVER_USER_KEY;
delete process.env.TRIAL_IMMEDIATE_CANCEL_EFFECTIVE_AT;
