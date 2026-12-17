/**
 * Where a signed-out organizer was headed before we sent them to /login,
 * so a link from an email ("Publish Lakeside 10K", "Copy for 2027") still
 * lands on that event after they sign in. Both sign-in paths (password and
 * Google) end on /dashboard, which picks this up and forwards.
 *
 * sessionStorage: survives the Google OAuth round trip in the same tab,
 * and doesn't follow anyone to another tab or a later visit.
 */

const KEY = 'hereday_return_to';
const ALLOWED = /^\/(editor|dashboard)(\/|\?|$)/;

export function rememberReturnTo(path: string): void {
  if (!ALLOWED.test(path) || path === '/dashboard') return;
  try {
    sessionStorage.setItem(KEY, path);
  } catch {
    /* storage blocked: they land on the dashboard instead */
  }
}

export function takeReturnTo(): string | null {
  try {
    const path = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return path && ALLOWED.test(path) ? path : null;
  } catch {
    return null;
  }
}
