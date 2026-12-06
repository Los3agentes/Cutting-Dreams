import { AppNav, STAFF_LINKS } from '../app-ui.tsx';

/** The staff pages' bar: Accounts, your own account and the signed-in email. */
export function AdminNav({ email }: { email: string }) {
  return <AppNav email={email} links={STAFF_LINKS} current="/admin" />;
}
