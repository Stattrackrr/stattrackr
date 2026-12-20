import type Stripe from 'stripe';

/**
 * Only the most recent payment of a cancelled duplicate is refunded, and only if it was
 * paid within this many days. Older payments are logged for a manual decision instead,
 * so a long-running subscription is never refunded in full by accident.
 */
export const DUPLICATE_REFUND_WINDOW_DAYS = 30;

export type DuplicateRefund = {
  refundId: string;
  amount: number;
  currency: string;
  email: string | null;
  subscriptionId: string;
};

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id;
}

/**
 * Refund the latest paid invoice of a subscription we just cancelled as a duplicate.
 * Safe to call repeatedly: an already-refunded payment is skipped, and the Stripe
 * idempotency key stops a second refund for the same invoice.
 */
export async function refundDuplicateSubscriptionPayment(
  stripe: Stripe,
  subscription: Stripe.Subscription,
  now: Date = new Date()
): Promise<DuplicateRefund | null> {
  const invoiceId = idOf(subscription.latest_invoice as any);
  if (!invoiceId) return null;

  const invoice = await stripe.invoices.retrieve(invoiceId, { expand: ['payments'] });
  if (invoice.status !== 'paid' || !invoice.amount_paid) return null;

  const paidAt = invoice.status_transitions?.paid_at ?? null;
  const ageDays = paidAt ? (now.getTime() / 1000 - paidAt) / 86400 : Infinity;
  if (ageDays > DUPLICATE_REFUND_WINDOW_DAYS) {
    console.warn(
      `[duplicate-refund] Not auto-refunding ${invoice.id} for ${subscription.id}: paid ${Math.round(ageDays)} days ago. Review manually.`
    );
    return null;
  }

  const payment = invoice.payments?.data.find((p) => p.status === 'paid');
  const paymentIntent = idOf(payment?.payment?.payment_intent as any);
  const charge = idOf(payment?.payment?.charge as any);
  if (!paymentIntent && !charge) {
    console.warn(`[duplicate-refund] No payment found on invoice ${invoice.id}`);
    return null;
  }

  const target = paymentIntent ? { payment_intent: paymentIntent } : { charge: charge! };
  const existing = await stripe.refunds.list({ ...target, limit: 1 });
  if (existing.data.length > 0) return null; // already refunded (by us or by hand)

  const refund = await stripe.refunds.create(
    {
      ...target,
      reason: 'duplicate',
      metadata: { reason: 'duplicate_subscription', subscription_id: subscription.id },
    },
    { idempotencyKey: `stattrackr_duplicate_refund_${invoice.id}` }
  );

  // A replayed idempotent request means another concurrent handler already refunded
  // (and will email). Report nothing so the customer gets one email.
  const replayed = (refund as any).lastResponse?.headers?.['idempotent-replayed'] === 'true';
  if (replayed) return null;

  return {
    refundId: refund.id,
    amount: refund.amount,
    currency: refund.currency,
    email: invoice.customer_email ?? null,
    subscriptionId: subscription.id,
  };
}

export async function emailDuplicateRefund(refund: DuplicateRefund): Promise<void> {
  if (!refund.email) return;
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn('[duplicate-refund] RESEND_API_KEY not set; refund email not sent');
    return;
  }
  const { Resend } = await import('resend');
  const from = process.env.RESEND_FROM_EMAIL
    ? `StatTrackr <${process.env.RESEND_FROM_EMAIL}>`
    : 'StatTrackr <onboarding@resend.dev>';
  const amount = `${(refund.amount / 100).toFixed(2)} ${refund.currency.toUpperCase()}`;
  const { error } = await new Resend(apiKey).emails.send({
    from,
    to: refund.email,
    subject: "We've refunded a duplicate StatTrackr payment",
    html: `<p>You were charged twice for StatTrackr Pro, so we cancelled the extra subscription and refunded <strong>${amount}</strong> to your card.</p>
<p>Refunds usually show on your statement within 5 to 10 business days. Your Pro access is not affected.</p>`,
  });
  if (error) throw new Error(`Resend failed: ${error.message}`);
}
