// Public pages are static files, the same for everyone, and the session cookie is httpOnly, so
// they can't tell a signed-in visitor. The signed-in pages leave this readable hint (no account
// in it); sign-out removes it. A stale hint only means "Your account" leads to the sign-in.
export const SIGNED_IN_COOKIE = 'cf_signed_in';
