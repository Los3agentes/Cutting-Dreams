'use client';

import { useEffect, useState } from 'react';
import { SIGNED_IN_COOKIE } from './signed-in-cookie.ts';

const MAX_AGE = 60 * 60 * 24 * 30;

/** On a signed-in page: marks the browser signed in, for the public nav. */
export function MarkSignedIn() {
  useEffect(() => {
    // biome-ignore lint/suspicious/noDocumentCookie: a plain hint cookie; no Cookie Store API on Safari
    document.cookie = `${SIGNED_IN_COOKIE}=1; path=/; max-age=${MAX_AGE}; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
  }, []);
  return null;
}

function useSignedIn() {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    setSignedIn(document.cookie.split('; ').includes(`${SIGNED_IN_COOKIE}=1`));
  }, []);
  return signedIn;
}

/** The public nav's button: sign-up for visitors, their account once signed in. */
export function NavCta({ cta, signUp, account }: { cta: string; signUp: string; account: string }) {
  const signedIn = useSignedIn();
  return (
    <a className="nav-cta" href={signedIn ? account : signUp}>
      {signedIn ? 'Your account' : cta}
    </a>
  );
}

/** The public nav's Sign in link, left out once signed in (the button leads there). */
export function NavSignIn({ href }: { href: string }) {
  return useSignedIn() ? null : <a href={href}>Sign in</a>;
}
