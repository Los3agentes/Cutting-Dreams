import { signOut } from '@workos-inc/authkit-nextjs';
import { cookies, headers } from 'next/headers';
import { Marker } from '../shell.tsx';
import { MarkSignedIn } from '../signed-in.tsx';
import { SIGNED_IN_COOKIE } from '../signed-in-cookie.ts';

/** The signed-in pages' nav: the wordmark, Connect, the account's email, Sign out and Account.
 * Account takes the button's place: it is where the public pages' Start free sits, so a second
 * tap after Start free lands on the account, never on Sign out. */
export function AccountNav({ email }: { email: string }) {
  return (
    <header className="nav">
      <div className="nav-inner">
        <a className="wordmark" href="/" translate="no">
          <Marker />
          cuttingfloor
        </a>
        <nav className="nav-links account-links" aria-label="Account">
          <a href="/welcome">Connect</a>
          <span className="account-email">{email}</span>
          <form
            className="account-out"
            action={async () => {
              'use server';
              (await cookies()).delete(SIGNED_IN_COOKIE);
              // WorkOS returns only to an absolute address on its list: this site's own home page.
              const h = await headers();
              const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'cuttingfloor.ai';
              const proto = h.get('x-forwarded-proto') ?? 'https';
              await signOut({ returnTo: `${proto}://${host}/` });
            }}
          >
            <button type="submit" className="as-button account-signout">
              Sign out
            </button>
          </form>
        </nav>
        <a className="nav-cta" href="/account">
          Account
        </a>
        <MarkSignedIn />
      </div>
    </header>
  );
}
