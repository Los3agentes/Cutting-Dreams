import { withAuth } from '@workos-inc/authkit-nextjs';
import {
  buyOnSavedCard,
  creditPayment,
  customerFor,
  packFor,
  packMetadata,
  priceFor,
  stripe,
} from '../../lib/billing.ts';

// Buy a credit pack. With a card (or Link) saved from an earlier pack it is one click: charged
// here and back to the account page. Otherwise (or when the bank wants the person to confirm) Stripe
// Checkout, which saves the card for next time and for automatic top-up. Link and wallets come
// with Checkout, with every payment method the Stripe account enables, priced in the buyer's
// currency; Managed Payments (Stripe as merchant of record) once activated.
export async function POST(request: Request) {
  const { user } = await withAuth();
  const origin = new URL(request.url).origin;
  if (!user) return Response.redirect(`${origin}/account`, 303);
  const form = await request.formData();
  const pack = packFor(String(form.get('pack') ?? ''));
  const customer = await customerFor(user.id);
  // The form's nonce makes a double click one charge.
  const nonce = String(form.get('nonce') ?? '').slice(0, 64) || crypto.randomUUID();
  const paid =
    form.get('saved') === '1'
      ? await buyOnSavedCard(user.id, customer, pack, nonce, user.email)
      : undefined;
  // Back at the top of the account page, where it says the payment was received.
  if (paid) {
    await creditPayment(user.id, { payment_intent: paid });
    return Response.redirect(`${origin}/account?bought=${pack.credits}`, 303);
  }
  const session = await stripe('/v1/checkout/sessions', {
    mode: 'payment',
    customer,
    client_reference_id: user.id,
    'line_items[0][price]': await priceFor(pack),
    'line_items[0][quantity]': '1',
    ...packMetadata(pack, user.id, 'payment_intent_data[metadata]'),
    // Stripe emails the receipt whatever the Stripe account's own email settings say.
    'payment_intent_data[receipt_email]': user.email,
    // The Stripe account is shared with Kazi and carries neither product's name, so the page
    // says whose checkout it is.
    'branding_settings[display_name]': 'cuttingfloor',
    'branding_settings[icon][type]': 'url',
    'branding_settings[icon][url]': 'https://cuttingfloor.ai/apple-icon.png',
    'branding_settings[button_color]': '#12b84a',
    // Only cards (and Link) are saved for one-click buys and automatic top-up: asking every method
    // to be reusable hides the ones that can't be (wallets, bank and local methods).
    'payment_method_options[card][setup_future_usage]': 'off_session',
    'payment_method_options[link][setup_future_usage]': 'off_session',
    // Prices in the buyer's own currency, converted by Stripe.
    'adaptive_pricing[enabled]': 'true',
    allow_promotion_codes: 'true',
    ...(process.env.STRIPE_MANAGED_PAYMENTS === '1' ? { 'managed_payments[enabled]': 'true' } : {}),
    // Stripe fills in the session, so the page credits it as it opens.
    success_url: `${origin}/account?bought=${pack.credits}&session={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/account#buy`,
  });
  return Response.redirect(String(session.url), 303);
}
