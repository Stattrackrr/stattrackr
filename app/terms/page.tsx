"use client";

import { useRouter } from 'next/navigation';
import Image from 'next/image';

export default function TermsOfService() {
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
        <h1 className="mb-2 text-4xl font-bold text-white">Terms of Service</h1>
        <p className="mb-2 text-gray-400">Last Updated: 1 December 2026</p>
        <p className="mb-10 text-sm text-gray-500">
          These Terms govern your use of StatTrackr. Please read them carefully. By creating an account,
          completing signup, or using the Service, you agree to these Terms and our Privacy Policy.
        </p>

        <div className="space-y-10">
          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">1. Acceptance of Terms</h2>
            <p className="mb-4">
              By accessing or using StatTrackr (the &quot;Service&quot;, &quot;Platform&quot;, &quot;we&quot;, &quot;us&quot;, or &quot;our&quot;), including
              our website at stattrackr.co and related apps, APIs, emails, and features, you agree to be
              bound by these Terms of Service (&quot;Terms&quot;) and our Privacy Policy. If you do not agree, do
              not use the Service.
            </p>
            <p className="mb-4">
              These Terms are a legally binding agreement between you (&quot;User&quot;, &quot;you&quot;, or &quot;your&quot;) and
              StatTrackr. We may update these Terms from time to time. Material changes will be posted
              on this page with a new &quot;Last Updated&quot; date and, where appropriate, notified by email or
              in-product notice. Continued use after changes take effect means you accept the updated Terms.
            </p>
            <p>
              If you use the Service on behalf of a business or other entity, you represent that you have
              authority to bind that entity to these Terms.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">2. Description of the Service</h2>
            <p className="mb-4">
              StatTrackr is a multi-sport research and analytics platform. Depending on your plan and
              availability, features may include:
            </p>
            <ul className="mb-4 ml-4 list-inside list-disc space-y-2">
              <li>
                Sports statistics, matchup research, player props boards, and related dashboards for
                sports such as NBA, NBL, AFL, NFL, ATP, WTA, and other sports we may add
              </li>
              <li>
                Odds comparison and research tools, including arbitrage scanners, expected-value views,
                middles, and bonus-related calculators (informational only)
              </li>
              <li>AI-assisted or model-generated picks, commentary, and rankings for research purposes</li>
              <li>A personal bet journal and related tracking tools</li>
              <li>In-app chat or community messaging features</li>
              <li>Referral and promotional offers</li>
              <li>Account notifications, including email and optional browser/device push notifications</li>
            </ul>
            <p className="mb-4 font-semibold text-amber-300">
              IMPORTANT: StatTrackr is not a bookmaker, betting exchange, or gambling operator. We do
              not accept stakes, place bets for you, hold customer funds for wagering, or settle bets
              with sportsbooks. Any bookmaker odds shown are for research and comparison only.
            </p>
            <p>
              Features, sports coverage, data freshness, and availability may change, pause, or be
              limited by region, plan, or technical constraints. We do not guarantee uninterrupted access
              or that every market, book, or sport will always be available.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">3. No Betting Advice or Profit Guarantees</h2>
            <p className="mb-4">
              All content on the Service — including statistics, odds, models, AI picks, &quot;Top Picks&quot;,
              tools outputs, chat messages, and research — is for informational and educational purposes
              only. It is not personal financial advice, licensed gambling advice, or a recommendation
              to place any specific wager.
            </p>
            <p className="mb-4">
              We do not guarantee profits, winning outcomes, model accuracy, or that any edge, arb, EV
              opportunity, or pick will remain available, be priced correctly by a bookmaker, or result
              in a successful bet. Betting involves risk of loss. You alone are responsible for any
              decisions you make.
            </p>
            <p>
              Models and AI-generated content can be wrong, delayed, incomplete, or experimental. Labels
              such as &quot;not a model you should trust yet&quot; (or similar) are warnings, not warranties that
              other content is trustworthy.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">4. Eligibility, Age, and Legal Compliance</h2>
            <p className="mb-4">
              You must be at least 18 years old (or the age of majority where you live, if higher) to
              create an account or use the Service. By using StatTrackr, you represent that you meet this
              requirement.
            </p>
            <p className="mb-4">
              You are solely responsible for complying with all laws that apply to you, including laws
              about online gambling, advertising of betting, and use of odds/research tools in your
              country, state, or territory. If sports betting or related research tools are restricted
              where you live, you must not use the Service in a way that breaks those laws.
            </p>
            <p>
              We may refuse, suspend, or limit access where we believe use would be unlawful, abusive,
              or create legal or operational risk.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">5. Accounts and Security</h2>
            <p className="mb-4">To use many features you must register. You agree to:</p>
            <ul className="mb-4 ml-4 list-inside list-disc space-y-2">
              <li>Provide accurate registration details (including email and any profile fields you submit)</li>
              <li>Complete email verification (including one-time codes) when required</li>
              <li>Keep your password and account credentials confidential</li>
              <li>Not share, sell, or transfer your account</li>
              <li>Notify us promptly of suspected unauthorised access</li>
            </ul>
            <p className="mb-4">
              You may sign up or sign in with email/password or supported third-party login providers
              (such as Google). Use of those providers is also subject to their terms and privacy policies.
            </p>
            <p>
              We may suspend or terminate accounts that provide false information, abuse promotions,
              share credentials, scrape the Service, or otherwise violate these Terms.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">6. Free and Paid Plans</h2>
            <p className="mb-4">
              StatTrackr offers free and paid (&quot;Pro&quot; / premium) plans. Free plans may include limited
              access (for example, limited props visibility or locked tools). Paid plans unlock
              additional features as described at signup, pricing pages, or in-product.
            </p>
            <ul className="mb-4 ml-4 list-inside list-disc space-y-2">
              <li>Paid subscriptions may be billed monthly, semi-annually, annually, or on other cycles we offer</li>
              <li>Fees are charged in the currency shown at checkout unless stated otherwise</li>
              <li>Payments are processed by Stripe; we do not store full card numbers on our servers</li>
              <li>Subscriptions renew automatically until you cancel</li>
              <li>Cancellation generally takes effect at the end of the current paid period</li>
              <li>We may change prices with notice; changes usually apply from the next renewal</li>
              <li>Promo codes, coupons, sales, and referral discounts are subject to their stated rules and may not stack</li>
            </ul>
            <p className="mb-4">
              Refunds are handled case-by-case. Where Australian Consumer Law (or other non-excludable
              law) gives you rights, those rights apply. Otherwise, refunds are at our discretion and,
              if offered for initial purchases, are typically limited to a short window after first payment.
            </p>
            <p>
              You can manage billing through your account / Stripe customer portal where available. Failure
              to pay may result in downgrade or suspension of paid features.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">7. Referrals and Promotions</h2>
            <p className="mb-4">
              If we offer a referral program, the in-product referral terms (including discount tiers,
              active-subscriber requirements, non-stacking with other promos, and anti-abuse rules) form
              part of these Terms. We may modify or end promotions at any time.
            </p>
            <p>
              Self-referrals, fake accounts, coordinated abuse, or attempts to game discounts may result
              in removal of discounts and/or account action.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">8. Research Tools, Odds, and Third-Party Bookmakers</h2>
            <p className="mb-4">
              Tools such as arbitrage, EV, middles, and bonus calculators estimate opportunities from
              third-party odds feeds and our own calculations. Outputs can be stale, incomplete, mispriced,
              or impossible to bet due to bookmaker limits, rules, geo-blocking, or latency.
            </p>
            <p className="mb-4">
              StatTrackr is not affiliated with, endorsed by, or responsible for Sportsbet, TAB,
              Ladbrokes, PointsBet, Bet365, Dabble, Unibet, or any other bookmaker or data vendor. Their
              terms, odds, and account rules control any betting you do with them.
            </p>
            <p>
              You must not use the Service to violate bookmaker terms, engage in fraud, or break gambling
              laws. Display of a bookmaker logo or price does not mean that bookmaker partners with us.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">9. Journal, Chat, and User Content</h2>
            <p className="mb-4">
              If you use the journal, chat, notes, or other upload/entry features, you retain ownership of
              content you create, but you grant us a worldwide, non-exclusive licence to host, process,
              display, and back up that content as needed to operate and improve the Service.
            </p>
            <p className="mb-4">You must not post or store content that is illegal, infringing, abusive, deceptive, or harmful.</p>
            <p>
              We may remove content or restrict features that create safety, legal, or operational risk.
              Journal data is for your records; we do not place or settle bets from journal entries.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">10. Data Accuracy and Third-Party Sources</h2>
            <p className="mb-4">
              We strive for useful, timely information, but we do not warrant that any statistic, injury
              note, lineup, odds price, score, grade, or model output is accurate, complete, or current.
            </p>
            <ul className="mb-4 ml-4 list-inside list-disc space-y-2">
              <li>Data is provided &quot;as is&quot; and may contain errors, delays, or omissions</li>
              <li>Third-party feeds may fail, rate-limit, or change without notice</li>
              <li>You should verify critical information before relying on it</li>
            </ul>
            <p className="text-sm text-gray-400">
              StatTrackr is an independent platform and is not affiliated with, endorsed by, or sponsored
              by the NBA, NBL, AFL, NFL, ATP, WTA, or any league, team, player, or governing body. Names,
              logos, and images of teams/players belong to their respective owners and appear for
              identification and research context only.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">11. Intellectual Property</h2>
            <p className="mb-4">
              The Service — including software, models, layouts, branding, compilations, and original
              content — is owned by StatTrackr or its licensors and protected by intellectual property laws.
            </p>
            <p className="mb-4">You may not, without prior written permission:</p>
            <ul className="mb-4 ml-4 list-inside list-disc space-y-2">
              <li>Copy, scrape, crawl, or bulk-export the Service or its data</li>
              <li>Reverse engineer or attempt to extract source code or model weights except where law allows</li>
              <li>Resell, white-label, or commercially redistribute access or outputs</li>
              <li>Remove proprietary notices or misuse our trademarks</li>
            </ul>
            <p>
              A limited, personal, non-transferable licence to use the Service according to your plan is
              granted while your account remains in good standing.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">12. Prohibited Conduct</h2>
            <p className="mb-4">You agree not to:</p>
            <ul className="ml-4 list-inside list-disc space-y-2">
              <li>Break any applicable law or regulation</li>
              <li>Infringe intellectual property or privacy rights</li>
              <li>Transmit malware or attempt unauthorised access</li>
              <li>Harass others or abuse chat/support channels</li>
              <li>Create multiple accounts to abuse free tiers, trials, referrals, or promotions</li>
              <li>Circumvent paywalls, rate limits, or access controls</li>
              <li>Use bots or automated systems except ordinary browser use</li>
              <li>Misrepresent affiliation with StatTrackr or third parties</li>
            </ul>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">13. Privacy</h2>
            <p>
              Our collection and use of personal information is described in our{' '}
              <a href="/privacy" className="text-purple-400 underline hover:text-purple-300">
                Privacy Policy
              </a>
              . By using the Service you acknowledge that policy.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">14. Disclaimer of Warranties</h2>
            <p className="mb-4 font-semibold">
              TO THE MAXIMUM EXTENT PERMITTED BY LAW, THE SERVICE IS PROVIDED &quot;AS IS&quot; AND &quot;AS AVAILABLE&quot;
              WITHOUT WARRANTIES OF ANY KIND, WHETHER EXPRESS, IMPLIED, OR STATUTORY, INCLUDING IMPLIED
              WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND NON-INFRINGEMENT.
            </p>
            <p>
              We do not warrant that the Service will be uninterrupted, secure, or error-free. Nothing in
              these Terms excludes, restricts, or modifies any consumer guarantee, right, or remedy under
              the Australian Consumer Law or other law that cannot be excluded.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">15. Limitation of Liability</h2>
            <p className="mb-4 font-semibold text-amber-300">
              TO THE MAXIMUM EXTENT PERMITTED BY LAW, STATTRACKR IS NOT LIABLE FOR INDIRECT, INCIDENTAL,
              SPECIAL, CONSEQUENTIAL, EXEMPLARY, OR PUNITIVE DAMAGES, OR FOR LOST PROFITS, LOST DATA,
              BETTING LOSSES, OR BUSINESS INTERRUPTION, EVEN IF ADVISED OF THE POSSIBILITY.
            </p>
            <p className="mb-4">Without limiting the above, we are not liable for:</p>
            <ul className="mb-4 ml-4 list-inside list-disc space-y-2">
              <li>Gambling or betting losses of any kind</li>
              <li>Reliance on statistics, odds, tools, AI picks, or other content</li>
              <li>Outages, bugs, delayed data, or third-party failures</li>
              <li>Unauthorised access arising from your failure to secure credentials</li>
              <li>Actions of bookmakers, payment processors, or other third parties</li>
            </ul>
            <p>
              Subject to non-excludable law, our aggregate liability for claims relating to the Service
              is limited to the greater of (a) the fees you paid to StatTrackr for the Service in the
              12 months before the claim, or (b) AUD $100.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">16. Indemnity</h2>
            <p>
              You agree to indemnify and hold harmless StatTrackr and its officers, employees, and agents
              from claims, losses, and expenses (including reasonable legal fees) arising out of your use
              of the Service, your content, your betting activity, or your breach of these Terms or
              applicable law — except to the extent caused by our proven negligence or wilful misconduct
              where non-excludable law requires.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">17. Suspension and Termination</h2>
            <p className="mb-4">
              You may stop using the Service at any time and may cancel a paid subscription as described
              in Section 6. We may suspend or terminate access immediately if you breach these Terms,
              create risk, or if we discontinue the Service.
            </p>
            <p>
              On termination, your licence ends. Provisions that by nature should survive (including IP,
              disclaimers, liability limits, indemnity, and governing law) continue to apply.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">18. Governing Law and Disputes</h2>
            <p className="mb-4">
              These Terms are governed by the laws of Australia and, where applicable, the State of New
              South Wales, without regard to conflict-of-law rules.
            </p>
            <p>
              Courts in New South Wales, Australia have non-exclusive jurisdiction, subject to any
              non-excludable rights you have in your place of residence. Before filing a claim, please
              contact us so we can try to resolve the issue informally.
            </p>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">19. General</h2>
            <ul className="ml-4 list-inside list-disc space-y-2">
              <li>If any provision is unenforceable, the rest remains in effect</li>
              <li>Our failure to enforce a provision is not a waiver</li>
              <li>You may not assign these Terms without our consent; we may assign in connection with a restructure or sale</li>
              <li>These Terms, the Privacy Policy, and any plan/referral terms shown in-product are the entire agreement for the Service</li>
              <li>Headings are for convenience only</li>
            </ul>
          </section>

          <section>
            <h2 className="mb-4 text-2xl font-bold text-white">20. Contact</h2>
            <p>
              Questions about these Terms:{' '}
              <a href="mailto:support@stattrackr.co" className="text-purple-400 underline hover:text-purple-300">
                support@stattrackr.co
              </a>
            </p>
          </section>

          <section className="rounded-xl border border-gray-800 bg-[#0a1929] p-6">
            <p className="text-sm">
              <strong className="text-white">
                By using StatTrackr, you confirm that you have read, understood, and agree to these Terms
                of Service and our Privacy Policy.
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
      </div>
    </div>
  );
}
