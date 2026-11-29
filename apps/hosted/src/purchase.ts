import type { Pack } from '@cuttingfloor/plans';

// The card an account saved at its first checkout (or its Link account, when it paid with Link),
// which the account page shows; automatic top-up (chargePack, with nobody at the screen) and the
// site's one-click buy (apps/site/app/lib/billing.ts, with the person there) charge it. The
// payment's metadata names the account and the pack, which is what credits it (stripe-credits.ts).

export interface Card {
  id: string;
  /** What Stripe saved: checkout saves these two for later charges, and no other method. */
  type: 'card' | 'link';
  brand: string;
  /** Empty for Link, which has no number to show. */
  last4: string;
}

/** The customer's most recently saved card or Link account, if any. */
export async function savedCard(stripeKey: string, customer: string): Promise<Card | undefined> {
  const res = await fetch(
    `https://api.stripe.com/v1/payment_methods?customer=${encodeURIComponent(customer)}&limit=10`,
    { headers: { authorization: `Bearer ${stripeKey}` }, signal: AbortSignal.timeout(10_000) },
  );
  if (!res.ok) throw new Error(`Stripe ${res.status}`);
  const body = (await res.json()) as {
    data?: { id: string; type?: string; card?: { brand?: string; last4?: string } }[];
  };
  const pm = body.data?.find((m) => m.type === 'card' || m.type === 'link');
  if (!pm) return undefined;
  return pm.type === 'link'
    ? { id: pm.id, type: 'link', brand: 'Link', last4: '' }
    : { id: pm.id, type: 'card', brand: pm.card?.brand ?? 'card', last4: pm.card?.last4 ?? '' };
}

/** How a saved card reads in a sentence: "visa ending 4242", or "Link". */
export function cardName(card: { brand: string; last4: string }): string {
  return card.last4 ? `${card.brand} ending ${card.last4}` : card.brand;
}

/**
 * Charges a pack to a saved card, off session. `key` makes a retry the same charge. Resolves to
 * whether it went through, with Stripe's reason when it didn't (declined, needs the person).
 */
export async function chargePack(
  stripeKey: string,
  o: {
    customer: string;
    owner: string;
    pack: Pack;
    card: Card;
    key: string;
    reason: string;
    /** Where Stripe sends the receipt. */
    email?: string;
  },
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const res = await fetch('https://api.stripe.com/v1/payment_intents', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${stripeKey}`,
      'content-type': 'application/x-www-form-urlencoded',
      'idempotency-key': o.key,
    },
    body: new URLSearchParams({
      amount: String(Math.round(o.pack.price * 100)),
      currency: 'usd',
      customer: o.customer,
      payment_method: o.card.id,
      // Named, or a payment takes cards only and a saved Link account is refused.
      'payment_method_types[0]': o.card.type,
      confirm: 'true',
      off_session: 'true',
      ...(o.email ? { receipt_email: o.email } : {}),
      description: `cuttingfloor: ${o.pack.credits} credits`,
      'metadata[app]': 'cuttingfloor',
      'metadata[credits]': String(o.pack.credits),
      'metadata[pack]': o.pack.id,
      'metadata[workos_user_id]': o.owner,
      'metadata[reason]': o.reason,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as {
    id?: string;
    status?: string;
    error?: { message?: string };
  };
  if (res.ok && body.status === 'succeeded' && body.id) return { ok: true, id: body.id };
  return { ok: false, message: body.error?.message ?? `the payment is ${body.status}` };
}
