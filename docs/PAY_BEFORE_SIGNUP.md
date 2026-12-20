# Pay for Pro before creating an account

"Start Pro" (survey plan page) and every "Subscribe" button now go straight to Stripe
Checkout. No account is needed first.

```
Start Pro / Subscribe ──POST /api/checkout {billingCycle, email?}──▶ Stripe Checkout
                                                                        │ paid
           /welcome  ◀── success_url ───────────────────────────────────┤
  ("You're Pro! Check your email")                                      │
                                                                        ▼
          checkout.session.completed ──▶ /api/webhooks/stripe
            • verify signature             • find user by email, or create one (no password)
            • skip if event id seen        • set Pro from the real subscription status
            • tag Stripe customer          • email a one-time login link (Resend)
```

* Signed out: `/api/checkout` creates a guest session (`customer_email` = survey email,
  `metadata.checkout_flow = guest`).
* Signed in: same endpoint with the `Authorization` header. The session is linked to the
  account (`metadata.user_id` + its Stripe customer), as before.
* Cancel on Stripe → `/home?checkout=cancelled&plan=<cycle>` reopens the plan page with the survey kept
  (stored in `sessionStorage`).
* Only the webhook grants Pro. `/welcome` only shows a message.
* The survey email never goes in a URL. It is sent in the POST body, or handed to the
  signup form through `sessionStorage`.
* Free Create Account / Sign In are unchanged.

## Env variables

| Name | What | Where |
|---|---|---|
| `STRIPE_PRICE_PRO_MONTHLY` | $20 AUD / month price id | all envs (test ids locally, live ids in Vercel prod) |
| `STRIPE_PRICE_PRO_SEMIANNUAL` | $100 AUD / 6 months price id | 〃 |
| `STRIPE_PRICE_PRO_ANNUAL` | $180 AUD / year price id | 〃 |
| `NEXT_PUBLIC_APP_URL` | e.g. `https://stattrackr.co` / `http://localhost:3000`; used for Stripe redirect URLs and login links | all envs |

Existing variables still used: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`,
`SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`.

If the price variables are missing, the code falls back to the live price IDs that used to be
hard-coded. That keeps production working, but those prices don't exist in test mode.

## One-time setup

1. **Database:** run `migrations/stripe_webhook_events.sql`. It adds the event dedupe table and a
   lower(email) index on profiles. Run it on a dev or staging project first.
2. **Supabase → Authentication → URL Configuration → Redirect URLs:** add
   `http://localhost:3000/auth/callback**` and `https://stattrackr.co/auth/callback**`.
   Without these, the login link falls back to the Site URL.
3. **Stripe Dashboard → Developers → Webhooks:** the endpoint is
   `https://stattrackr.co/api/webhooks/stripe`. It must send at least:
   `checkout.session.completed`, `customer.subscription.created`,
   `customer.subscription.updated`, `customer.subscription.deleted`,
   `invoice.payment_succeeded`, `invoice.payment_failed`, `charge.refunded`,
   `charge.dispute.created`.
4. **Vercel:** set the three `STRIPE_PRICE_PRO_*` variables (the live IDs) and `NEXT_PUBLIC_APP_URL`.

## Automated tests

```
npm test
```

Stripe and Supabase are mocked in memory. Webhook signatures are still checked by the real
`stripe` library. Tests live in `tests/`.

## End-to-end test with Stripe test mode

> ⚠️ `.env.local` has **live** Stripe keys, and probably the production Supabase project.
> Don't run this flow with them. Put test values in `.env.development.local`. `next dev`
> reads that file first, so it overrides `.env.local`.

1. In the Stripe Dashboard, switch to **Test mode**. Create a "Pro" product with three
   recurring AUD prices: 20/month, 100/every 6 months, 180/year. Copy the three `price_...` IDs.
2. Create `.env.development.local`:
   ```
   STRIPE_SECRET_KEY=sk_test_...
   STRIPE_PRICE_PRO_MONTHLY=price_...
   STRIPE_PRICE_PRO_SEMIANNUAL=price_...
   STRIPE_PRICE_PRO_ANNUAL=price_...
   NEXT_PUBLIC_APP_URL=http://localhost:3000
   # Point these at a dev/staging Supabase project, not production:
   NEXT_PUBLIC_SUPABASE_URL=...
   NEXT_PUBLIC_SUPABASE_ANON_KEY=...
   SUPABASE_SERVICE_ROLE_KEY=...
   ```
3. Forward webhooks with the Stripe CLI (test mode is the default):
   ```
   stripe login
   stripe listen --forward-to localhost:3000/api/webhooks/stripe
   ```
   Copy the `whsec_...` it prints into `.env.development.local` as `STRIPE_WEBHOOK_SECRET`.
4. `npm run dev`. Open http://localhost:3000/home in a private window, signed out.
5. **New customer:** answer the survey, enter an email you can read, and click **Start Pro**.
   The address bar must not contain your email. Pay with `4242 4242 4242 4242`, any
   future expiry, any CVC and any postcode.
   - You land on `/welcome` ("You're Pro! Check your email to log in").
   - `stripe listen` shows `checkout.session.completed` → `200`.
   - Supabase has a new user for that email with Pro on `profiles`
     (`subscription_tier = pro`, plus `stripe_customer_id`, `stripe_subscription_id` and `subscription_billing_cycle`).
   - The email arrives. Its link opens the "set your password" page and signs you in.
6. **Duplicate delivery:** copy the `evt_...` id from the `stripe listen` output, then run
   `stripe events resend evt_...`. The response is `{"received":true,"duplicate":true}`.
   No second user and no second email.
7. **Existing account:** create a free account (Sign Up). Sign out, then repeat step 5 with
   that email. The same account becomes Pro (no second user), and the email says "Log in".
8. **Logged in:** sign in with a free account and click a pricing **Subscribe** button. Checkout
   opens with no email field to fill in. After paying, that account is Pro.
9. **Cancel on Stripe:** click Start Pro, then the back arrow on Checkout. You return to the plan
   page with your survey email kept.
10. **Visit /welcome directly** with a free account signed in. Nothing changes on `profiles`.
11. **Cancellation:** `stripe subscriptions cancel sub_...` → `customer.subscription.deleted`
    → the profile goes back to `free`.
12. **Plan change:** in the Dashboard (test mode), open the subscription → Update → change to the
    yearly price → `customer.subscription.updated` → `subscription_billing_cycle = annual`.
13. **Failed renewal:** subscribe with `4000 0000 0000 0341` (it attaches, then fails on the next
    charge). Use a Stripe test clock, or "Advance time" on the subscription, to reach the
    renewal. The subscription goes `past_due` → the profile goes to `free`.
14. **Bad signature:** `curl -X POST localhost:3000/api/webhooks/stripe -d "{}"` → `400`.

## Known limits

* Referral codes need an account, so guest checkout offers Stripe promo codes only.
* If someone who is already Pro pays again as a guest with the same email, the webhook's existing
  reconcile cancels the older duplicate subscription. It doesn't refund it automatically.
* If the login email fails, Pro is still granted. The person can use "Forgot password".
