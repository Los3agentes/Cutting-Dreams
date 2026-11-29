import type { DemoVideo } from '../../content/demos.ts';

// A clip that is someone else's, played in YouTube's own player from where they posted it
// (privacy-enhanced: no YouTube cookies until it plays). Nothing of it is copied here.
export function YouTube({ v, className }: { v: DemoVideo; className?: string }) {
  return (
    <iframe
      className={['yt', v.wide ? 'wide' : '', className ?? ''].join(' ').trim()}
      src={`https://www.youtube-nocookie.com/embed/${v.youtube}?rel=0`}
      title={v.label}
      width={v.wide ? 960 : 540}
      height={v.wide ? 540 : 960}
      loading="lazy"
      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
      referrerPolicy="strict-origin-when-cross-origin"
      allowFullScreen
    />
  );
}
