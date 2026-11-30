"use client";

import { useRouter } from 'next/navigation';
import Image from 'next/image';

export default function PrivacyPolicy() {
  const router = useRouter();

  return (
    <div className="min-h-screen bg-[#050d1a] text-gray-300">
      <div className="border-b border-gray-800 bg-[#050d1a]/95">
        <div className="mx-auto flex max-w-4xl items-center px-4 py-6">
          <button
            type="button"
            onClick={() => router.push('/home')}
            className="flex items-center gap-2 transition-opacity hover:opacity-80"
          >
            <Image
              src="/images/stattrackr-icon.png"
              alt="StatTrackr Logo"
              width={32}
              height={32}
              className="h-8 w-8"
            />
            <span className="text-xl font-bold text-white">StatTrackr</span>
          </button>
        </div>
      </div>

      <div className="mx-auto max-w-4xl px-4 py-12">
        <h1 className="mb-2 text-4xl font-bold text-white">Privacy Policy</h1>
        <p className="mb-2 text-gray-400">Last Updated: 1 December 2026</p>
        <p className="mb-10 text-sm text-gray-500">
          This Privacy Policy explains how StatTrackr collects, holds, uses, and discloses personal
          information when you use our Service. It is intended to meet the Australian Privacy Principles
          (APPs) under the Privacy Act 1988 (Cth) and to describe our practices for users elsewhere.
        </p>

        <div className="space-y-10">
          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">1. Who we are</h2>
            <p className="mb-4">
              StatTrackr (&quot;we&quot;, &quot;us&quot;, &quot;our&quot;) operates the StatTrackr website and related services at
              stattrackr.co (the &quot;Service&quot;). For privacy purposes we are the organisation responsible
              for personal information we collect through the Service.
            </p>
            <p>
              Contact for privacy requests and complaints:{' '}
              <a href="mailto:support@stattrackr.co" className="text-purple-400 underline hover:text-purple-300">
                support@stattrackr.co
              </a>
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">2. Scope</h2>
            <p className="mb-4">This Policy covers personal information we collect when you:</p>
            <ul className="ml-4 list-inside list-disc space-y-2">
              <li>Visit our marketing pages or complete onboarding surveys</li>
              <li>Create or use an account (email/password or Google sign-in)</li>
              <li>Verify your email with a one-time code</li>
              <li>Subscribe, upgrade, cancel, or manage billing</li>
              <li>Use props boards, research dashboards, tools, AI picks, journal, chat, or referrals</li>
              <li>Enable push notifications or contact support</li>
            </ul>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">3. Personal information we collect</h2>

            <h3 className="mb-3 text-xl font-semibold text-white">3.1 Information you provide</h3>
            <ul className="mb-4 ml-4 list-inside list-disc space-y-2">
              <li>
                <strong>Account details:</strong> email address, password (stored hashed via our auth
                provider), username/display name, first name, last name, phone number (if provided), and
                acceptance of Terms/Privacy with timestamp
              </li>
              <li>
                <strong>Survey / onboarding answers:</strong> sport interests, preferences, and related
                responses you submit before or during signup
              </li>
              <li>
                <strong>Billing:</strong> subscription status and Stripe customer/billing identifiers.
                Card numbers are handled by Stripe; we do not store full card PANs
              </li>
              <li>
                <strong>Journal content:</strong> bets, stakes, odds, notes, and outcomes you enter
              </li>
              <li>
                <strong>Chat / support messages:</strong> content you send through in-app chat or email
              </li>
              <li>
                <strong>Referral data:</strong> referral codes you create or use, and relationships to
                referred accounts needed to apply discounts
              </li>
              <li>
                <strong>Communications preferences:</strong> marketing opt-in/out where offered
              </li>
            </ul>

            <h3 className="mb-3 text-xl font-semibold text-white">3.2 Information collected automatically</h3>
            <ul className="mb-4 ml-4 list-inside list-disc space-y-2">
              <li>
                <strong>Usage data:</strong> pages/features used, clicks, session timing, error events
              </li>
              <li>
                <strong>Device and log data:</strong> IP address, browser, OS, device type, approximate
                location derived from IP, referrer URLs, and server logs
              </li>
              <li>
                <strong>Cookies and similar tech:</strong> session/auth cookies, preference storage
                (including local/session storage for login redirects and plan intent), and analytics/ads pixels
              </li>
              <li>
                <strong>Push endpoints:</strong> if you enable browser/device notifications, subscription
                endpoint and related keys needed to deliver alerts
              </li>
            </ul>

            <h3 className="mb-3 text-xl font-semibold text-white">3.3 Information from third parties</h3>
            <ul className="mb-4 ml-4 list-inside list-disc space-y-2">
              <li>
                <strong>Google sign-in:</strong> basic profile details Google shares when you authorise
                login (typically email and name)
              </li>
              <li>
                <strong>Stripe:</strong> payment confirmation, subscription state, invoices, and fraud signals
              </li>
              <li>
                <strong>Sports / odds data providers:</strong> match, player, and pricing data that is not
                about you personally
              </li>
            </ul>

            <h3 className="mb-3 text-xl font-semibold text-white">3.4 Sensitive information</h3>
            <p>
              We do not seek to collect sensitive information (such as health, biometrics, or government
              identifiers). Please do not submit sensitive information in journal notes or chat.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">4. How we collect information</h2>
            <p className="mb-4">We collect personal information:</p>
            <ul className="ml-4 list-inside list-disc space-y-2">
              <li>Directly from you (forms, account settings, journal, chat, email)</li>
              <li>Automatically when you use the Service (logs, cookies, pixels)</li>
              <li>From authentication and payment providers you choose to use with us</li>
            </ul>
            <p className="mt-4">
              Where practicable we collect information from you directly. If you do not provide required
              account details, we may be unable to create an account or deliver paid features.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">5. Why we collect and use personal information</h2>
            <p className="mb-4">We collect, hold, use, and disclose personal information to:</p>
            <ul className="ml-4 list-inside list-disc space-y-2">
              <li>Create and secure accounts, verify email, and authenticate sessions</li>
              <li>Provide research boards, tools, AI picks feeds, journal, chat, and referrals</li>
              <li>Process subscriptions, renewals, cancellations, refunds, and invoices</li>
              <li>Apply promo codes and referral discounts</li>
              <li>Send transactional emails (verification codes, security, billing, product notices)</li>
              <li>Send marketing or product updates where permitted (you can opt out)</li>
              <li>Deliver optional push notifications you enable</li>
              <li>Analyse usage, debug errors, improve models/features, and prevent abuse/fraud</li>
              <li>Measure marketing performance (including conversion events after signup)</li>
              <li>Comply with law, enforce Terms, and protect rights, safety, and security</li>
            </ul>
            <p className="mt-4">
              For APP purposes, these are our primary purposes of collection. We will not use personal
              information for an unrelated secondary purpose unless you consent, you would reasonably
              expect it, or another exception under the Privacy Act applies.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">6. Cookies, analytics, and advertising tech</h2>
            <p className="mb-4">We use:</p>
            <ul className="mb-4 ml-4 list-inside list-disc space-y-2">
              <li>
                <strong>Essential cookies / storage:</strong> login sessions, security, and remembering
                plan intent (for example free vs pro after survey)
              </li>
              <li>
                <strong>Analytics:</strong> tools such as Google Analytics (or similar) to understand
                traffic and product usage
              </li>
              <li>
                <strong>Advertising / attribution pixels:</strong> such as Meta (Facebook) Pixel events
                for ads measurement and conversion tracking (for example Lead / CompleteRegistration)
              </li>
            </ul>
            <p className="mb-4">
              These third parties may set their own cookies and receive device/usage identifiers under
              their privacy policies. You can control cookies via browser settings; blocking essential
              cookies may break login.
            </p>
            <p>
              We do not currently honour every browser &quot;Do Not Track&quot; signal because there is no single
              consistent standard; you can still use cookie controls and ad-platform opt-outs.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">7. How we share information</h2>
            <p className="mb-4 font-semibold text-amber-300">
              We do not sell your personal information. We do not share your bet journal contents with
              advertisers for their marketing.
            </p>
            <p className="mb-4">We may disclose personal information to:</p>
            <ul className="mb-4 ml-4 list-inside list-disc space-y-2">
              <li>
                <strong>Infrastructure &amp; auth providers:</strong> such as Supabase (database/auth),
                hosting/CDN providers (for example Vercel), and cache providers used to run the Service
              </li>
              <li>
                <strong>Payment processor:</strong> Stripe for checkout, billing, and customer portal
              </li>
              <li>
                <strong>Email / messaging vendors:</strong> to send verification codes and service emails
              </li>
              <li>
                <strong>Analytics and ads partners:</strong> such as Google and Meta, as described above
              </li>
              <li>
                <strong>Professional advisers and authorities:</strong> where reasonably necessary for
                legal advice, disputes, or legal requirements
              </li>
              <li>
                <strong>Business transfers:</strong> if we negotiate or complete a merger, acquisition,
                financing, or sale of assets
              </li>
            </ul>
            <p>
              Service providers are engaged to process information for our purposes and are expected to
              protect it appropriately. Odds and sports statistics vendors generally receive or provide
              non-personal sports data, not your journal.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">8. Overseas disclosure</h2>
            <p className="mb-4">
              We are based in Australia, but some providers store or process data in other countries,
              including the United States and other locations where cloud infrastructure is hosted
              (for example Supabase, Stripe, Google, Meta, Vercel/CDN regions).
            </p>
            <p>
              By using the Service you acknowledge that personal information may be disclosed to overseas
              recipients in those countries. We take reasonable steps appropriate to the circumstances,
              including contractual and platform security controls, but overseas laws may differ from
              Australian law.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">9. Storage and security</h2>
            <p className="mb-4">We hold personal information in electronic systems protected by measures such as:</p>
            <ul className="mb-4 ml-4 list-inside list-disc space-y-2">
              <li>TLS encryption in transit</li>
              <li>Access controls and authenticated APIs</li>
              <li>Hashed credentials via our auth provider</li>
              <li>PCI-oriented payment handling via Stripe</li>
              <li>Monitoring for abuse and unauthorised access</li>
            </ul>
            <p>
              No online service is perfectly secure. Please use a strong unique password and protect your
              devices. Notify us promptly of suspected account compromise.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">10. Retention</h2>
            <p className="mb-4">We retain personal information only as long as reasonably needed to:</p>
            <ul className="mb-4 ml-4 list-inside list-disc space-y-2">
              <li>Provide the Service and maintain your account</li>
              <li>Meet legal, tax, accounting, and dispute requirements</li>
              <li>Maintain security logs and prevent fraud</li>
            </ul>
            <p>
              If you request account deletion, we will delete or de-identify personal information within a
              reasonable period (generally within 90 days), except information we must keep by law or for
              legitimate residual purposes (for example completed invoice records).
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">11. Automated processing and models</h2>
            <p className="mb-4">
              We use automated systems to operate the Service, including generating research rankings,
              model/AI picks displays, tools calculations, and fraud/abuse checks. These systems help
              deliver informational content; they do not make binding decisions about your legal rights
              in the way a credit or employment decision would.
            </p>
            <p>
              From time to time privacy laws may require additional notices about significant automated
              decisions. If we introduce such decisions, we will update this Policy and provide required
              information.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">12. Your rights and choices</h2>

            <h3 className="mb-3 text-xl font-semibold text-white">12.1 Australian Privacy Act / APPs</h3>
            <p className="mb-4">
              Subject to the Privacy Act, you may request access to the personal information we hold about
              you and ask us to correct it if it is inaccurate, out of date, incomplete, irrelevant, or
              misleading. You may also ask questions or complain about our handling of personal information.
            </p>
            <p className="mb-4">
              To access, correct, delete (where applicable), or complain, email{' '}
              <a href="mailto:support@stattrackr.co" className="text-purple-400 underline hover:text-purple-300">
                support@stattrackr.co
              </a>
              . We may need to verify your identity. We aim to respond within a reasonable time (usually
              within 30 days).
            </p>
            <p className="mb-4">
              If you are not satisfied with our response, you may contact the Office of the Australian
              Information Commissioner (OAIC):{' '}
              <a
                href="https://www.oaic.gov.au"
                target="_blank"
                rel="noreferrer"
                className="text-purple-400 underline hover:text-purple-300"
              >
                oaic.gov.au
              </a>
              .
            </p>

            <h3 className="mb-3 text-xl font-semibold text-white">12.2 Marketing opt-out</h3>
            <p className="mb-4">
              You can unsubscribe from marketing emails using the link in those emails or by contacting
              us. Transactional messages (security, billing, verification) may still be sent.
            </p>

            <h3 className="mb-3 text-xl font-semibold text-white">12.3 Additional rights (EEA/UK/California and similar)</h3>
            <p className="mb-4">
              If laws in your region grant extra rights (for example GDPR access/erasure/portability/
              objection, or CCPA/CPRA know/delete/opt-out of sale/share), we will honour applicable
              requests. We do not sell personal information as that term is commonly defined. Contact us
              to exercise rights. EEA/UK users may also complain to their local supervisory authority.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">13. Children</h2>
            <p>
              The Service is for users 18+. We do not knowingly collect personal information from
              children under 18. If you believe a child has provided information, contact us and we will
              take appropriate steps to delete it.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">14. Third-party sites and bookmakers</h2>
            <p>
              The Service may link to bookmakers, data sources, or other websites. Their privacy practices
              are their own. Review their policies before providing information or opening accounts with them.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">15. Changes to this Policy</h2>
            <p className="mb-4">We may update this Privacy Policy. We will post the updated version here with a new date.</p>
            <p>
              For material changes, we may also notify you by email or in-product notice. Continued use
              after the effective date means you acknowledge the updated Policy.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">16. Contact</h2>
            <p className="mb-2">
              <strong>Email:</strong>{' '}
              <a href="mailto:support@stattrackr.co" className="text-purple-400 underline hover:text-purple-300">
                support@stattrackr.co
              </a>
            </p>
            <p className="text-sm text-gray-400">
              Please include enough detail for us to identify your account and request. Privacy-related
              enquiries can use the same address; ask for the privacy contact if needed.
            </p>
          </section>

          <section className="rounded-xl border border-gray-800 bg-[#0a1929] p-6">
            <p className="text-sm">
              <strong className="text-white">
                By using StatTrackr, you confirm that you have read and understood this Privacy Policy.
              </strong>
            </p>
          </section>
        </div>

        <div className="mt-12">
          <button
            type="button"
            onClick={() => router.back()}
            className="rounded-lg bg-purple-600 px-6 py-3 font-medium text-white transition-colors hover:bg-purple-700"
          >
            Go Back
          </button>
        </div>

        <p className="mt-8 text-center text-sm text-gray-500">Last reviewed: 1 December 2026</p>
      </div>
    </div>
  );
}
