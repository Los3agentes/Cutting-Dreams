# Kazi as a first-party caller (contract v1.3)

Kazi (one-mcp, app.apifunnel.ai) calls cuttingfloor for its users with its own signed token, beside
AuthKit sign-in. Code: `src/kazi-auth.ts`, `src/http.ts` (`kaziCaller`), `Lifecycle.kaziAccount`;
tests: `test/kazi-caller.test.ts`.

## The token
- `Authorization: Bearer <JWT>`, RS256, key by `kid` from `<iss>/api/mcp/auth/jwks`.
- `iss`: one of `CUTTINGFLOOR_KAZI_ISSUERS` (production: `https://app.apifunnel.ai` only).
- `aud`: the adapter's own address. MCP: `https://api.cuttingfloor.ai/mcp`. REST:
  `https://api.cuttingfloor.ai/v1`. A token for one is refused by the other.
- `act: "kazi"`, `sub` (Kazi user id), `iat`, `exp`, with `exp - iat <= 300`.
- `email` with `email_verified: true`; `attended` (missing = false; read, not acted on).
- A token that does not verify: 401 `invalid_token`.

## The account
- The WorkOS user with that email, found or made (made: email verified, `plan_reason: made by Kazi`,
  no welcome email). Same library, history and ledger as through ChatGPT or Claude.
- Linked by `sha256(sub)` under the partner name `Kazi`. A Kazi email change moves the person to
  the account of the new email (the link follows the email).
- No verified email: the server answers (discovery works); every tool refuses with `email_unverified`
  (REST 403) and nothing runs. Accounts can't be read just now: `service_unavailable`, retryable
  (REST 503).

## Who pays
- Making is free. A Kazi caller's `export.release` spends nothing on cuttingfloor's ledger and is
  recorded with `via: "kazi"`; Kazi charges the price in its own credits (1 credit = 1 render minute).
- The price: MCP result `_meta["ai.apifunnel/credits"]` (number); REST response header
  `ai-apifunnel-credits`. Present only on `export.release`: the price on the call that released the
  file, `0` when it was already released (by anyone). The REST body stays the OpenAPI result.
- Kazi results carry no `final_url` (it spends cuttingfloor's credits) and no `credits_left`.

## Stale tool lists
A call from an old list is refused as a tool result: `isError: true`, `structuredContent.code`
`tools_outdated`, nothing ran. Kazi re-lists when `_meta["io.modelcontextprotocol/serverInfo"].version`
changes, which it does on every release that changes a tool.
