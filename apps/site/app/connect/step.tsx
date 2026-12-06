import { type Client, stepShot } from '../../content/clients.ts';

/** One step of an app's setup, with a screenshot of the app's own screen when there is one. */
export function Step({ client, step }: { client: Client; step: string }) {
  const shot = stepShot(client, step);
  if (!shot) return <li>{step}</li>;
  return (
    <li>
      {step}
      <img
        className="cl-shot"
        src={shot.src}
        alt={shot.alt}
        width={shot.width}
        height={shot.height}
        loading="lazy"
      />
    </li>
  );
}
