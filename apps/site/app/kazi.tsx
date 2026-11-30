import { NOT_FROM_AGENT } from './from.tsx';

// Kazi's share links: one per page, so Kazi knows where a visitor came from. Each opens a guest
// chat with a sample clip loaded and cuttingfloor editing it, then offers sign-up. Codes come from
// Kazi and never move; what each opens is Kazi's to change.
export const KAZI_LINKS = {
  home: '2XDlD9QfXx',
  compare: 'Kj1BrrXdfw',
  demos: 'PsFVYwBiOA',
  welcome: 'rAct6z5wAh',
  account: 'u1Mzist24U',
  phone: 'LzUOknGmzC',
  'demo-dance': '3RVMAHa4dE',
  'demo-interview': 'UXB19gQxHp',
  'demo-product': 'eYQt1e3b7T',
  'demo-listing': 't9aZ8kHAym',
  'demo-tips': 'pOzd50YORY',
  'demo-jev': 'CV5zUYdD9T',
  'demo-memory': 'YILSUsgTRG',
  'demo-explainer': 'sNyWwyygY9',
  // The sports highlights demo flow: a whole game in the viewer, made into a reel to taste.
  'demo-sports': 'qN1JQMzkP4',
  'demo-hoops': 'qN1JQMzkP4',
  // The general demos link: this game is too long to stage as a guest demo flow.
  'demo-eagles': 'PsFVYwBiOA',
  // The general demos link until the stream demo gets a guest chat of its own (every demo link
  // stages the same sample clip today).
  'demo-stream': 'PsFVYwBiOA',
  // The general demos link until the car demo gets a guest chat of its own.
  'demo-car': 'PsFVYwBiOA',
  // The general demos link until the AI short film demo gets a guest chat of its own.
  'demo-film': 'PsFVYwBiOA',
  // The general demos link until the photo promo demo gets a guest chat of its own.
  'demo-promo': 'PsFVYwBiOA',
  // The general demos link until the lyric video demo gets a guest chat of its own.
  'demo-lyric': 'PsFVYwBiOA',
  // The general demos link until the background swap demo gets a guest chat of its own.
  'demo-bgswap': 'PsFVYwBiOA',
  // The general demos link until the client testimonial demo gets a guest chat of its own.
  'demo-testimonial': 'PsFVYwBiOA',
  // The general demos link until the b-roll Reel demo gets a guest chat of its own.
  'demo-broll': 'PsFVYwBiOA',
  // The general demos link until the kids' story demo gets a guest chat of its own.
  'demo-kids': 'PsFVYwBiOA',
  // The general demos link until the music demos get guest chats of their own.
  'demo-talk': 'PsFVYwBiOA',
  'demo-jingle': 'PsFVYwBiOA',
  'demo-trip': 'PsFVYwBiOA',
  'demo-hum': 'PsFVYwBiOA',
  'demo-bark': 'PsFVYwBiOA',
} as const satisfies Record<string, string>;

export type KaziPlace = keyof typeof KAZI_LINKS;

export function kaziUrl(place: KaziPlace) {
  return `https://app.apifunnel.ai/s/${KAZI_LINKS[place]}`;
}

/** A demo's place; a demo Kazi has no link for gets the home one. */
export function demoPlace(id: string): KaziPlace {
  const place = `demo-${id}`;
  return place in KAZI_LINKS ? (place as KaziPlace) : 'home';
}

const TEXT = {
  en: {
    link: 'Try it live in Kazi, free',
    how: 'Kazi is our own AI agent, on your phone or computer. It opens with a sample clip and edits it on cuttingfloor.',
  },
  es: {
    link: 'Pruébalo en vivo en Kazi, gratis',
    how: 'Kazi es nuestro propio agente de IA, en el teléfono o la computadora. Abre con un clip de muestra y lo edita con cuttingfloor mientras miras.',
  },
};

/** A link to try cuttingfloor in Kazi now, from `place`. */
export function TryKazi({
  place,
  lang = 'en',
  label,
}: {
  place: KaziPlace;
  lang?: 'en' | 'es';
  label?: string;
}) {
  const t = TEXT[lang];
  return (
    <div className="try-kazi" {...NOT_FROM_AGENT}>
      <a
        className="link-big"
        href={kaziUrl(place)}
        rel="noopener"
        data-track={`Try in Kazi: ${place}`}
      >
        {label ?? t.link}
      </a>
      <p className="try-kazi-how">{t.how}</p>
    </div>
  );
}
