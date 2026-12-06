import type { ReactNode } from 'react';

// Two ways in, side by side, for a visitor on an Android phone: the Cutting Floor AI app, which
// edits by voice (hold to talk, say the edit), and Kazi in the browser. Someone new to AI agents
// who lands on a phone gets more from talking than from a chat they've never used, so the app
// leads. The script in from.tsx sets <html data-android> before the first paint, and globals.css
// ("Android") shows these only then; `?device=android` previews it anywhere.

const PLAY =
  'https://play.google.com/store/apps/details?id=ai.cuttingfloor.app&referrer=utm_source%3Dcuttingfloor.ai%26utm_medium%3D';

/** The Play listing, tagged with the page it was opened from. */
export function playUrl(place: string) {
  return `${PLAY}${encodeURIComponent(place)}`;
}

/** Props that show an element only on Android (`always`: shown whatever the device). */
export function onlyAndroid(always = false) {
  return always ? {} : ({ 'data-only-android': '' } as const);
}

/** Props that hide an element on Android, where AndroidWays stands in for it. */
export const NOT_ANDROID = { 'data-not-android': '' } as const;

/**
 * The app beside Kazi. `kazi` is the Kazi tile's action, a link or a button with class
 * `way-go`; `always` shows it on any device (a page that already knows it's Android).
 */
export function AndroidWays({
  place,
  kazi,
  always = false,
}: {
  place: string;
  kazi: ReactNode;
  always?: boolean;
}) {
  return (
    <section className="ways" aria-label="Two ways in on Android" {...onlyAndroid(always)}>
      <span className="label">Two ways in · on this phone</span>
      <div className="ways-row">
        <div className="way way-app">
          <span className="way-phone">
            <img
              src="/android/app.webp"
              width={720}
              height={1003}
              alt="Cutting Floor AI on a phone: a clip in the viewer, the editing floor, and a Hold to talk button"
            />
          </span>
          <span className="label way-kind">Android app</span>
          <b className="way-head">Just talk to it</b>
          <small>Hold to talk, say the edit, watch it happen.</small>
          <a
            className="way-go way-go-key"
            href={playUrl(place)}
            rel="noopener"
            data-track={`Android: Google Play: ${place}`}
          >
            Get the app
          </a>
        </div>
        <div className="way">
          <span className="way-shot">
            <img
              src="/demo/live/ending.jpg"
              width={640}
              height={360}
              alt="Big Buck Bunny, as Kazi edits it live"
            />
            <span className="live-card-dot">Live</span>
          </span>
          <span className="label way-kind">In the browser</span>
          <b className="way-head">Try Kazi now</b>
          <small>No install. Kazi edits a sample clip while you watch.</small>
          {kazi}
        </div>
      </div>
    </section>
  );
}
