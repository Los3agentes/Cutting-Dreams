import type { ReactNode } from 'react';
import { LiveCard } from './live-card.tsx';
import { Breadcrumbs, Footer, Nav } from './shell.tsx';

// The policy pages share one shape: a head with the effective date, then short sections, and
// nothing else (no live demo strip or cards: a policy page holds only the policy). Plain
// explainer pages (/mcp) use it too, without the date, and keep the demo.

export const EFFECTIVE = 'October 20, 2026';

export function LegalPage({
  label,
  title,
  lede,
  href,
  dated = true,
  effective = EFFECTIVE,
  children,
}: {
  label: string;
  title: string;
  lede: ReactNode;
  href: string;
  /** Shows the effective date: policies do, explainers don't. */
  dated?: boolean;
  /** The date this page took effect, when it changed after the others; false shows none. */
  effective?: string | false;
  children: ReactNode;
}) {
  return (
    <>
      <Nav strip={!dated} />
      <main className="frame wt">
        <section className="cell wt-head marks">
          <span className="mark-b" />
          <Breadcrumbs trail={[{ name: label, href }]} />
          <span className="label">{label}</span>
          <h1 className="display">{title}</h1>
          <p className="lede wt-answer">{lede}</p>
          {dated ? null : <LiveCard />}
          {dated && effective ? <p className="wt-links">In effect from {effective}.</p> : null}
        </section>
        <section className="cell">
          <div className="wt-prose">{children}</div>
        </section>
        <Footer />
      </main>
    </>
  );
}

/** One titled section; each child paragraph gets a little room. */
export function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export function P({ children }: { children: ReactNode }) {
  return <p style={{ marginTop: '0.75em' }}>{children}</p>;
}

export function Items({ items }: { items: ReactNode[] }) {
  return (
    <ul
      style={{
        margin: '0.75em 0 0',
        paddingLeft: '1.2em',
        lineHeight: 1.6,
        fontSize: 'clamp(17px, 1.4vw, 19px)',
      }}
    >
      {items.map((item, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
        <li key={i} style={{ marginTop: '0.3em' }}>
          {item}
        </li>
      ))}
    </ul>
  );
}

/** Numbered steps, in order, styled like Items. */
export function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol
      style={{
        margin: '0.75em 0 0',
        paddingLeft: '1.4em',
        lineHeight: 1.6,
        fontSize: 'clamp(17px, 1.4vw, 19px)',
      }}
    >
      {items.map((item, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
        <li key={i} style={{ marginTop: '0.3em' }}>
          {item}
        </li>
      ))}
    </ol>
  );
}
