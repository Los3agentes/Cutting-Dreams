import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';

// Kazi, as a first-party caller (contract v1.2): Kazi signs an assertion for each request saying
// which Kazi user it acts for, and this server verifies it against Kazi's published keys. The
// person is the cuttingfloor account with the same verified email (found or made, as for a
// partner's user), so their library, history and ledger are the ones they have in ChatGPT or
// Claude. What Kazi's calls cost is Kazi's to charge: a release spends nothing here and says its
// price in the result. Every other caller signs in with AuthKit, unchanged.

/** An assertion lives at most this long, from issue to expiry. */
const MAX_LIFETIME_S = 300;

/** Where a request came in: MCP at /mcp, or REST at /v1. Each takes tokens for its own address. */
export type KaziAdapter = 'mcp' | 'rest';

export interface KaziCaller {
  /** The Kazi user id. */
  sub: string;
  /** The verified email, lowercased; undefined when Kazi has none verified for the person. */
  email?: string;
  /** Whether a person is there to answer (false for subagents and scheduled runs). */
  attended: boolean;
}

export class KaziAuth {
  #issuers: Map<string, JWTVerifyGetKey>;
  #audiences: Record<KaziAdapter, string>;

  /**
   * `issuers` maps each trusted Kazi origin to its JWKS address; `audiences` names each adapter's
   * own address (its /mcp URL, its /v1 base), so a token for one is refused by the other.
   */
  constructor(
    issuers: Record<string, string | JWTVerifyGetKey>,
    audiences: Record<KaziAdapter, string>,
  ) {
    this.#issuers = new Map(
      Object.entries(issuers).map(([iss, jwks]) => [
        iss,
        typeof jwks === 'string' ? createRemoteJWKSet(new URL(jwks)) : jwks,
      ]),
    );
    this.#audiences = audiences;
  }

  /** Whether a bearer token says it comes from Kazi (by its unverified `iss`). */
  claims(token: string): boolean {
    return this.#issuers.has(unverifiedIssuer(token));
  }

  /** The Kazi user the token is for at this adapter, or undefined when it does not verify. */
  async verify(token: string, adapter: KaziAdapter): Promise<KaziCaller | undefined> {
    const iss = unverifiedIssuer(token);
    const keys = this.#issuers.get(iss);
    if (!keys) return undefined;
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer: iss,
        audience: this.#audiences[adapter],
        algorithms: ['RS256'],
        requiredClaims: ['sub', 'iat', 'exp'],
        clockTolerance: 30,
      });
      if (payload.act !== 'kazi') return undefined;
      if ((payload.exp as number) - (payload.iat as number) > MAX_LIFETIME_S) return undefined;
      if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 200)
        return undefined;
      const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
      // Only an email Kazi has verified finds an account: any other could be anyone's.
      const verified =
        payload.email_verified === true &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) &&
        email.length <= 320;
      return {
        sub: payload.sub,
        ...(verified ? { email } : {}),
        // Missing means nobody is there to answer.
        attended: payload.attended === true,
      };
    } catch {
      return undefined;
    }
  }
}

function unverifiedIssuer(token: string): string {
  try {
    const body = token.split('.')[1] ?? '';
    const iss = (JSON.parse(Buffer.from(body, 'base64url').toString()) as { iss?: unknown }).iss;
    return typeof iss === 'string' ? iss : '';
  } catch {
    return '';
  }
}

/** `https://a.example,https://b.example` -> each origin with Kazi's JWKS path. */
export function kaziIssuers(list: string): Record<string, string> {
  return Object.fromEntries(
    list
      .split(',')
      .map((s) => s.trim().replace(/\/$/, ''))
      .filter(Boolean)
      .map((iss) => [iss, `${iss}/api/mcp/auth/jwks`]),
  );
}
