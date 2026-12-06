'use client';

import { useEffect, useRef, useState } from 'react';

/** Asks for the Kazi link and goes there in place of this page; no link: the welcome page. */
function go() {
  fetch('/api/kazi-link', { method: 'POST', signal: AbortSignal.timeout(20_000) })
    .then((res) => res.json() as Promise<{ url?: string | null }>)
    .then((body) => body.url ?? '/welcome')
    .catch(() => '/welcome')
    .then((to) => location.replace(to));
}

// Asks for the Kazi link once per page load (two at once for a new account would race Kazi's
// account creation) and goes there in place of this page, so Back from Kazi doesn't come here to
// ask again. No link, or no answer in time: the welcome page.
export function Opening() {
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    go();
  }, []);
  return (
    <p className="lede">
      Setting up your account and the live demo. This takes a few seconds.{' '}
      <noscript>
        <a href="/welcome">Continue</a>
      </noscript>
    </p>
  );
}

/** The same, on a tap: the Kazi tile beside the Android app (android.tsx). Once per page load. */
export function OpenKazi() {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="way-go"
      aria-busy={busy}
      disabled={busy}
      data-track="Android: Kazi: sign-up"
      onClick={() => {
        setBusy(true);
        go();
      }}
    >
      {busy ? 'Opening Kazi…' : 'Open Kazi'}
    </button>
  );
}
