import 'server-only';
import { type Pack, packOf } from '@cuttingfloor/plans';
import type { AccountGetResult } from '@cuttingfloor/schema';

// The account's credits: WorkOS holds the user (a `plan` tag for given plans,
// `stripe_customer_id`), cuttingfloor's credit ledger on the MCP server holds the balance and
// automatic top-up (apps/hosted/src/ledger.ts), and Stripe the payments the server credits. This
// page reads and sets them through the server, as account.get gives them, so the two never
// disagree and the site never touches the ledger itself. cuttingfloor's credits are its own:
// Kazi keeps its own balance.

export type Account = AccountGetResult;

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

export async function workos(path: string, init: { method?: string; body?: unknown } = {}) {
  const res = await fetch(`https://api.workos.com${path}`, {
    method: init.method ?? 'GET',
    headers: {
      authorization: `Bearer ${env('WORKOS_API_KEY')}`,
      'content-type': 'application/json',
    },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    cache: 'no-store',
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error(`WorkOS ${path}: ${res.status}`);
  return json;
}

export async function stripe(
  path: string,
  body?: Record<string, string>,
  headers: Record<string, string> = {},
) {
  const res = await fetch(`https://api.stripe.com${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      authorization: `Bearer ${env('STRIPE_SECRET_KEY')}`,
      ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
      ...headers,
    },
    ...(body ? { body: new URLSearchParams(body) } : {}),
    cache: 'no-store',
  });
  const json = (await res.json()) as Record<string, unknown> & { error?: { message?: string } };
  if (!res.ok) throw new Error(`Stripe ${path}: ${json.error?.message ?? res.status}`);
  return json;
}

/**
 * The account's plan and credits, from the MCP server that counts them, or why it can't say:
 * `refused` is the server's reason (such as `email_unverified`), so the page can say what to do;
 * neither field means the server isn't configured or didn't answer. `fresh` rereads it after a
 * change made here.
 */
export async function accountStatus(
  userId: string,
  fresh = false,
): Promise<{ account?: Account; refused?: string }> {
  const key = process.env.CUTTINGFLOOR_ACCOUNT_KEY;
  const server = process.env.CUTTINGFLOOR_SERVER_URL ?? 'https://api.cuttingfloor.ai';
  if (!key) return {};
  try {
    const res = await fetch(
      `${server}/account/usage?user=${encodeURIComponent(userId)}${fresh ? '&fresh=1' : ''}`,
      {
        headers: { authorization: `Bearer ${key}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!res.ok) return {};
    const body = (await res.json()) as { allowed: boolean; account?: Account; reason?: string };
    return body.allowed ? { account: body.account } : { refused: body.reason ?? 'refused' };
  } catch {
    return {};
  }
}

/**
 * Credits a payment that just went through (a one-click buy's payment intent, or the checkout
 * session it returned from), so the page shows it at once instead of when Stripe's event
 * arrives. Either way the server credits a payment once; a failure here only waits for the event.
 */
export async function creditPayment(
  userId: string,
  payment: { payment_intent: string } | { checkout_session: string },
): Promise<void> {
  const key = process.env.CUTTINGFLOOR_ACCOUNT_KEY;
  const server = process.env.CUTTINGFLOOR_SERVER_URL ?? 'https://api.cuttingfloor.ai';
  if (!key) return;
  await fetch(`${server}/account/payments`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ user: userId, ...payment }),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

/** Sets automatic top-up (a pack's id, or null for off) through the MCP server. */
export async function setTopUp(userId: string, pack: string | null): Promise<void> {
  const key = env('CUTTINGFLOOR_ACCOUNT_KEY');
  const server = process.env.CUTTINGFLOOR_SERVER_URL ?? 'https://api.cuttingfloor.ai';
  const res = await fetch(`${server}/account/top-up`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ user: userId, pack }),
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`top-up: ${res.status}`);
}

/** The account's plan and credits, or undefined when the server can't say (accountStatus). */
export async function accountOf(userId: string, fresh = false): Promise<Account | undefined> {
  return (await accountStatus(userId, fresh)).account;
}

/** The user's Stripe customer, made on first checkout and remembered on the WorkOS user. */
export async function customerFor(userId: string): Promise<string> {
  const user = await workos(`/user_management/users/${encodeURIComponent(userId)}`);
  const metadata = (user.metadata ?? {}) as Record<string, string>;
  if (metadata.stripe_customer_id) return metadata.stripe_customer_id;
  const customer = await stripe('/v1/customers', {
    email: String(user.email ?? ''),
    name: [user.first_name, user.last_name].filter(Boolean).join(' '),
    'metadata[app]': 'cuttingfloor',
    'metadata[workos_user_id]': userId,
  });
  const id = customer.id as string;
  await setMetadata(userId, { stripe_customer_id: id });
  return id;
}

/**
 * Merges fields into the user's WorkOS metadata; an empty value removes the field. WorkOS merges
 * an update into what it holds, so a field left out stays and only null removes one.
 */
export async function setMetadata(userId: string, patch: Record<string, string>): Promise<void> {
  const metadata = Object.fromEntries(
    Object.entries(patch).map(([k, v]) => [k, v === '' ? null : v]),
  );
  await workos(`/user_management/users/${encodeURIComponent(userId)}`, {
    method: 'PUT',
    body: { metadata },
  });
}

/** The pack a form names, or an error for one that isn't ours. */
export function packFor(id: string): Pack {
  const pack = packOf(id);
  if (!pack) throw new Error('unknown pack');
  return pack;
}

/** The Stripe price for a pack, by its lookup key. */
export async function priceFor(pack: Pack): Promise<string> {
  const prices = await stripe(`/v1/prices?active=true&lookup_keys[]=${pack.id}`);
  const price = (prices.data as { id: string }[])[0];
  if (!price) throw new Error(`no price ${pack.id}`);
  return price.id;
}

/** What a payment for a pack carries: the server credits the account named by its WorkOS id. */
export function packMetadata(pack: Pack, userId: string, prefix: string): Record<string, string> {
  return {
    [`${prefix}[app]`]: 'cuttingfloor',
    [`${prefix}[credits]`]: String(pack.credits),
    [`${prefix}[pack]`]: pack.id,
    [`${prefix}[workos_user_id]`]: userId,
  };
}

/**
 * The customer's most recently saved card or Link account, if any: the two methods checkout
 * saves for later charges (the server reads the same, apps/hosted/src/purchase.ts).
 */
export async function savedCard(
  customer: string,
): Promise<{ id: string; type: 'card' | 'link' } | undefined> {
  const list = await stripe(
    `/v1/payment_methods?customer=${encodeURIComponent(customer)}&limit=10`,
  );
  const pm = (list.data as { id: string; type?: string }[]).find(
    (m) => m.type === 'card' || m.type === 'link',
  );
  return pm ? { id: pm.id, type: pm.type as 'card' | 'link' } : undefined;
}

/**
 * One click: charges a pack to the saved card with the person here, and Stripe emails the receipt
 * to `email`. The payment intent when it went through; undefined when the card needs them (a bank
 * check, a decline), and Checkout takes over.
 */
export async function buyOnSavedCard(
  userId: string,
  customer: string,
  pack: Pack,
  nonce: string,
  email?: string | null,
) {
  const card = await savedCard(customer);
  if (!card) return undefined;
  try {
    const pi = await stripe(
      '/v1/payment_intents',
      {
        amount: String(Math.round(pack.price * 100)),
        currency: 'usd',
        customer,
        payment_method: card.id,
        // Named, or a payment takes cards only and a saved Link account is refused.
        'payment_method_types[0]': card.type,
        confirm: 'true',
        off_session: 'true',
        ...(email ? { receipt_email: email } : {}),
        description: `cuttingfloor: ${pack.credits} credits`,
        ...packMetadata(pack, userId, 'metadata'),
        'metadata[reason]': 'one click',
      },
      { 'idempotency-key': `${userId}:buy:${nonce}` },
    );
    return pi.status === 'succeeded' ? String(pi.id) : undefined;
  } catch {
    return undefined;
  }
}
