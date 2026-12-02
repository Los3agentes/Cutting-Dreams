import type { Metadata } from 'next';
import { Items, LegalPage, P, Part, Steps } from '../legal.tsx';

export const metadata: Metadata = {
  title: 'Delete your account — Cutting Floor AI',
  description:
    'How to delete your Cutting Floor AI account, in the app or by email, which data is deleted, and which is kept and for how long.',
  alternates: {
    canonical: '/delete-account',
    types: { 'text/markdown': '/delete-account.md' },
  },
};

const privacy = (
  <a href="mailto:privacy@apifunnel.ai?subject=Delete%20my%20account">privacy@apifunnel.ai</a>
);

// The account deletion page app stores ask for (Google Play): it names the app and its developer,
// gives the steps, and says what is deleted and what is kept, for how long. The Cutting Floor AI
// app signs in to the same account as Kazi, so the lists follow kazi.apifunnel.ai/delete-account.
export default function DeleteAccount() {
  return (
    <LegalPage
      label="Delete account"
      href="/delete-account"
      effective="December 1, 2026"
      title="Delete your account."
      lede="Cutting Floor AI is an app from MVP2o, LLC. This page explains how to delete your Cutting Floor AI account, which data is deleted, and which is kept. You can ask at any time."
    >
      <Part title="Delete it in the app">
        <Steps
          items={[
            'Open Cutting Floor AI and sign in.',
            'Tap the Settings button (the gear) at the top of the screen.',
            <>
              Under Account, tap <strong>Delete account</strong>.
            </>,
            'Type your account’s email address to confirm.',
            <>
              Tap <strong>Delete my account</strong>, then tap <strong>Delete</strong>.
            </>,
          ]}
        />
        <P>
          The app may ask why you are leaving. Answering is optional. Your account is deleted right
          away, and we email you to confirm it. This cannot be undone. If a step fails, the app
          tells you and your account stays. Follow the steps again to finish.
        </P>
      </Part>
      <Part title="Delete it without the app">
        <Steps
          items={[
            <>Write an email to {privacy}.</>,
            'Send it from the email address your Cutting Floor AI account uses.',
            <>
              Use the subject <strong>Delete my account</strong>.
            </>,
          ]}
        />
        <P>
          We delete your account and the data listed below within 30 days of your request. We may
          reply first to check that the request comes from you.
        </P>
      </Part>
      <Part title="What is deleted">
        <Items
          items={[
            'Your account details: your email address, name and sign-in information.',
            'Your Editing floor: footage, edits and exports.',
            'My Files and everything the assistant saved for you.',
            'Your conversations with the assistant, voice and chat, and what it remembers about you.',
            'Your connected apps and accounts, and the access they gave the app.',
            'Any Cutting Floor credits left on your account, and the record of the credits you bought and spent.',
            'Your customer record and saved card at Stripe, our payment processor, if you paid by card.',
          ]}
        />
        <P>
          Cutting Floor AI signs in with the same account as Kazi, our sister app. Deleting your
          account deletes it for Kazi too.
        </P>
      </Part>
      <Part title="What is kept, and for how long">
        <Items
          items={[
            <>
              <strong>Footage and exports on the editor:</strong> uploads, imported media, exports
              and timelines are deleted 7 days after they were last used, whether or not you delete
              your account.
            </>,
            <>
              <strong>Things other people already have:</strong> copies of files you shared that
              other people downloaded or saved to their own accounts stay with them.
            </>,
            <>
              <strong>Your reason for leaving:</strong> if you tell us why you are leaving, we keep
              that answer. It is stored without your name, email address or account ID, and it has
              no end date.
            </>,
            <>
              <strong>Payment records:</strong> Google Play, Apple and Stripe keep records of your
              purchases under their own policies. We keep the sales records that tax and accounting
              law requires, for as long as the law requires.
            </>,
            <>
              <strong>Records removed later:</strong> a few records are not removed at the moment
              you delete your account, such as usage records (when the app ran for you and how many
              credits it used). We remove them within 30 days.
            </>,
            <>
              <strong>Logs and backups:</strong> server logs and backups can hold copies of your
              data for a short time after deletion. They are removed within 30 days.
            </>,
          ]}
        />
        <P>
          Our <a href="/privacy">privacy policy</a> says more about how we handle your data.
        </P>
      </Part>
      <Part title="Contact">
        <P>
          Questions about deleting your account:{' '}
          <a href="mailto:privacy@apifunnel.ai">privacy@apifunnel.ai</a>.
        </P>
      </Part>
    </LegalPage>
  );
}
